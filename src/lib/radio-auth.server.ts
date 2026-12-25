import {
  accessCodesMatch,
  normalizeCallsign,
  normalizeLiveKitUrl,
  normalizeRoomName,
} from "@/lib/radio-access";
import { createLiveKitParticipantToken, DEFAULT_RADIO_ROOM } from "@/lib/livekit-token.server";
import { getRadioRepository, type RadioRepository } from "@/lib/radio-repository";
import { hashSecret, randomToken, sha256, verifySecret } from "@/lib/secret-hash";
import { signOperatorSession, verifyOperatorSession } from "@/lib/radio-session-token";
import {
  MIN_ADMIN_PIN_LENGTH,
  MIN_PRIORITY_CODE_LENGTH,
  MIN_TEAM_CODE_LENGTH,
  SESSION_TTL_MS,
  type HashedSecret,
  type RadioRole,
  type RadioState,
  type StoredRadioConfig,
} from "@/lib/radio-types";

export type PlainOrHash = { kind: "plain"; value: string } | { kind: "hash"; secret: HashedSecret };

export type EffectiveRadioConfig = {
  livekitUrl: string;
  apiKey: string;
  apiSecret: string;
  room: string;
  fromEnv: boolean;
  teamCode: PlainOrHash | null;
  priorityCode: PlainOrHash | null;
  adminPin: PlainOrHash | null;
  sharedCodeEnabled: boolean;
  configured: boolean;
};

export type LoginInput = {
  callsign: string;
  accessCode: string;
  priorityCode: string;
  asAdmin: boolean;
};

export type LoginError =
  | "invalid_request"
  | "invalid_callsign"
  | "invalid_code"
  | "invalid_priority"
  | "banned"
  | "wrong_pin"
  | "not_configured"
  | "rate_limited"
  | "login_required"
  | "pending_approval"
  | "account_rejected"
  | "account_suspended"
  | "profile_incomplete";

export type LoginSuccess = {
  ok: true;
  token: string;
  url: string;
  room: string;
  identity: string;
  role: RadioRole;
  admin: boolean;
  session: string;
};

export type LoginResult = LoginSuccess | { ok: false; status: number; error: LoginError };

export function liveKitEnvLocked(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    normalizeLiveKitUrl(env["LIVEKIT_URL"] ?? "") &&
    env["LIVEKIT_API_KEY"]?.trim() &&
    env["LIVEKIT_API_SECRET"],
  );
}

export function resolveEffectiveConfig(
  state: RadioState,
  env: NodeJS.ProcessEnv = process.env,
): EffectiveRadioConfig {
  const fromEnv = liveKitEnvLocked(env);
  const stored = state.config;
  const livekitUrl = fromEnv
    ? (normalizeLiveKitUrl(env["LIVEKIT_URL"] ?? "") as string)
    : (stored?.livekitUrl ?? "");
  const apiKey = fromEnv ? (env["LIVEKIT_API_KEY"]?.trim() ?? "") : (stored?.apiKey ?? "");
  const apiSecret = fromEnv ? (env["LIVEKIT_API_SECRET"] ?? "") : (stored?.apiSecret ?? "");
  const room =
    normalizeRoomName(fromEnv ? env["LIVEKIT_ROOM"] : stored?.room, DEFAULT_RADIO_ROOM) ??
    DEFAULT_RADIO_ROOM;
  const envTeam = env["RADIO_ACCESS_CODE"] ?? "";
  const envPriority = env["RADIO_PRIORITY_CODE"] ?? "";
  const envAdmin = env["RADIO_ADMIN_PIN"] ?? "";
  const teamCode: PlainOrHash | null = envTeam.trim()
    ? { kind: "plain", value: envTeam }
    : stored
      ? { kind: "hash", secret: stored.accessCode }
      : null;
  const priorityCode: PlainOrHash | null = envPriority.trim()
    ? { kind: "plain", value: envPriority }
    : stored?.priorityCode
      ? { kind: "hash", secret: stored.priorityCode }
      : null;
  const adminPin: PlainOrHash | null =
    envAdmin.length >= MIN_ADMIN_PIN_LENGTH
      ? { kind: "plain", value: envAdmin }
      : stored
        ? { kind: "hash", secret: stored.adminPin }
        : null;
  return {
    livekitUrl,
    apiKey,
    apiSecret,
    room,
    fromEnv,
    teamCode,
    priorityCode,
    adminPin,
    sharedCodeEnabled: state.sharedCodeEnabled,
    configured: Boolean(
      livekitUrl && apiKey && apiSecret && (teamCode || Object.keys(state.personal).length > 0),
    ),
  };
}

export function secretMatches(provided: string, secret: PlainOrHash | null): boolean {
  if (!secret || provided.length === 0) return false;
  if (secret.kind === "plain") return accessCodesMatch(provided, secret.value);
  return verifySecret(provided, secret.secret.hash, secret.secret.salt);
}

