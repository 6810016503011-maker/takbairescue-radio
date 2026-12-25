import {
  asRecord,
  isResponse,
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
} from "@/lib/api-response";
import { issueBackupTicket } from "@/lib/backup-ticket.server";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import {
  latestControl,
  runAdminAction,
  roomGatewayFor,
  verifyParticipantToken,
} from "@/lib/radio-admin.server";
import {
  authenticateApprovedMember,
  authenticateOperator,
  dropSession,
  liveKitEnvLocked,
  publicSetupView,
  resolveEffectiveConfig,
  restoreOperatorSession,
  secretMatches,
  validateSetupDraft,
} from "@/lib/radio-auth.server";
import { dropMemberSession } from "@/lib/member-accounts.server";
import { isMemberSessionToken } from "@/lib/member-password";
import { getRadioRepository, radioKvHealth } from "@/lib/radio-repository";
import { SESSION_TTL_MS } from "@/lib/radio-types";
import {
  publicLinkView,
  readLinkStatus,
  reportMinutesQuota,
} from "@/lib/radio-link-status.server";

export const SESSION_COOKIE = "radio_session";

const LOGIN_LIMIT = 20;
const SETUP_LIMIT = 10;
const ADMIN_LIMIT = 10;
const WINDOW_MS = 15 * 60 * 1000;


async function authorizedParticipant(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const state = await getRadioRepository().read();
    const config = resolveEffectiveConfig(state);
    return Boolean(await verifyParticipantToken(config, token));
  } catch (error) {
    console.error("health auth failed", error);
    return false;
  }
}

function bearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  try {
    return new URL(request.url).searchParams.get("token") ?? "";
  } catch {
    return "";
  }
}

export function rejectMethod(allow: string): Response {
  return methodNotAllowed(allow);
}

export async function handleRadioHealth(request: Request): Promise<Response> {
  if (request.method === "POST") {
    const payload = await readJsonBody(request, 4_096);
    if (!isResponse(payload)) {
      const record = asRecord(payload);
      const event = record ? stringField(record, "event") : "";
      // livekit_ok is never accepted from clients — only the scheduled Worker probe may clear the flag.
      if (event === "probe_livekit") {
        return jsonResponse({ ok: false, error: "forbidden" }, 403);
      }
      if (event === "minutes_quota") {
        const token = (record ? stringField(record, "token") : "") || bearerToken(request);
        if (!(await authorizedParticipant(token))) {
          return jsonResponse({ ok: false, error: "unauthorized" }, 401);
        }
        await reportMinutesQuota();
      }
    }
  }
  let configured = false;
  let room = "";
  let livekitHost = "";
  try {
    const state = await getRadioRepository().read();
    const config = resolveEffectiveConfig(state);
    configured = Boolean(config.livekitUrl && config.apiKey && config.apiSecret);
    room = config.configured ? config.room : "";
    try {
      livekitHost = config.livekitUrl ? new URL(config.livekitUrl).host : "";
    } catch {
      livekitHost = "";
    }
  } catch (error) {
    console.error("health config read failed", error);
  }
  const bridge = await probeBridge(process.env["ZELLO_BRIDGE_URL"] ?? "");
  const link = publicLinkView(await readLinkStatus());
  const minutesQuota =
    link.minutesQuota ||
    bridge.livekitError === "minutes_quota" ||
    /minutes limit exceeded|connection minutes/i.test(String(bridge.livekitError ?? ""));
  return jsonResponse(
    {
      ok: true,
      service: "takbairescue-radio",
      configured,
      room,
      livekitHost,
      kv: radioKvHealth(),
      bridge,
      minutesQuota,
      preferBackup: minutesQuota || link.preferBackup,
      quotaUntil: link.quotaUntil,
    },
    200,
  );
}

