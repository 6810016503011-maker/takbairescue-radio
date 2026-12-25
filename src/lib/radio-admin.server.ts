import { DataPacket_Kind, RoomServiceClient, TokenVerifier, TrackSource } from "livekit-server-sdk";

import { normalizeCallsign } from "@/lib/radio-access";
import {
  restoreOperatorSession,
  secretMatches,
  type EffectiveRadioConfig,
} from "@/lib/radio-auth.server";
import { listProblemReports, storeProblemReport } from "@/lib/radio-diag.server";
import type { RadioRepository } from "@/lib/radio-repository";
import { sendRadioWakePushes } from "@/lib/fcm-push.server";
import {
  listFcmTokens,
  removeFcmToken,
  saveFcmToken,
  tokensForWake,
} from "@/lib/fcm-tokens.server";
import { relayPowerToBackupRoom } from "@/lib/radio-power-relay.server";
import { hashSecret, verifySecret } from "@/lib/secret-hash";
import { decideServerFloor } from "@/lib/floor-control";
import {
  BAN_LIST_LIMIT,
  CONTROL_LIMIT,
  HISTORY_LIMIT,
  SESSION_TTL_MS,
  type PowerRecord,
  type RadioRole,
  type RadioState,
  type TalkPhase,
} from "@/lib/radio-types";

export type RoomMember = { identity: string; speaking: boolean };

export type RoomGateway = {
  list(room: string): Promise<RoomMember[]>;
  remove(room: string, identity: string): Promise<"removed" | "missing" | "unavailable">;
  /** Server-sent data packet (no participant sender), used for the native app's "control" topic. */
  sendData?(
    room: string,
    payload: Uint8Array,
    topic: string,
    identities: string[],
  ): Promise<boolean>;
};

let gatewayOverride: RoomGateway | null = null;

export function setRoomGatewayForTests(gateway: RoomGateway | null): void {
  gatewayOverride = gateway;
}

export function roomGatewayFor(config: EffectiveRadioConfig): RoomGateway {
  if (gatewayOverride) return gatewayOverride;
  return liveKitGateway(config);
}

export type AdminError =
  | "unauthorized"
  | "invalid_callsign"
  | "not_in_room"
  | "ban_list_full"
  | "not_configured"
  | "invalid_request"
  | "unavailable"
  | "busy";

export async function authorizeAdmin(input: {
  pin: string;
  token: string;
  config: EffectiveRadioConfig;
}): Promise<boolean> {
  if (input.token && (await tokenIsAdmin(input.config, input.token))) return true;
  if (secretMatches(input.pin, input.config.adminPin)) return true;
  // Production admin PIN historically equals RADIO_PRIORITY_CODE; keep both working so the
  // administrator is never locked out after member accounts go live.
  return secretMatches(input.pin, input.config.priorityCode);
}

async function tokenIsAdmin(config: EffectiveRadioConfig, token: string): Promise<boolean> {
  if (!config.apiKey || !config.apiSecret) return false;
  try {
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
    const attributes = claims.attributes ?? {};
    return attributes["radioAdmin"] === "1";
  } catch {
    return false;
  }
}

export async function verifyParticipantToken(
  config: EffectiveRadioConfig,
  token: string,
): Promise<{ identity: string; role: RadioRole; admin: boolean } | null> {
  if (!config.apiKey || !config.apiSecret || !token) return null;
  try {
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
    const identity = claims.sub ?? "";
    if (!identity) return null;
    const role = claims.attributes?.["radioRole"] === "priority" ? "priority" : "regular";
    const admin = claims.attributes?.["radioAdmin"] === "1";
    const { gateRadioIdentity } = await import("@/lib/member-accounts.server");
    const gate = await gateRadioIdentity({ identity, admin });
    if (!gate.ok) return null;
    return { identity, role, admin };
  } catch {
    return null;
  }
}

