/** In-memory PTT room used by the Durable Object and by unit tests.
 *  Audio frames are never written to storage. Floor state is rebuilt from
 *  live sockets after hibernation (idle rooms have no holder).
 */

export type RoomSink = {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
};

export type RoomMember = {
  identity: string;
  role: "user" | "admin" | "zello" | "bridge" | string;
  status: "online" | "talking" | string;
};

export type RoomClientMeta = {
  identity: string;
  role: string;
};

type ControlMessage = {
  type?: string;
  t?: string;
  down?: unknown;
  lat?: unknown;
  lng?: unknown;
  text?: unknown;
  id?: unknown;
  priority?: unknown;
  at?: unknown;
  callsign?: unknown;
  displayName?: unknown;
  unit?: unknown;
  photoVersion?: unknown;
  updatedAt?: unknown;
};

const FRAME_BYTES = 168;

export function isZelloIdentity(identity: string, role: string): boolean {
  return identity === "Zello" || role === "zello" || role === "bridge";
}

export class BackupRoomCore {
  private holder: string | null = null;
  private readonly clients = new Map<RoomSink, RoomClientMeta>();

  constructor(readonly room: string) {}

  get size(): number {
    return this.clients.size;
  }

  get floor(): string | null {
    return this.holder;
  }

  add(sink: RoomSink, identity: string, role: string): void {
    this.evictIdentity(identity, sink);
    this.clients.set(sink, { identity, role });
    this.sendJson(sink, { type: "ok", identity, room: this.room });
    this.broadcastRoster();
  }

  /** Rebind a hibernated socket without re-sending ok. */
  reattach(sink: RoomSink, identity: string, role: string): void {
    this.evictIdentity(identity, sink);
    this.clients.set(sink, { identity, role });
  }

  private evictIdentity(identity: string, keep: RoomSink): void {
    for (const [existing, meta] of this.clients) {
      if (meta.identity === identity && existing !== keep) {
        this.clients.delete(existing);
        try {
          existing.close(4001, "replaced");
        } catch {
          /* ignore */
        }
      }
    }
  }

  remove(sink: RoomSink): void {
    const meta = this.clients.get(sink);
    if (!meta) return;
    this.clients.delete(sink);
    if (this.holder === meta.identity) this.release(meta.identity);
    else this.broadcastRoster();
  }

  onControl(sink: RoomSink, raw: unknown): void {
    const meta = this.clients.get(sink);
    if (!meta) return;
    const message = raw as ControlMessage;
    const type = typeof message.type === "string" ? message.type : typeof message.t === "string" ? message.t : "";
    if (type === "ping") {
      this.sendJson(sink, { type: "pong" });
      return;
    }
    if (type === "loc") {
      this.broadcastLoc(meta.identity, message, false);
      return;
    }
    if (type === "announce") {
      const text = typeof message.text === "string" ? message.text.trim().slice(0, 500) : "";
      if (!text) return;
      this.broadcastJson(
        {
          type: "announce",
          t: "announce",
          id: typeof message.id === "string" ? message.id : `ann-${Date.now()}`,
          from: meta.identity,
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
    if (type === "profile_updated") {
      const clip = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
      const photoVersion = Number(message.photoVersion);
      this.broadcastJson(
        {
          type: "profile_updated",
          t: "profile_updated",
          identity: meta.identity,
          callsign: clip(message.callsign, 80) || meta.identity,
          displayName: clip(message.displayName, 80) || clip(message.callsign, 80) || meta.identity,
          unit: clip(message.unit, 80),
          photoVersion: Number.isFinite(photoVersion) ? photoVersion : 0,
          updatedAt: typeof message.updatedAt === "string" ? message.updatedAt : new Date().toISOString(),
        },
        null,
      );
      return;
    }
    if (type !== "ptt") return;
    if (message.down) {
      this.requestFloor(sink, meta);
      this.broadcastLoc(meta.identity, message, true);
      return;
    }
    if (this.holder === meta.identity) this.release(meta.identity);
  }

  onAudio(sink: RoomSink, data: ArrayBuffer | Uint8Array): void {
    const meta = this.clients.get(sink);
    if (!meta || this.holder !== meta.identity) return;
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.byteLength < FRAME_BYTES) return;
    const frame = bytes.subarray(0, FRAME_BYTES);
    this.broadcastAudio(frame, sink);
  }

  private requestFloor(sink: RoomSink, meta: RoomClientMeta): void {
    if (this.holder && this.holder !== meta.identity) {
      if (isZelloIdentity(meta.identity, meta.role)) {
        this.endHolder();
      } else {
        this.sendJson(sink, { type: "busy", holder: this.holder });
        return;
      }
    }
    this.holder = meta.identity;
    this.sendJson(sink, { type: "grant" });
    if (isZelloIdentity(meta.identity, meta.role)) {
      this.broadcastJson({ type: "busy", holder: meta.identity }, sink);
    }
    this.broadcastRoster();
  }

  private release(identity: string): void {
    this.holder = null;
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

  private broadcastLoc(identity: string, message: ControlMessage, down: boolean): void {
    const lat = Number(message.lat);
    const lng = Number(message.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    this.broadcastJson(
      {
        type: "loc",
        t: "loc",
        i: identity,
        identity,
        lat,
        lng,
        down: down || message.down === true,
        ch: "backup",
      },
      null,
    );
  }

  roster(): RoomMember[] {
    const seen = new Set<string>();
    const members: RoomMember[] = [];
    for (const meta of this.clients.values()) {
      if (!meta.identity || seen.has(meta.identity)) continue;
      seen.add(meta.identity);
      members.push({
        identity: meta.identity,
        role: isZelloIdentity(meta.identity, meta.role) ? "zello" : meta.role || "user",
        status: this.holder === meta.identity ? "talking" : "online",
      });
    }
    members.sort((left, right) => left.identity.localeCompare(right.identity, "th"));
    return members;
  }

  broadcastRoster(): void {
    this.broadcastJson({ type: "roster", members: this.roster() }, null);
  }

  /** Server-originated radio power command. target "*" (or empty) reaches every socket. */
  broadcastPower(input: { target: string; on: boolean; id: string; at: number }): number {
    const target = input.target.trim();
    const message = {
      type: "power",
      t: "power",
      on: input.on,
      id: input.id,
      at: input.at,
    };
    let delivered = 0;
    for (const [sink, meta] of this.clients) {
      if (target && target !== "*" && meta.identity !== target) continue;
      this.sendJson(sink, message);
      delivered += 1;
    }
    return delivered;
  }

  private broadcastJson(message: Record<string, unknown>, except: RoomSink | null): void {
    const raw = JSON.stringify(message);
    for (const sink of this.clients.keys()) {
      if (except && sink === except) continue;
      this.sendRaw(sink, raw);
    }
  }

  private broadcastAudio(frame: Uint8Array, except: RoomSink | null): void {
    for (const sink of this.clients.keys()) {
      if (except && sink === except) continue;
      this.sendRaw(sink, frame);
    }
  }

  private sendJson(sink: RoomSink, message: Record<string, unknown>): void {
    this.sendRaw(sink, JSON.stringify(message));
  }

  private sendRaw(sink: RoomSink, data: string | Uint8Array): void {
    try {
      sink.send(data);
    } catch {
      /* drop a stale socket; close/error paths remove it */
    }
  }
}
