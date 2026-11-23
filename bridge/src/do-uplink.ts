import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import type { Server } from "node:http";

import { WebSocket, type RawData } from "ws";

import { signBackupTicket } from "./backup-ticket.js";
import type { BackupRelay, BackupRelayHooks } from "./backup-relay.js";
import {
  BACKUP_FRAME_SAMPLES,
  BACKUP_SAMPLE_RATE,
  decodeBackupFrame,
  encodeBackupFrame,
  mulawToPcm16,
  pcm16ToMulaw,
} from "./mulaw.js";
import { resampleInt16 } from "./pcm.js";

export type DoUplinkOptions = {
  url: string;
  secret: string;
  room: string;
  identity?: string;
  hooks?: BackupRelayHooks;
};

/** Long-lived Zello identity on the Cloudflare Durable Object room. */
export class DoUplink {
  private socket: WebSocket | null = null;
  private closed = false;
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private remainder = new Int16Array(0);
  private talking = false;
  private currentHolder: string | null = null;
  connected = false;

  constructor(private readonly options: DoUplinkOptions) {}

  start(): void {
    this.closed = false;
    this.open();
  }

  stop(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.socket?.close();
    this.socket = null;
    this.connected = false;
  }

  zelloStart(_speaker: string): void {
    this.talking = true;
    this.sendJson({ type: "ptt", down: true });
  }

  zelloPcm(_speaker: string, pcm: Int16Array, sampleRate: number): void {
    if (!this.connected || !this.talking) return;
    const eightK = sampleRate === BACKUP_SAMPLE_RATE ? pcm : resampleInt16(pcm, sampleRate, BACKUP_SAMPLE_RATE);
    const combined = new Int16Array(this.remainder.length + eightK.length);
    combined.set(this.remainder);
    combined.set(eightK, this.remainder.length);
    for (let offset = 0; offset + BACKUP_FRAME_SAMPLES <= combined.length; offset += BACKUP_FRAME_SAMPLES) {
      const slice = combined.subarray(offset, offset + BACKUP_FRAME_SAMPLES);
      this.seq += 1;
      const frame = encodeBackupFrame(this.seq, Date.now() >>> 0, pcm16ToMulaw(slice));
      if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(frame);
    }
    const leftover = combined.length % BACKUP_FRAME_SAMPLES;
    this.remainder = leftover ? Int16Array.from(combined.subarray(combined.length - leftover)) : new Int16Array(0);
  }

  zelloStop(_speaker: string): void {
    this.talking = false;
    this.remainder = new Int16Array(0);
    this.sendJson({ type: "ptt", down: false });
  }

  private open(): void {
    if (this.closed) return;
    const base = this.options.url.replace(/\/$/, "");
    const target = `${base}/room/${this.options.room}`;
    const socket = new WebSocket(target);
    this.socket = socket;
    socket.on("open", () => {
      const ticket = signBackupTicket(this.options.secret, {
        sub: this.options.identity ?? "Zello",
        room: this.options.room,
        exp: Math.floor(Date.now() / 1000) + 5 * 60,
        aud: "backup",
      });
      socket.send(JSON.stringify({ type: "auth", ticket }));
    });
    socket.on("message", (data, isBinary) => this.onMessage(data, isBinary));
    socket.on("close", () => this.onDrop());
    socket.on("error", () => {
      /* close follows */
    });
  }

  private onMessage(data: RawData, isBinary: boolean): void {
    const self = this.options.identity ?? "Zello";
    if (isBinary) {
      if (this.talking) return;
      const mulaw = decodeBackupFrame(toBuffer(data));
      if (!mulaw) return;
      const holder = this.currentHolder ?? "backup";
      this.options.hooks?.onPcm?.(holder, resampleInt16(mulawToPcm16(mulaw), BACKUP_SAMPLE_RATE, 16_000));
      return;
    }
    let message: { type?: string; holder?: string; identity?: string };
    try {
      message = JSON.parse(data.toString()) as { type?: string; holder?: string; identity?: string };
    } catch {
      return;
    }
    if (message.type === "ok") {
      this.attempt = 0;
      this.connected = true;
      console.info(`Durable Object Zello uplink connected for ${this.options.room}`);
      return;
    }
    if (message.type === "deny") {
      console.warn("Durable Object uplink denied");
      this.socket?.close();
      return;
    }
    if (message.type === "grant") return;
    if (message.type === "busy") {
      const holder = message.holder ?? "";
      if (holder && holder !== self) {
        this.currentHolder = holder;
        this.options.hooks?.onTalkStart?.(holder);
      }
      return;
    }
    if (message.type === "end") {
      const identity = message.identity ?? this.currentHolder ?? "";
      if (identity && identity !== self) this.options.hooks?.onTalkStop?.(identity);
      if (this.currentHolder === identity) this.currentHolder = null;
    }
  }

  private onDrop(): void {
    if (this.socket) this.socket = null;
    const was = this.connected;
    this.connected = false;
    this.talking = false;
    if (this.closed) return;
    if (was) console.warn("Durable Object Zello uplink dropped; retrying");
    const delay = Math.min(30_000, 500 * 2 ** Math.min(this.attempt, 8));
    this.attempt += 1;
    this.retry = setTimeout(() => this.open(), delay);
  }

  private sendJson(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(String(data));
}

/**
 * Incoming phone/web sockets on Render are proxied to the Durable Object when
 * it is reachable, and fall back to the local in-process relay otherwise.
 */
export function attachRoomGateway(
  server: Server,
  input: {
    local: BackupRelay;
    doUrl: string;
    secret: string;
    defaultRoom: string;
  },
): void {
  server.on("upgrade", (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://bridge.local");
    const match = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (!match) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const roomName = decodeURIComponent(match[1] ?? "");
    if (!input.doUrl) {
      input.local.upgrade(request, socket, head, roomName);
      return;
    }
    void proxyToDo(input.doUrl, roomName, request, socket, head, input.local);
  });
}

export function proxyToDo(
  doUrl: string,
  roomName: string,
  request: IncomingMessage,
  socket: Socket,
  head: Buffer,
  local: BackupRelay,
): Promise<void> {
  const target = `${doUrl.replace(/\/$/, "")}/room/${roomName}`;
  let settled = false;
  const timeout = setTimeout(() => {
    if (settled) return;
    settled = true;
    upstream.close();
    local.upgrade(request, socket, head, roomName);
  }, 2500);
  const upstream = new WebSocket(target);
  upstream.once("open", () => {
    if (settled) {
      upstream.close();
      return;
    }
    settled = true;
    clearTimeout(timeout);
    const wss = local.server();
    wss.handleUpgrade(request, socket, head, (client) => {
      pipeSockets(client, upstream);
    });
  });
  upstream.once("error", () => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    local.upgrade(request, socket, head, roomName);
  });
  return Promise.resolve();
}

function pipeSockets(client: WebSocket, upstream: WebSocket): void {
  const forward = (from: WebSocket, to: WebSocket) => {
    from.on("message", (data, isBinary) => {
      if (to.readyState === WebSocket.OPEN) to.send(data, { binary: isBinary });
    });
    from.on("close", (code, reason) => {
      if (to.readyState === WebSocket.OPEN) to.close(code, reason.toString());
    });
    from.on("error", () => {
      if (to.readyState === WebSocket.OPEN) to.close();
    });
  };
  forward(client, upstream);
  forward(upstream, client);
}