export async function runAdminAction(input: {
  action: string;
  pin: string;
  token: string;
  callsign: string;
  personalCode: string;
  enabled: boolean | null;
  phase: string;
  config: EffectiveRadioConfig;
  state: RadioState;
  repository: RadioRepository;
  gateway: RoomGateway;
  report?: unknown;
  session?: string;
  fcmToken?: string;
  allowRemoteWake?: boolean | null;
  chatMuted?: boolean | null;
  remove?: boolean;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!input.config.configured && input.action !== "list") {
    if (!input.config.livekitUrl) return fail(503, "not_configured");
  }
  if (input.action === "speak") return recordSpeech(input);
  if (input.action === "floor") return takeFloor(input);
  if (input.action === "control") return readControl(input);
  if (input.action === "register-fcm") return registerFcm(input);

  const allowed = await authorizeAdmin({
    pin: input.pin,
    token: input.token,
    config: input.config,
  });
  if (!allowed) return fail(401, "unauthorized");

  switch (input.action) {
    case "ban":
    case "unban":
    case "list":
      return updateBan(input);
    case "kick":
      return kick(input);
    case "radio-power":
      return radioPower(input);
    case "roster":
      return roster(input);
    case "history":
      return { status: 200, body: { ok: true, history: input.state.history } };
    case "set-code":
    case "revoke-code":
    case "list-codes":
    case "share-code":
      return personalCodes(input);
    case "submit-report": {
      const saved = await storeProblemReport(input.report);
      return { status: 200, body: { ok: true, id: saved.id, kept: saved.kept } };
    }
    case "list-reports":
      return { status: 200, body: { ok: true, reports: await listProblemReports() } };
    default:
      return fail(400, "invalid_request");
  }
}

async function recordSpeech(input: Parameters<typeof runAdminAction>[0]) {
  const participant = await verifyParticipantToken(input.config, input.token);
  const callsign = normalizeCallsign(input.callsign);
  if (!participant || !callsign || participant.identity !== callsign)
    return fail(401, "unauthorized");
  const phase: TalkPhase | null =
    input.phase === "start" || input.phase === "end" ? input.phase : null;
  if (!phase) return fail(400, "invalid_request");
  const history = await input.repository.update((draft) => {
    draft.history.push({ at: new Date().toISOString(), callsign, phase });
    if (draft.history.length > HISTORY_LIMIT) {
      draft.history.splice(0, draft.history.length - HISTORY_LIMIT);
    }
    return draft.history;
  });
  return { status: 200, body: { ok: true, history } };
}

async function takeFloor(input: Parameters<typeof runAdminAction>[0]) {
  const participant = await verifyParticipantToken(input.config, input.token);
  const callsign = normalizeCallsign(input.callsign) ?? participant?.identity ?? "";
  if (!participant || participant.identity !== callsign) return fail(401, "unauthorized");
  const decision = decideServerFloor({
    identity: participant.identity,
    role: participant.role,
    current: input.state.floor,
    now: Date.now(),
  });
  if (!decision.ok)
    return { status: 409, body: { ok: false, error: "busy", holder: decision.holder } };
  await input.repository.update((draft) => {
    draft.floor = { identity: participant.identity, role: participant.role, at: Date.now() };
  });
  return { status: 200, body: { ok: true, holder: participant.identity } };
}

/** Latest power command for the caller (by callsign or "*"). Read-only: no KV write. */
async function readControl(input: Parameters<typeof runAdminAction>[0]) {
  const participant = await verifyParticipantToken(input.config, input.token);
  if (!participant) return fail(401, "unauthorized");
  return {
    status: 200,
    body: { ok: true, control: latestControl(input.state, participant.identity) },
  };
}

export function latestControl(state: RadioState, identity: string): PowerRecord | null {
  const mine = state.control?.[identity] ?? null;
  const all = state.control?.["*"] ?? null;
  if (mine && all) return mine.at >= all.at ? mine : all;
  return mine ?? all;
}