export function validateSetupDraft(input: {
  livekitUrl: string;
  apiKey: string;
  apiSecret: string;
  accessCode: string;
  room: string;
  priorityCode: string;
  adminPin: string;
  currentPin: string;
  needsPin: boolean;
}):
  | {
      ok: true;
      config: Omit<StoredRadioConfig, "adminPin"> & {
        adminPin: HashedSecret | null;
        keepAdmin: boolean;
      };
    }
  | { ok: false; error: string } {
  const livekitUrl = normalizeLiveKitUrl(input.livekitUrl);
  if (!livekitUrl) return { ok: false, error: "invalid_url" };
  const apiKey = input.apiKey.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(apiKey)) return { ok: false, error: "invalid_key" };
  if (input.apiSecret.trim().length < 8) return { ok: false, error: "invalid_secret" };
  if (input.accessCode.length < MIN_TEAM_CODE_LENGTH) return { ok: false, error: "invalid_code" };
  const priority = input.priorityCode;
  if (priority.length > 0 && priority.length < MIN_PRIORITY_CODE_LENGTH) {
    return { ok: false, error: "invalid_priority" };
  }
  const room = normalizeRoomName(input.room, DEFAULT_RADIO_ROOM);
  if (!room) return { ok: false, error: "invalid_room" };
  const nextPin = input.adminPin;
  if (!input.needsPin && nextPin.length < MIN_ADMIN_PIN_LENGTH) {
    return { ok: false, error: "invalid_pin" };
  }
  if (input.needsPin && nextPin.length > 0 && nextPin.length < MIN_ADMIN_PIN_LENGTH) {
    return { ok: false, error: "invalid_pin" };
  }
  if (input.needsPin && nextPin.length === 0 && input.currentPin.length === 0) {
    return { ok: false, error: "wrong_pin" };
  }
  return {
    ok: true,
    config: {
      livekitUrl,
      apiKey,
      apiSecret: input.apiSecret,
      accessCode: hashSecret(input.accessCode),
      priorityCode: priority.length > 0 ? hashSecret(priority) : null,
      adminPin: nextPin.length > 0 ? hashSecret(nextPin) : null,
      keepAdmin: nextPin.length === 0,
      room,
    },
  };
}

