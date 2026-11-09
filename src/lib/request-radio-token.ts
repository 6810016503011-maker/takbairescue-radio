import type { RadioTokenError } from "@/lib/radio-access";

export const RADIO_TOKEN_PATH = "/api/radio-token";

export type RadioTokenSuccess = {
  ok: true;
  token: string;
  url: string;
  room: string;
  identity: string;
};

export type RadioTokenFailure = {
  ok: false;
  error: RadioTokenError;
};

export async function requestRadioToken(input: {
  callsign: string;
  accessCode: string;
}): Promise<RadioTokenSuccess | RadioTokenFailure> {
  let response: Response;
  try {
    response = await fetch(RADIO_TOKEN_PATH, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        callsign: input.callsign,
        accessCode: input.accessCode,
      }),
    });
  } catch {
    return { ok: false, error: "unavailable" };
  }

  let body: unknown;
  try {
    body = (await response.json()) as unknown;
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (body === null || typeof body !== "object") {
    return { ok: false, error: "unavailable" };
  }
  const record = body as Record<string, unknown>;
  if (
    record["ok"] === true &&
    typeof record["token"] === "string" &&
    typeof record["url"] === "string" &&
    typeof record["room"] === "string" &&
    typeof record["identity"] === "string"
  ) {
    return {
      ok: true,
      token: record["token"],
      url: record["url"],
      room: record["room"],
      identity: record["identity"],
    };
  }
  const error = record["error"];
  if (
    error === "not_configured" ||
    error === "invalid_callsign" ||
    error === "invalid_code" ||
    error === "invalid_request"
  ) {
    return { ok: false, error };
  }
  return { ok: false, error: "unavailable" };
}