/** Admin: turn the native radio app on/off for one callsign or every device ("*" / empty). */
async function radioPower(input: Parameters<typeof runAdminAction>[0]) {
  if (input.enabled === null) return fail(400, "invalid_request");
  const raw = input.callsign.trim();
  const target = raw === "" || raw === "*" ? "*" : normalizeCallsign(raw);
  if (!target) return fail(400, "invalid_callsign");
  const record: PowerRecord = {
    power: input.enabled ? "on" : "off",
    id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
  };
  await input.repository.update((draft) => {
    const control: Record<string, PowerRecord> = { ...(draft.control ?? {}) };
    if (target === "*") {
      for (const key of Object.keys(control)) delete control[key];
    }
    control[target] = record;
    const keys = Object.keys(control).sort((a, b) => (control[a]?.at ?? 0) - (control[b]?.at ?? 0));
    while (keys.length > CONTROL_LIMIT) {
      const oldest = keys.shift();
      if (oldest) delete control[oldest];
    }
    draft.control = control;
  });
  const payload = new TextEncoder().encode(
    JSON.stringify({ t: "power", type: "power", on: input.enabled, id: record.id, at: record.at }),
  );
  let livekitDelivered = false;
  try {
    livekitDelivered =
      (await input.gateway.sendData?.(
        input.config.room,
        payload,
        "control",
        target === "*" ? [] : [target],
      )) ?? false;
  } catch {
    livekitDelivered = false;
  }
  let backupDelivered = false;
  try {
    backupDelivered = await relayPowerToBackupRoom({
      room: `${input.config.room}-backup`,
      target,
      on: input.enabled,
      id: record.id,
      at: record.at,
    });
  } catch {
    backupDelivered = false;
  }
  let fcmSent = 0;
  let fcmConfigured = false;
  if (input.enabled) {
    try {
      const wake = await sendRadioWakePushes({
        tokens: tokensForWake(await listFcmTokens(), target),
        id: record.id,
        callsign: target,
        ts: record.at,
      });
      fcmSent = wake.sent;
      fcmConfigured = wake.configured;
    } catch {
      fcmSent = 0;
    }
  }
  return {
    status: 200,
    body: {
      ok: true,
      id: record.id,
      target,
      power: record.power,
      delivered: livekitDelivered || backupDelivered,
      fcmSent,
      fcmConfigured,
    },
  };
}

export type KnownMember = {
  callsign: string;
  role: RadioRole;
  hasFcm: boolean;
  allowRemoteWake: boolean;
  lastSeenAt: number;
};

export async function collectKnownMembers(state: RadioState): Promise<KnownMember[]> {
  const members = new Map<string, KnownMember>();
  const upsert = (callsign: string, patch: Partial<KnownMember>) => {
    const normalized = normalizeCallsign(callsign);
    if (!normalized) return;
    const current = members.get(normalized) ?? {
      callsign: normalized,
      role: "regular" as RadioRole,
      hasFcm: false,
      allowRemoteWake: true,
      lastSeenAt: 0,
    };
    members.set(normalized, {
      callsign: normalized,
      role: patch.role ?? current.role,
      hasFcm: patch.hasFcm ?? current.hasFcm,
      allowRemoteWake: patch.allowRemoteWake ?? current.allowRemoteWake,
      lastSeenAt: Math.max(current.lastSeenAt, patch.lastSeenAt ?? 0),
    });
  };

  for (const callsign of Object.keys(state.personal)) upsert(callsign, {});
  for (const session of Object.values(state.sessions ?? {})) {
    upsert(session.identity, {
      role: session.role,
      lastSeenAt: Math.max(0, session.expiresAt - SESSION_TTL_MS),
    });
  }
  for (const record of await listFcmTokens()) {
    upsert(record.callsign, {
      hasFcm: true,
      allowRemoteWake: record.allowRemoteWake,
      lastSeenAt: record.updatedAt,
    });
  }
  return [...members.values()].sort((a, b) => a.callsign.localeCompare(b.callsign, "th"));
}

async function participantFromTokenOrSession(
  input: Parameters<typeof runAdminAction>[0],
): Promise<{ identity: string } | null> {
  const participant = await verifyParticipantToken(input.config, input.token);
  if (participant) return { identity: participant.identity };
  const session = input.session?.trim() ?? "";
  if (!session) return null;
  const restored = await restoreOperatorSession(session, input.repository);
  if (!restored.ok) return null;
  return { identity: restored.identity };
}

async function registerFcm(input: Parameters<typeof runAdminAction>[0]) {
  const participant = await participantFromTokenOrSession(input);
  if (!participant) return fail(401, "unauthorized");
  if (input.remove === true || !(input.fcmToken ?? "").trim()) {
    await removeFcmToken(participant.identity);
    return { status: 200, body: { ok: true, removed: true } };
  }
  const saved = await saveFcmToken({
    callsign: participant.identity,
    token: input.fcmToken ?? "",
    allowRemoteWake: input.allowRemoteWake !== false,
    ...(typeof input.chatMuted === "boolean" ? { chatMuted: input.chatMuted } : {}),
  });
  if (!saved) return fail(400, "invalid_request");
  return {
    status: 200,
    body: {
      ok: true,
      callsign: saved.callsign,
      allowRemoteWake: saved.allowRemoteWake,
      chatMuted: saved.chatMuted === true,
    },
  };
}

