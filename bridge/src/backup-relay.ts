import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import type { Server } from "node:http";

import { WebSocket, WebSocketServer } from "ws";

import { verifyBackupTicket } from "./backup-ticket.js";
import {
  BACKUP_FRAME_SAMPLES,
  BACKUP_SAMPLE_RATE,
  decodeBackupFrame,
  encodeBackupFrame,
  mulawToPcm16,
  pcm16ToMulaw,
} from "./mulaw.js";
import { resampleInt16 } from "./pcm.js";

export type BackupMemberRole = "user" | "admin" | "zello";

export type BackupRosterMember = {
  identity: string;
  role: BackupMemberRole;
  status: "online" | "talking";
};

export type BackupRelayHooks = {
  onTalkStart?: (identity: string) => void;
  onPcm?: (identity: string, pcm16k: Int16Array) => void;
  onTalkStop?: (identity: string) => void;
};

type Client = {
  ws: WebSocket;
  identity: string;
  room: string;
};

export class BackupRelay {
  private readonly rooms = new Map<string, BackupRoom>();
  private readonly wss = new WebSocketServer({ noServer: true });
  private seq = 0;

  private linkOnline = false;
  private linkIdentity = "Zello";

  constructor(
    private readonly secret: string,
    private readonly defaultRoom: string,
    private readonly hooks: BackupRelayHooks = {},
  ) {}

  /** When the Zello bot is online, show it on the roster even though it is not a WS client. */
  setLinkPresence(online: boolean, identity = "Zello"): void {
    this.linkOnline = online;
    this.linkIdentity = identity || "Zello";
    this.room(this.defaultRoom).setLink(online ? this.linkIdentity : null);
  }

  attach(server: Server): void {
    server.on("upgrade", (request: IncomingMessage, socket: Socket, head: Buffer) => {
      const url = new URL(request.url ?? "/", "http://bridge.local");
      const match = /^\/room\/([^/]+)$/.exec(url.pathname);
      if (!match) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const roomName = decodeURIComponent(match[1] ?? "");
      this.upgrade(request, socket, head, roomName);
    });
  }

  upgrade(request: IncomingMessage, socket: Socket, head: Buffer, roomName: string): void {
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.accept(ws, roomName);
    });
  }

  server(): WebSocketServer {
    return this.wss;
  }

    clientCount(roomName = this.defaultRoom): number {
    return this.room(roomName).size;
  }

  floorHolder(roomName = this.defaultRoom): string | null {
    return this.room(roomName).holder;
  }

  /** Announce a Zello speaker and later play PCM (any sample rate) into the backup room. */
  zelloStart(speaker: string, roomName = this.defaultRoom): void {
    this.room(roomName).zelloStart(speaker);
  }

  zelloPcm(speaker: string, pcm: Int16Array, sampleRate: number, roomName = this.defaultRoom): void {
    const eightK = sampleRate === BACKUP_SAMPLE_RATE ? pcm : resampleInt16(pcm, sampleRate, BACKUP_SAMPLE_RATE);
    const room = this.room(roomName);
    const combined = room.takeRemainder(eightK);
    for (let offset = 0; offset + BACKUP_FRAME_SAMPLES <= combined.length; offset += BACKUP_FRAME_SAMPLES) {
      const slice = combined.subarray(offset, offset + BACKUP_FRAME_SAMPLES);
      this.seq += 1;
      const frame = encodeBackupFrame(this.seq, Date.now() >>> 0, pcm16ToMulaw(slice));
      room.broadcastAudio(frame, null);
    }
    const leftover = combined.length % BACKUP_FRAME_SAMPLES;
    room.setRemainder(leftover ? combined.subarray(combined.length - leftover) : new Int16Array(0));
  }

  zelloStop(speaker: string, roomName = this.defaultRoom): void {
    this.room(roomName).zelloStop(speaker);
  }

  private accept(ws: WebSocket, roomName: string): void {
    const room = this.room(roomName);
    let authed: Client | null = null;
    const timer = setTimeout(() => {
      if (!authed) ws.close(4001, "auth_timeout");
    }, 8_000);
    ws.on("message", (raw, isBinary) => {
      if (!authed) {
        if (isBinary) return;
        const text = typeof raw === "string" ? raw : raw.toString();
        authed = this.authenticate(ws, room, roomName, text);
        if (authed) clearTimeout(timer);
        return;
      }
      if (isBinary) {
        const data = raw as Buffer;
        room.onAudio(authed, data, (pcm16k) => this.hooks.onPcm?.(authed!.identity, pcm16k));
        return;
      }
      room.onControl(authed, typeof raw === "string" ? raw : raw.toString(), this.hooks);
    });
    ws.on("close", () => {
      clearTimeout(timer);
      if (authed) room.remove(authed, this.hooks);
    });
  }

  private authenticate(ws: WebSocket, room: BackupRoom, roomName: string, raw: string): Client | null {
    let message: { type?: string; ticket?: string };
    try {
      message = JSON.parse(raw) as { type?: string; ticket?: string };
    } catch {
      sendJson(ws, { type: "deny" });
      ws.close();
      return null;
    }
    if (message.type !== "auth" || typeof message.ticket !== "string") {
      sendJson(ws, { type: "deny" });
      ws.close();
      return null;
    }
    const claims = verifyBackupTicket(this.secret, message.ticket);
    if (!claims || claims.room !== roomName) {
      sendJson(ws, { type: "deny" });
      ws.close();
      return null;
    }
    const client: Client = { ws, identity: claims.sub, room: roomName };
    room.add(client);
    sendJson(ws, { type: "ok" });
    room.broadcastRoster();
    return client;
  }

  private room(name: string): BackupRoom {
    const key = name || this.defaultRoom;
    let room = this.rooms.get(key);
    if (!room) {
      room = new BackupRoom(key);
      this.rooms.set(key, room);
    }
    return room;
  }
}