export async function authenticateOperator(
  input: LoginInput,
  repository: RadioRepository = getRadioRepository(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoginResult> {
  const state = await repository.read();
  const config = resolveEffectiveConfig(state, env);
  if (!config.livekitUrl || !config.apiKey || !config.apiSecret) {
    return { ok: false, status: 503, error: "not_configured" };
  }
  const identity = normalizeCallsign(input.callsign);
  if (!identity) return { ok: false, status: 400, error: "invalid_callsign" };
  if (state.banned.includes(identity)) return { ok: false, status: 403, error: "banned" };

  let role: RadioRole = "regular";
  let admin = false;
  if (input.asAdmin) {
    if (
      !secretMatches(input.accessCode, config.adminPin) &&
      !secretMatches(input.accessCode, config.priorityCode)
    ) {
      return { ok: false, status: 401, error: "wrong_pin" };
    }
    role = "priority";
    admin = true;
  } else {
    // Regular members must use an approved account session. Team/personal codes no longer
    // open the radio room.
    return { ok: false, status: 401, error: "login_required" };
  }

  const token = await createLiveKitParticipantToken(
    {
      livekitUrl: config.livekitUrl,
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      accessCode: "stored",
      room: config.room,
    },
    identity,
    { role, admin },
  );
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const session = issueSessionToken({ identity, role, admin, expiresAt, apiSecret: config.apiSecret });
  // Best-effort KV write only: signed sessions still restore when the free-plan
  // KV write quota (1000/day) is exhausted.
  try {
    await repository.update((draft) => {
      draft.sessions[sha256(session)] = { identity, role, admin, expiresAt };
      pruneSessions(draft, Date.now());
    });
  } catch (error) {
    console.error("session persist failed", error);
  }
  return {
    ok: true,
    token,
    url: config.livekitUrl,
    room: config.room,
    identity,
    role,
    admin,
    session,
  };
}

export async function authenticateApprovedMember(
  session: string,
  repository: RadioRepository = getRadioRepository(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoginResult> {
  const { readMemberSession, sessionRevoked, statusError, profileComplete } = await import(
    "@/lib/member-accounts.server"
  );
  if (!session) return { ok: false, status: 401, error: "login_required" };
  const account = await readMemberSession(session);
  if (!account || (await sessionRevoked(account, session))) {
    return { ok: false, status: 401, error: "login_required" };
  }
  const blocked = statusError(account.status);
  if (blocked) return { ok: false, status: 403, error: blocked };
  if (!profileComplete(account)) return { ok: false, status: 403, error: "profile_incomplete" };

  const state = await repository.read();
  const config = resolveEffectiveConfig(state, env);
  if (!config.livekitUrl || !config.apiKey || !config.apiSecret) {
    return { ok: false, status: 503, error: "not_configured" };
  }
  const identity = normalizeCallsign(account.radioId);
  if (!identity) return { ok: false, status: 400, error: "invalid_callsign" };
  if (state.banned.includes(identity)) return { ok: false, status: 403, error: "banned" };

  const token = await createLiveKitParticipantToken(
    {
      livekitUrl: config.livekitUrl,
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      accessCode: "stored",
      room: config.room,
    },
    identity,
    { role: "regular", admin: false },
  );
  const expiresAt = Date.now() + SESSION_TTL_MS;
  try {
    await repository.update((draft) => {
      draft.sessions[sha256(session)] = { identity, role: "regular", admin: false, expiresAt };
    });
  } catch (error) {
    console.error("member session persist failed", error);
  }
  return {
    ok: true,
    token,
    url: config.livekitUrl,
    room: config.room,
    identity,
    role: "regular",
    admin: false,
    session,
  };
}

export async function restoreOperatorSession(
  session: string,
  repository: RadioRepository = getRadioRepository(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoginResult> {
  if (!session) return { ok: false, status: 401, error: "invalid_request" };
  const { isMemberSessionToken } = await import("@/lib/member-password");
  if (isMemberSessionToken(session)) {
    return authenticateApprovedMember(session, repository, env);
  }
  const state = await repository.read();
  const config = resolveEffectiveConfig(state, env);
  if (!config.livekitUrl || !config.apiKey || !config.apiSecret) {
    return { ok: false, status: 503, error: "not_configured" };
  }
  const signed = verifyOperatorSession(session, config.apiSecret);
  const record = signed ?? state.sessions[sha256(session)];
  if (!record || record.expiresAt <= Date.now()) {
    return { ok: false, status: 401, error: "invalid_request" };
  }
  if (state.banned.includes(record.identity)) return { ok: false, status: 403, error: "banned" };
  if (!record.admin) {
    const { gateRadioIdentity } = await import("@/lib/member-accounts.server");
    const gate = await gateRadioIdentity({ identity: record.identity, admin: false });
    if (!gate.ok) return { ok: false, status: gate.status, error: gate.error };
  }
  const token = await createLiveKitParticipantToken(
    {
      livekitUrl: config.livekitUrl,
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      accessCode: "stored",
      room: config.room,
    },
    record.identity,
    { role: record.role, admin: record.admin },
  );
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const nextSession = issueSessionToken({
    identity: record.identity,
    role: record.role,
    admin: record.admin,
    expiresAt,
    apiSecret: config.apiSecret,
  });
  // Refresh the signed session without requiring a KV write.
  if (!signed) {
    try {
      await repository.update((draft) => {
        const current = draft.sessions[sha256(session)];
        if (current) current.expiresAt = expiresAt;
      });
    } catch (error) {
      console.error("session refresh persist failed", error);
    }
  }
  return {
    ok: true,
    token,
    url: config.livekitUrl,
    room: config.room,
    identity: record.identity,
    role: record.role,
    admin: record.admin,
    session: nextSession,
  };
}

export async function dropSession(
  session: string,
  repository: RadioRepository = getRadioRepository(),
): Promise<void> {
  if (!session) return;
  const key = sha256(session);
  await repository.update((draft) => {
    delete draft.sessions[key];
  });
}

function pruneSessions(state: RadioState, now: number): void {
  for (const [key, record] of Object.entries(state.sessions)) {
    if (record.expiresAt <= now) delete state.sessions[key];
  }
}

export function publicSetupView(config: EffectiveRadioConfig) {
  let livekitHost = "";
  try {
    livekitHost = config.livekitUrl ? new URL(config.livekitUrl).host : "";
  } catch {
    livekitHost = "";
  }
  return {
    configured: config.configured,
    room: config.configured ? config.room : "",
    livekitHost,
    needsPin: config.adminPin !== null,
    fromEnv: config.fromEnv,
    backupUrl: publicWsUrl(process.env["BACKUP_WS_URL"] ?? ""),
    zelloUrl: publicHttpUrl(process.env["ZELLO_BRIDGE_URL"] ?? ""),
  };
}

function publicWsUrl(value: string): string | null {
  const normalized = normalizeLiveKitUrl(value);
  return normalized;
}

function publicHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

function issueSessionToken(input: {
  identity: string;
  role: RadioRole;
  admin: boolean;
  expiresAt: number;
  apiSecret: string;
}): string {
  if (!input.apiSecret) return randomToken();
  return signOperatorSession(
    { identity: input.identity, role: input.role, admin: input.admin, expiresAt: input.expiresAt },
    input.apiSecret,
  );
}
