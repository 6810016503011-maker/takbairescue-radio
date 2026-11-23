import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export type LinkState = "connecting" | "connected" | "disconnected";

export type BridgeSnapshot = {
  ok: boolean;
  connected: boolean;
  busy: boolean;
  speaker: string | null;
  channel: string | null;
  livekit: LinkState;
  zello: LinkState | "online" | "offline";
  floor: "idle" | "livekit" | "zello";
  livekitSpeaker: string | null;
  uptimeSeconds: number;
  livekitError: string | null;
  backupClients: number;
  backupFloor: string | null;
};

export function createSnapshot(input: {
  channel: string;
  livekit: LinkState;
  zello: LinkState | "online" | "offline";
  floor: "idle" | "livekit" | "zello";
  speaker: string | null;
  livekitSpeaker: string | null;
  startedAt: number;
  now?: number;
  livekitError?: string | null;
  backupClients?: number;
  backupFloor?: string | null;
}): BridgeSnapshot {
  const zelloUp = input.zello === "connected" || input.zello === "online";
  const livekitUp = input.livekit === "connected";
  return {
    ok: livekitUp && zelloUp,
    connected: livekitUp && zelloUp,
    busy: input.floor === "zello",
    speaker: input.floor === "zello" ? input.speaker : null,
    channel: input.channel,
    livekit: input.livekit,
    zello: input.zello === "connected" ? "online" : input.zello,
    floor: input.floor,
    livekitSpeaker: input.floor === "livekit" ? input.livekitSpeaker : null,
    uptimeSeconds: Math.max(0, Math.floor(((input.now ?? Date.now()) - input.startedAt) / 1000)),
    livekitError: input.livekitError ?? null,
    backupClients: input.backupClients ?? 0,
    backupFloor: input.backupFloor ?? null,
  };
}

export type DebugToneInput = { durationMs: number; freqHz: number };
export type DebugToneResult = {
  ok: boolean;
  error?: string;
  durationMs?: number;
  packets?: number;
  captured?: number;
};

export function startStatusServer(
  port: number,
  snapshot: () => BridgeSnapshot,
  hooks?: {
    debugToken?: string;
    onDebugTone?: (input: DebugToneInput) => Promise<DebugToneResult>;
  },
): Server {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://bridge.local");
    if (request.method === "OPTIONS") {
      writeCors(response, 204);
      response.end();
      return;
    }
    if (url.pathname === "/debug/tone") {
      void handleDebugTone(request, response, hooks);
      return;
    }
    const path = url.pathname;
    if (request.method !== "GET" || (path !== "/health" && path !== "/status" && path !== "/healthz" && path !== "/ready")) {
      writeCors(response, 404);
      response.end(JSON.stringify({ ok: false, error: "not_found" }));
      return;
    }
    const body = snapshot();
    // /health and /healthz are liveness: the process can serve HTTP even if LiveKit
    // is over quota. Returning 503 here made Docker/Render stop routing and hid /health.
    const liveness = path === "/health" || path === "/healthz" || path === "/status";
    writeCors(response, liveness || body.ok ? 200 : 503);
    response.end(JSON.stringify(body));
  });
  server.listen(port, "0.0.0.0");
  return server;
}

async function handleDebugTone(
  request: IncomingMessage,
  response: ServerResponse,
  hooks?: {
    debugToken?: string;
    onDebugTone?: (input: DebugToneInput) => Promise<DebugToneResult>;
  },
): Promise<void> {
  if (request.method !== "POST") {
    writeCors(response, 405);
    response.end(JSON.stringify({ ok: false, error: "method_not_allowed" }));
    return;
  }
  const expected = hooks?.debugToken?.trim() ?? "";
  const provided = bearerToken(request.headers.authorization);
  if (!expected || !provided || !safeEqual(provided, expected)) {
    writeCors(response, 401);
    response.end(JSON.stringify({ ok: false, error: "unauthorized" }));
    return;
  }
  if (!hooks?.onDebugTone) {
    writeCors(response, 404);
    response.end(JSON.stringify({ ok: false, error: "not_found" }));
    return;
  }
  let durationMs = 10_000;
  let freqHz = 440;
  try {
    const raw = await readBody(request, 2048);
    if (raw) {
      const body = JSON.parse(raw) as { durationMs?: unknown; freqHz?: unknown };
      if (typeof body.durationMs === "number" && Number.isFinite(body.durationMs)) {
        durationMs = Math.min(20_000, Math.max(1_000, Math.round(body.durationMs)));
      }
      if (typeof body.freqHz === "number" && Number.isFinite(body.freqHz)) {
        freqHz = Math.min(4_000, Math.max(100, body.freqHz));
      }
    }
  } catch {
    writeCors(response, 400);
    response.end(JSON.stringify({ ok: false, error: "invalid_json" }));
    return;
  }
  try {
    const result = await hooks.onDebugTone({ durationMs, freqHz });
    writeCors(response, result.ok ? 200 : 409);
    response.end(JSON.stringify(result));
  } catch (error) {
    console.error(error);
    writeCors(response, 500);
    response.end(JSON.stringify({ ok: false, error: "tone_failed" }));
  }
}

function bearerToken(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return "";
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match?.[1]?.trim() ?? "";
}

function safeEqual(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function readBody(request: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function writeCors(response: ServerResponse, status: number): void {
  response.writeHead(status, {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "accept, content-type, authorization",
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
}