async function updateBan(input: Parameters<typeof runAdminAction>[0]) {
  if (input.action === "list") {
    const state = await input.repository.read();
    return {
      status: 200,
      body: { ok: true, banned: state.banned, knownMembers: await collectKnownMembers(state) },
    };
  }
  const callsign = normalizeCallsign(input.callsign);
  if (!callsign) return fail(400, "invalid_callsign");
  const banned = await input.repository.update((draft) => {
    if (input.action === "ban") {
      if (!draft.banned.includes(callsign)) {
        if (draft.banned.length >= BAN_LIST_LIMIT) return draft.banned;
        draft.banned.push(callsign);
      }
    } else {
      draft.banned = draft.banned.filter((name) => name !== callsign);
    }
    return draft.banned;
  });
  if (input.action === "ban" && !banned.includes(callsign)) return fail(409, "ban_list_full");
  return { status: 200, body: { ok: true, banned } };
}

async function kick(input: Parameters<typeof runAdminAction>[0]) {
  const callsign = normalizeCallsign(input.callsign);
  if (!callsign) return fail(400, "invalid_callsign");
  const result = await input.gateway.remove(input.config.room, callsign);
  if (result === "missing") return fail(404, "not_in_room");
  if (result === "unavailable") return fail(503, "unavailable");
  return { status: 200, body: { ok: true } };
}

async function roster(input: Parameters<typeof runAdminAction>[0]) {
  try {
    const members = await input.gateway.list(input.config.room);
    return { status: 200, body: { ok: true, roster: members } };
  } catch {
    return fail(503, "unavailable");
  }
}

async function personalCodes(input: Parameters<typeof runAdminAction>[0]) {
  if (input.action === "list-codes") {
    const state = await input.repository.read();
    return {
      status: 200,
      body: {
        ok: true,
        callsigns: Object.keys(state.personal).sort((a, b) => a.localeCompare(b)),
        sharedCodeEnabled: state.sharedCodeEnabled,
      },
    };
  }
  if (input.action === "share-code") {
    const enabled = input.enabled !== false;
    await input.repository.update((draft) => {
      draft.sharedCodeEnabled = enabled;
    });
    return { status: 200, body: { ok: true, sharedCodeEnabled: enabled } };
  }
  const callsign = normalizeCallsign(input.callsign);
  if (!callsign) return fail(400, "invalid_callsign");
  if (input.action === "revoke-code") {
    const callsigns = await input.repository.update((draft) => {
      delete draft.personal[callsign];
      return Object.keys(draft.personal);
    });
    return { status: 200, body: { ok: true, callsigns } };
  }
  if (input.personalCode.length < MIN_TEAM_CODE_LENGTH_SAFE) return fail(400, "invalid_request");
  const callsigns = await input.repository.update((draft) => {
    draft.personal[callsign] = hashSecret(input.personalCode);
    return Object.keys(draft.personal);
  });
  return { status: 200, body: { ok: true, callsigns } };
}

const MIN_TEAM_CODE_LENGTH_SAFE = 4;

function fail(status: number, error: AdminError) {
  return { status, body: { ok: false, error } };
}

function liveKitGateway(config: EffectiveRadioConfig): RoomGateway {
  const client = new RoomServiceClient(
    toHttpUrl(config.livekitUrl),
    config.apiKey,
    config.apiSecret,
  );
  return {
    async list(room) {
      const people = await client.listParticipants(room);
      return people
        .map((person) => ({
          identity: person.identity,
          speaking: (person.tracks ?? []).some(
            (track) => track.source === TrackSource.MICROPHONE && !track.muted,
          ),
        }))
        .sort((left, right) => left.identity.localeCompare(right.identity));
    },
    async sendData(room, payload, topic, identities) {
      try {
        await client.sendData(room, payload, DataPacket_Kind.RELIABLE, {
          topic,
          ...(identities.length > 0 ? { destinationIdentities: identities } : {}),
        });
        return true;
      } catch {
        return false;
      }
    },
    async remove(room, identity) {
      try {
        const people = await client.listParticipants(room);
        if (!people.some((person) => person.identity === identity)) return "missing";
        await client.removeParticipant(room, identity);
        return "removed";
      } catch {
        return "unavailable";
      }
    },
  };
}

function toHttpUrl(livekitUrl: string): string {
  const url = new URL(livekitUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.toString().replace(/\/$/, "");
}

export function personalCodeMatches(
  code: string,
  secret: { hash: string; salt: string } | undefined,
): boolean {
  if (!secret) return false;
  return verifySecret(code, secret.hash, secret.salt);
}