async function probeBridge(rawUrl: string): Promise<{
  configured: boolean;
  reachable: boolean;
  ok: boolean | null;
  livekit: string | null;
  zello: string | null;
  livekitError: string | null;
}> {
  const url = publicBridgeStatusUrl(rawUrl);
  if (!url) {
    return { configured: false, reachable: false, ok: null, livekit: null, zello: null, livekitError: null };
  }
  try {
    const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(5000) });
    const body = (await response.json()) as Record<string, unknown>;
    return {
      configured: true,
      reachable: true,
      ok: body["ok"] === true,
      livekit: typeof body["livekit"] === "string" ? body["livekit"] : null,
      zello: typeof body["zello"] === "string" ? body["zello"] : null,
      livekitError: typeof body["livekitError"] === "string" ? body["livekitError"] : null,
    };
  } catch {
    return { configured: true, reachable: false, ok: null, livekit: null, zello: null, livekitError: null };
  }
}

function publicBridgeStatusUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.pathname = "/status";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}


export async function handleRadioSetup(request: Request): Promise<Response> {
  if (request.method === "GET") return setupStatus();
  if (request.method !== "POST") return methodNotAllowed("GET, POST");
  return saveSetup(request);
}

async function setupStatus(): Promise<Response> {
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  const link = publicLinkView(await readLinkStatus());
  return jsonResponse({ ...publicSetupView(config), ...link }, 200);
}

async function saveSetup(request: Request): Promise<Response> {
  const limit = consumeRateLimit(`setup:${clientIp(request)}`, SETUP_LIMIT, WINDOW_MS);
  if (!limit.allowed) {
    return jsonResponse({ ok: false, error: "rate_limited" }, 429, {
      "retry-after": String(limit.retryAfterSeconds),
    });
  }
  if (liveKitEnvLocked()) return jsonResponse({ ok: false, error: "env_locked" }, 403);
  const payload = await readJsonBody(request, 16_384);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);

  const repository = getRadioRepository();
  const state = await repository.read();
  const current = resolveEffectiveConfig(state);
  if (current.adminPin && !secretMatches(stringField(record, "currentPin"), current.adminPin)) {
    return jsonResponse({ ok: false, error: "wrong_pin" }, 401);
  }
  const draft = validateSetupDraft({
    livekitUrl: stringField(record, "livekitUrl"),
    apiKey: stringField(record, "apiKey"),
    apiSecret: stringField(record, "apiSecret"),
    accessCode: stringField(record, "accessCode"),
    room: stringField(record, "room"),
    priorityCode: stringField(record, "priorityCode"),
    adminPin: stringField(record, "adminPin"),
    currentPin: stringField(record, "currentPin"),
    needsPin: current.adminPin !== null,
  });
  if (!draft.ok) return jsonResponse({ ok: false, error: draft.error }, 400);
  const adminPin = draft.config.keepAdmin ? state.config?.adminPin : draft.config.adminPin;
  if (!adminPin) return jsonResponse({ ok: false, error: "invalid_pin" }, 400);
  await repository.update((next) => {
    next.config = {
      livekitUrl: draft.config.livekitUrl,
      apiKey: draft.config.apiKey,
      apiSecret: draft.config.apiSecret,
      accessCode: draft.config.accessCode,
      priorityCode: draft.config.priorityCode,
      adminPin,
      room: draft.config.room,
    };
  });
  return jsonResponse({ ok: true }, 200);
}

export async function handleRadioToken(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 8_192);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const memberSession = stringField(record, "session") || bearerToken(request);
  const result =
    record["asAdmin"] === true
      ? await authenticateOperator({
          callsign: stringField(record, "callsign"),
          accessCode: stringField(record, "accessCode"),
          priorityCode: stringField(record, "priorityCode"),
          asAdmin: true,
        })
      : isMemberSessionToken(memberSession)
        ? await authenticateApprovedMember(memberSession)
        : { ok: false as const, status: 401, error: "login_required" as const };
  if (!result.ok) {
    if (
      result.error === "invalid_code" ||
      result.error === "wrong_pin" ||
      result.error === "invalid_priority"
    ) {
      const limit = consumeRateLimit(`login:${clientIp(request)}`, LOGIN_LIMIT, WINDOW_MS);
      if (!limit.allowed) {
        return jsonResponse({ ok: false, error: "rate_limited" }, 429, {
          "retry-after": String(limit.retryAfterSeconds),
        });
      }
    }
    return jsonResponse({ ok: false, error: result.error }, result.status);
  }
  return jsonResponse(await loginPayload(result), 200, {
    "set-cookie": sessionCookie(result.session, request, Math.floor(SESSION_TTL_MS / 1000)),
  });
}