export class BackupRoom {
  holder: string | null = null;
  private readonly clients = new Set<Client>();
  private zelloRemainder = new Int16Array(0);
  private linkIdentity: string | null = null;
  private zelloTalkers = new Set<string>();

  constructor(readonly name: string) {}

  setLink(identity: string | null): void {
    this.linkIdentity = identity;
    this.broadcastRoster();
  }

  get size(): number {
    return this.clients.size;
  }

  add(client: Client): void {
    this.clients.add(client);
  }

  remove(client: Client, hooks: BackupRelayHooks): void {
    this.clients.delete(client);
    if (this.holder === client.identity) this.release(client.identity, hooks);
    else this.broadcastRoster();
  }

  onControl(client: Client, raw: string, hooks: BackupRelayHooks): void {
    let message: { type?: string; t?: string; down?: boolean; lat?: number; lng?: number; ch?: string; channel?: string; id?: string; transmissionId?: string; text?: string; priority?: boolean; at?: string };
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }
    if (message.type === "ping") {
      sendJson(client.ws, { type: "pong" });
      return;
    }
    if (message.type === "loc" || message.t === "loc") {
      const lat = Number(message.lat);
      const lng = Number(message.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      this.broadcastJson(
        {
          type: "loc",
          t: "loc",
          i: client.identity,
          identity: client.identity,
          lat,
          lng,
          down: message.down !== false,
          ch: message.ch ?? message.channel ?? "backup",
          id: message.id ?? message.transmissionId,
        },
        null,
      );
      return;
    }
    if (message.type === "announce" || message.t === "announce") {
      const text = typeof message.text === "string" ? message.text.trim().slice(0, 500) : "";
      if (!text) return;
      this.broadcastJson(
        {
          type: "announce",
          t: "announce",
          id: typeof message.id === "string" ? message.id : `ann-${Date.now()}`,
          from: client.identity,
          text,
          priority: message.priority === true,
          at: typeof message.at === "string" ? message.at : new Date().toISOString(),
          lat: message.lat,
          lng: message.lng,
        },
        null,
      );
      return;
    }
    if (message.type === "profile_updated" || message.t === "profile_updated") {
      const rec = message as Record<string, unknown>;
      const clip = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
      const photoVersion = Number(rec.photoVersion);
      this.broadcastJson(
        {
          type: "profile_updated",
          t: "profile_updated",
          identity: client.identity,
          callsign: clip(rec.callsign, 80) || client.identity,
          displayName: clip(rec.displayName, 80) || clip(rec.callsign, 80) || client.identity,
          unit: clip(rec.unit, 80),
          photoVersion: Number.isFinite(photoVersion) ? photoVersion : 0,
          updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
        },
        null,
      );
      return;
    }
    if (message.type !== "ptt") return;
    if (message.down) {
      this.requestFloor(client, hooks);
      const lat = Number(message.lat);
      const lng = Number(message.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        this.broadcastJson(
          {
            type: "loc",
            t: "loc",
            i: client.identity,
            identity: client.identity,
            lat,
            lng,
            down: true,
            ch: "backup",
          },
          null,
        );
      }
    } else if (this.holder === client.identity) this.release(client.identity, hooks);
  }

