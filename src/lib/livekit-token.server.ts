import { AccessToken, TrackSource } from "livekit-server-sdk";

import {
  evaluateRadioAccess,
  normalizeLiveKitUrl,
  normalizeRoomName,
  type RadioAccessDenial,
} from "@/lib/radio-access";

export const DEFAULT_RADIO_ROOM = "rescue-takbai";
const TOKEN_TTL = "6h";

export type RadioServerConfig = {
  livekitUrl: string;
  apiKey: string;
  apiSecret: string;
  accessCode: string;
  room: string;
};

export type RadioTokenResult =
  | {
      ok: true;
      status: 200;
      token: string;
      url: string;
      room: string;
      identity: string;
    }
  | {
      ok: false;
      status: 400 | 401 | 503;
      error: RadioAccessDenial | "invalid_request";
    };

type EnvSource = Record<string, string | undefined>;

export function readRadioServerConfig(env: EnvSource = process.env): RadioServerConfig | null {
  const livekitUrl = normalizeLiveKitUrl(env["LIVEKIT_URL"] ?? "");
  const apiKey = env["LIVEKIT_API_KEY"]?.trim() ?? "";
  const apiSecret = env["LIVEKIT_API_SECRET"] ?? "";
  const accessCode = env["RADIO_ACCESS_CODE"] ?? "";
  const room = normalizeRoomName(env["LIVEKIT_ROOM"], DEFAULT_RADIO_ROOM);
  if (!livekitUrl || !apiKey || !apiSecret || !accessCode.trim() || !room) return null;
  return { livekitUrl, apiKey, apiSecret, accessCode, room };
}

export async function createLiveKitParticipantToken(
  config: RadioServerConfig,
  identity: string,
): Promise<string> {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity,
    name: identity,
    ttl: TOKEN_TTL,
  });
  token.addGrant({
    roomJoin: true,
    room: config.room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canPublishSources: [TrackSource.MICROPHONE],
  });
  return token.toJwt();
}

export async function issueRadioToken(
  config: RadioServerConfig | null,
  input: { callsign: string; accessCode: string },
): Promise<RadioTokenResult> {
  if (!config) {
    return { ok: false, status: 503, error: "not_configured" };
  }
  const decision = evaluateRadioAccess(input, config.accessCode);
  if (!decision.ok) {
    return {
      ok: false,
      status: decision.error === "invalid_callsign" ? 400 : 401,
      error: decision.error,
    };
  }
  const token = await createLiveKitParticipantToken(config, decision.identity);
  return {
    ok: true,
    status: 200,
    token,
    url: config.livekitUrl,
    room: config.room,
    identity: decision.identity,
  };
}

export async function handleRadioTokenRequest(request: Request): Promise<Response> {
  let payload: unknown;
  try {
    const text = await request.text();
    if (text.length === 0 || text.length > 4096) {
      return tokenJson({ ok: false, error: "invalid_request" }, 400);
    }
    payload = JSON.parse(text) as unknown;
  } catch {
    return tokenJson({ ok: false, error: "invalid_request" }, 400);
  }

  const record =
    payload !== null && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const callsign = typeof record?.["callsign"] === "string" ? record["callsign"] : "";
  const accessCode = typeof record?.["accessCode"] === "string" ? record["accessCode"] : "";
  const result = await issueRadioToken(readRadioServerConfig(), { callsign, accessCode });
  if (!result.ok) {
    return tokenJson({ ok: false, error: result.error }, result.status);
  }
  return tokenJson(
    {
      ok: true,
      token: result.token,
      url: result.url,
      room: result.room,
      identity: result.identity,
    },
    200,
  );
}

function tokenJson(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