export async function handleRadioSession(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 8_192);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const session = stringField(record, "session") || readCookie(request, SESSION_COOKIE);
  if (record["logout"] === true) {
    await dropSession(session);
    if (isMemberSessionToken(session)) await dropMemberSession(session);
    return jsonResponse({ ok: true }, 200, {
      "set-cookie": sessionCookie("", request, 0),
    });
  }
  const result = await restoreOperatorSession(session);
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error }, result.status, {
      "set-cookie": sessionCookie("", request, 0),
    });
  }
  return jsonResponse(await loginPayload(result), 200, {
    "set-cookie": sessionCookie(result.session, request, Math.floor(SESSION_TTL_MS / 1000)),
  });
}

export async function handleRadioAdmin(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 48_000);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const repository = getRadioRepository();
  const state = await repository.read();
  const config = resolveEffectiveConfig(state);
  const action = stringField(record, "action");
  const outcome = await runAdminAction({
    action,
    pin: stringField(record, "pin"),
    token: stringField(record, "token"),
    callsign: stringField(record, "callsign"),
    personalCode: stringField(record, "personalCode"),
    enabled: typeof record["enabled"] === "boolean" ? record["enabled"] : null,
    phase: stringField(record, "phase"),
    config,
    state,
    repository,
    gateway: roomGatewayFor(config),
    report: record["report"],
    session: stringField(record, "session"),
    fcmToken: stringField(record, "fcmToken"),
    allowRemoteWake:
      typeof record["allowRemoteWake"] === "boolean" ? record["allowRemoteWake"] : null,
    chatMuted: typeof record["chatMuted"] === "boolean" ? record["chatMuted"] : null,
    remove: record["remove"] === true,
  });
  if (outcome.body["error"] === "unauthorized") {
    const limit = consumeRateLimit(`admin:${clientIp(request)}`, ADMIN_LIMIT, WINDOW_MS);
    if (!limit.allowed) {
      return jsonResponse({ ok: false, error: "rate_limited" }, 429, {
        "retry-after": String(limit.retryAfterSeconds),
      });
    }
  }
  return jsonResponse(outcome.body, outcome.status);
}

export async function handleRadioFloor(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 8_192);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const repository = getRadioRepository();
  const state = await repository.read();
  const config = resolveEffectiveConfig(state);
  const participant = await verifyParticipantToken(config, stringField(record, "token"));
  const identity = stringField(record, "identity");
  if (!participant || participant.identity !== identity) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }
  const outcome = await runAdminAction({
    action: "floor",
    pin: "",
    token: stringField(record, "token"),
    callsign: identity,
    personalCode: "",
    enabled: null,
    phase: "",
    config,
    state,
    repository,
    gateway: roomGatewayFor(config),
  });
  return jsonResponse(outcome.body, outcome.status);
}

export async function handleBackupTicket(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 16_384);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  const issued = await issueBackupTicket(config, stringField(record, "token"));
  if (!issued.ok) {
    const status = issued.error === "not_configured" ? 503 : 401;
    return jsonResponse({ ok: false, error: issued.error }, status);
  }
  return jsonResponse({ ok: true, ticket: issued.ticket }, 200);
}

function publicLogin(result: {
  token: string;
  url: string;
  room: string;
  identity: string;
  role: string;
  admin: boolean;
  session: string;
}) {
  return {
    ok: true,
    token: result.token,
    url: result.url,
    room: result.room,
    identity: result.identity,
    role: result.role,
    admin: result.admin,
    session: result.session,
  };
}

async function loginPayload(result: {
  token: string;
  url: string;
  room: string;
  identity: string;
  role: string;
  admin: boolean;
  session: string;
}) {
  const state = await getRadioRepository().read();
  return { ...publicLogin(result), control: latestControl(state, result.identity) };
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

export function readCookie(request: Request, name: string): string {
  const header = request.headers.get("cookie");
  if (!header) return "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

export function sessionCookie(token: string, request: Request, maxAge: number): string {
  const secure =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
