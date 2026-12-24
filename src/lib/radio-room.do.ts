import { BackupRoomCore, type RoomSink } from "@/lib/backup-room-core";

type RadioRoomEnv = {
  BACKUP_WS_SECRET?: string;
};

type SocketAttachment = {
  room: string;
  identity?: string;
  role?: string;
  authed?: boolean;
};

const PING = '{"type":"ping"}';
const PONG = '{"type":"pong"}';

export class RadioRoom {
  private core: BackupRoomCore | null = null;
  private readonly sinks = new WeakMap<WebSocket, RoomSink>();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RadioRoomEnv,
  ) {
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    this.restoreHibernatedSockets();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/internal/power") {
      return this.broadcastPower(request);
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const match = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (!match) return new Response("not found", { status: 404 });
    const roomName = decodeURIComponent(match[1] ?? "");
    const pair = new WebSocketPair();
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room: roomName, authed: false } satisfies SocketAttachment);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = readAttachment(ws);
    if (!attachment?.room) {
      ws.close(4002, "no room");
      return;
    }
    if (!attachment.authed) {
      await this.authenticate(ws, attachment, message);
      return;
    }
    const room = this.ensureRoom(attachment.room);
    const sink = this.wrap(ws);
    if (typeof message === "string") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(message) as unknown;
      } catch {
        return;
      }
      room.onControl(sink, parsed);
      return;
    }
    room.onAudio(sink, message);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const sink = this.sinks.get(ws);
    if (sink && this.core) this.core.remove(sink);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  private async broadcastPower(request: Request): Promise<Response> {
    let body: { room?: unknown; target?: unknown; on?: unknown; id?: unknown; at?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ ok: false, error: "invalid_request" }, { status: 400 });
    }
    const roomName = typeof body.room === "string" ? body.room : "";
    const id = typeof body.id === "string" ? body.id : "";
    if (!roomName || !id || typeof body.on !== "boolean") {
      return Response.json({ ok: false, error: "invalid_request" }, { status: 400 });
    }
    const room = this.ensureRoom(roomName);
    const delivered = room.broadcastPower({
      target: typeof body.target === "string" ? body.target : "*",
      on: body.on,
      id,
      at: typeof body.at === "number" ? body.at : Date.now(),
    });
    return Response.json({ ok: true, delivered });
  }

  private restoreHibernatedSockets(): void {
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const attachment = readAttachment(ws);
      if (!attachment?.authed || !attachment.identity || !attachment.room) continue;
      const room = this.ensureRoom(attachment.room);
      room.reattach(this.wrap(ws), attachment.identity, attachment.role ?? "user");
    }
  }

  private async authenticate(
    ws: WebSocket,
    attachment: SocketAttachment,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") {
      this.deny(ws, "unauthenticated");
      return;
    }
    let parsed: { type?: unknown; ticket?: unknown };
    try {
      parsed = JSON.parse(message) as { type?: unknown; ticket?: unknown };
    } catch {
      this.deny(ws, "unauthenticated");
      return;
    }
    if (parsed.type !== "auth" || typeof parsed.ticket !== "string") {
      this.deny(ws, "unauthenticated");
      return;
    }
    const secret = this.env.BACKUP_WS_SECRET ?? "";
    const claims = await verifyBackupTicketWeb(secret, parsed.ticket);
    if (!claims || claims.room !== attachment.room) {
      this.deny(ws, "unauthorized");
      return;
    }
    const role = claims.sub === "Zello" ? "zello" : "user";
    ws.serializeAttachment({
      room: attachment.room,
      identity: claims.sub,
      role,
      authed: true,
    } satisfies SocketAttachment);
    this.ensureRoom(attachment.room).add(this.wrap(ws), claims.sub, role);
  }

  private deny(ws: WebSocket, error: string): void {
    try {
      ws.send(JSON.stringify({ type: "deny", error }));
    } catch {
      /* ignore */
    }
    try {
      ws.close(4003, error);
    } catch {
      /* ignore */
    }
  }

  private ensureRoom(name: string): BackupRoomCore {
    if (!this.core || this.core.room !== name) this.core = new BackupRoomCore(name);
    return this.core;
  }

  private wrap(ws: WebSocket): RoomSink {
    const existing = this.sinks.get(ws);
    if (existing) return existing;
    const sink: RoomSink = {
      send: (data) => {
        ws.send(data);
      },
      close: (code, reason) => {
        ws.close(code, reason);
      },
    };
    this.sinks.set(ws, sink);
    return sink;
  }
}

function readAttachment(ws: WebSocket): SocketAttachment | null {
  const value = ws.deserializeAttachment();
  if (!value || typeof value !== "object") return null;
  return value as SocketAttachment;
}

export async function verifyBackupTicketWeb(
  secret: string,
  ticket: string,
  now = Date.now(),
): Promise<{ sub: string; room: string; exp: number; aud: "backup" } | null> {
  if (!secret) return null;
  const [body, signature] = ticket.split(".");
  if (!body || !signature) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  let sigBytes: Uint8Array;
  try {
    sigBytes = base64urlToBytes(signature);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify("HMAC", key, sigBytes.slice().buffer as ArrayBuffer, new TextEncoder().encode(body));
  if (!ok) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(base64urlToBytes(body))) as {
      sub?: unknown;
      room?: unknown;
      exp?: unknown;
      aud?: unknown;
    };
    if (claims.aud !== "backup" || typeof claims.sub !== "string" || typeof claims.room !== "string") {
      return null;
    }
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
    return { sub: claims.sub, room: claims.room, exp: claims.exp, aud: "backup" };
  } catch {
    return null;
  }
}

function base64urlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
