import type { RadioTokenError } from "@/lib/radio-access";
import type { RadioRole } from "@/lib/radio-types";

export const RADIO_TOKEN_PATH = "/api/radio-token";

export type RadioTokenSuccess = {
  ok: true;
  token: string;
  url: string;
  room: string;
  identity: string;
  role: RadioRole;
  admin: boolean;
  session?: string;
};

export type RadioTokenFailure = {
  ok: false;
  error: RadioTokenError;
};

export async function requestRadioToken(input: {
  callsign: string;
  accessCode: string;
  priorityCode?: string;
  asAdmin?: boolean;
}): Promise<RadioTokenSuccess | RadioTokenFailure> {
  return readTokenResponse(() =>
    fetch(RADIO_TOKEN_PATH, {
      method: "POST",
      credentials: "include",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        callsign: input.callsign,
        accessCode: input.accessCode,
        priorityCode: input.priorityCode ?? "",
        asAdmin: input.asAdmin === true,
      }),
    }),
  );
}

export async function requestRadioTokenWithSession(
  session: string,
): Promise<RadioTokenSuccess | RadioTokenFailure> {
  return readTokenResponse(() =>
    fetch(RADIO_TOKEN_PATH, {
      method: "POST",
      credentials: "include",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ session }),
    }),
  );
}

export async function restoreRadioSession(
  session: string,
): Promise<RadioTokenSuccess | RadioTokenFailure> {
  return readTokenResponse(() =>
    fetch("/api/radio-session", {
      method: "POST",
      credentials: "include",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ session }),
    }),
  );
}

export async function logoutRadioSession(session: string): Promise<void> {
  await fetch("/api/radio-session", {
    method: "POST",
    credentials: "include",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ session, logout: true }),
  }).catch(() => undefined);
}

const SESSION_KEY = "rescue-radio-session";

export function rememberSession(session: string | undefined): void {
  if (!session) return;
  if (typeof localStorage !== "undefined") localStorage.setItem(SESSION_KEY, session);
  if (typeof sessionStorage !== "undefined") sessionStorage.setItem(SESSION_KEY, session);
}

export function readRememberedSession(): string {
  if (typeof sessionStorage !== "undefined") {
    const fromSession = sessionStorage.getItem(SESSION_KEY);
    if (fromSession) return fromSession;
  }
  if (typeof localStorage !== "undefined") return localStorage.getItem(SESSION_KEY) ?? "";
  return "";
}

export function forgetSession(): void {
  if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(SESSION_KEY);
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem("rescue-radio-access-code");
  }
}

function clearLegacySession(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem("rescue-radio-access-code");
}

async function readTokenResponse(
  send: () => Promise<Response>,
): Promise<RadioTokenSuccess | RadioTokenFailure> {
  let response: Response;
  try {
    response = await send();
  } catch {
    return { ok: false, error: "unavailable" };
  }
  let body: unknown;
  try {
    body = (await response.json()) as unknown;
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (body === null || typeof body !== "object") return { ok: false, error: "unavailable" };
  const record = body as Record<string, unknown>;
  if (
    record["ok"] === true &&
    typeof record["token"] === "string" &&
    typeof record["url"] === "string" &&
    typeof record["room"] === "string" &&
    typeof record["identity"] === "string"
  ) {
    const role = record["role"] === "priority" ? "priority" : "regular";
    const success: RadioTokenSuccess = {
      ok: true,
      token: record["token"],
      url: record["url"],
      room: record["room"],
      identity: record["identity"],
      role,
      admin: record["admin"] === true,
    };
    if (typeof record["session"] === "string" && record["session"].length > 0) {
      success.session = record["session"];
    }
    return success;
  }
  const error = record["error"];
  if (
    error === "not_configured" ||
    error === "invalid_callsign" ||
    error === "invalid_code" ||
    error === "invalid_priority" ||
    error === "invalid_request" ||
    error === "banned" ||
    error === "wrong_pin" ||
    error === "rate_limited" ||
    error === "login_required" ||
    error === "pending_approval" ||
    error === "account_rejected" ||
    error === "account_suspended" ||
    error === "profile_incomplete"
  ) {
    return { ok: false, error };
  }
  return { ok: false, error: "unavailable" };
}
