import { createServer, type Server } from "node:http";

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
  };
}

export function startStatusServer(port: number, snapshot: () => BridgeSnapshot): Server {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://bridge.local");
    if (request.method === "OPTIONS") {
      writeCors(response, 204);
      response.end();
      return;
    }
    if (request.method !== "GET" || (url.pathname !== "/health" && url.pathname !== "/status" && url.pathname !== "/healthz")) {
      writeCors(response, 404);
      response.end(JSON.stringify({ ok: false, error: "not_found" }));
      return;
    }
    const body = snapshot();
    writeCors(response, body.ok || url.pathname === "/status" ? 200 : 503);
    response.end(JSON.stringify(body));
  });
  server.listen(port, "0.0.0.0");
  return server;
}

function writeCors(response: import("node:http").ServerResponse, status: number): void {
  response.writeHead(status, {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "accept, content-type",
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
}