  onAudio(client: Client, data: Buffer, onPcm?: (pcm16k: Int16Array) => void): void {
    if (this.holder !== client.identity) return;
    const mulaw = decodeBackupFrame(data);
    if (!mulaw) return;
    this.broadcastAudio(Buffer.from(data.subarray(0, 168)), client);
    if (onPcm) {
      const pcm8k = mulawToPcm16(mulaw);
      onPcm(resampleInt16(pcm8k, BACKUP_SAMPLE_RATE, 16_000));
    }
  }

  requestFloor(client: Client, hooks: BackupRelayHooks): void {
    if (this.holder && this.holder !== client.identity) {
      sendJson(client.ws, { type: "busy", holder: this.holder });
      return;
    }
    this.holder = client.identity;
    sendJson(client.ws, { type: "grant" });
    hooks.onTalkStart?.(client.identity);
    this.broadcastRoster();
  }

  zelloStart(speaker: string): void {
    if (this.holder && this.holder !== speaker) {
      // Field radio: the live Zello talker takes the floor so the team still hears the channel.
      this.endHolder();
    }
    this.holder = speaker;
    this.zelloTalkers.add(speaker);
    this.broadcastJson({ type: "busy", holder: speaker }, null);
    this.broadcastRoster();
  }

  takeRemainder(next: Int16Array): Int16Array {
    if (this.zelloRemainder.length === 0) return next;
    const combined = new Int16Array(this.zelloRemainder.length + next.length);
    combined.set(this.zelloRemainder);
    combined.set(next, this.zelloRemainder.length);
    this.zelloRemainder = new Int16Array(0);
    return combined;
  }

  setRemainder(samples: Int16Array): void {
    this.zelloRemainder = samples.length ? Int16Array.from(samples) : new Int16Array(0);
  }

  zelloStop(speaker: string): void {
    this.zelloRemainder = new Int16Array(0);
    this.zelloTalkers.delete(speaker);
    if (this.holder !== speaker) {
      this.broadcastRoster();
      return;
    }
    this.holder = null;
    this.broadcastJson({ type: "end", identity: speaker }, null);
    this.broadcastRoster();
  }

  broadcastAudio(frame: Buffer, except: Client | null): void {
    for (const client of this.clients) {
      if (except && client === except) continue;
      if (client.ws.readyState === WebSocket.OPEN) client.ws.send(frame);
    }
  }

  private release(identity: string, hooks: BackupRelayHooks): void {
    this.holder = null;
    hooks.onTalkStop?.(identity);
    this.broadcastJson({ type: "end", identity }, null);
    this.broadcastRoster();
  }

  private endHolder(): void {
    const identity = this.holder;
    if (!identity) return;
    this.holder = null;
    this.broadcastJson({ type: "end", identity }, null);
    this.broadcastRoster();
  }

  roster(): BackupRosterMember[] {
    const seen = new Set<string>();
    const members: BackupRosterMember[] = [];
    const add = (identity: string, role: BackupMemberRole) => {
      if (!identity || seen.has(identity)) return;
      seen.add(identity);
      members.push({
        identity,
        role,
        status: this.holder === identity ? "talking" : "online",
      });
    };
    if (this.linkIdentity) add(this.linkIdentity, "zello");
    for (const talker of this.zelloTalkers) add(talker, "zello");
    for (const client of this.clients) add(client.identity, "user");
    members.sort((left, right) => left.identity.localeCompare(right.identity, "th"));
    return members;
  }

  broadcastRoster(): void {
    this.broadcastJson({ type: "roster", members: this.roster() }, null);
  }

  private broadcastJson(message: unknown, except: Client | null): void {
    for (const client of this.clients) {
      if (except && client === except) continue;
      sendJson(client.ws, message);
    }
  }
}

function sendJson(ws: WebSocket, message: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}
