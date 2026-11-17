import type { Floor } from "./floor.js";
import { idleFloor, stepFloor } from "./floor.js";
import { pcmIsSilent, takePcmFrames } from "./packets.js";
import type { CodecHeader } from "./packets.js";

export const LIVEKIT_HANG_MS = 800;
export const ZELLO_HANG_MS = 4000;
export const MAX_TALK_MS = 90_000;

export type PatchClock = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

const defaultClock: PatchClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export class CrossPatch {
  private floor: Floor = idleFloor();
  private pending: number[] = [];
  private outbound: Uint8Array[] = [];
  private starting = false;
  private livekitHang: unknown = null;
  private zelloHang: unknown = null;
  private maxTalk: unknown = null;
  private incomingStreamId: number | null = null;
  private incomingHeader: CodecHeader | null = null;
  private stopReason = "zello-stop";
  private readonly priorities = new Map<string, boolean>();
  private readonly livekitArmed = new Set<string>();
  private readonly clock: PatchClock;
  private readonly livekitHangMs: number;
  private readonly zelloHangMs: number;
  private readonly maxTalkMs: number;

  constructor(
    private readonly ports: {
      frameSamples: number;
      header: CodecHeader;
      username: string;
      zelloStart: () => Promise<void>;
      zelloSend: (opus: Uint8Array) => void;
      zelloStop: () => Promise<void>;
      livekitStart: () => Promise<void>;
      livekitSend: (pcm: Int16Array) => Promise<void>;
      livekitStop: () => Promise<void>;
      encode: (pcm: Int16Array) => Uint8Array;
      decode: (opus: Uint8Array) => Int16Array;
      onFloor: (floor: Floor) => void;
      beginZelloPlay?: (header: CodecHeader | null, meta?: { speaker?: string; streamId?: number }) => void;
      playZelloOpus?: (opus: Uint8Array, packetId: number, header: CodecHeader | null) => void;
      endZelloPlay?: (reason?: string) => Promise<void>;
      abortZelloPlay?: (reason?: string) => void;
    },
    options?: {
      livekitHangMs?: number;
      zelloHangMs?: number;
      maxTalkMs?: number;
      clock?: PatchClock;
    },
  ) {
    this.clock = options?.clock ?? defaultClock;
    this.livekitHangMs = options?.livekitHangMs ?? LIVEKIT_HANG_MS;
    this.zelloHangMs = options?.zelloHangMs ?? ZELLO_HANG_MS;
    this.maxTalkMs = options?.maxTalkMs ?? MAX_TALK_MS;
  }

  get state(): Floor {
    return this.floor;
  }

  livekitStart(speaker: string, priority: boolean): void {
    this.priorities.set(speaker, priority);
    this.livekitArmed.add(speaker);
    this.apply({ type: "livekit-start", speaker, priority });
    if (this.floor.holder === "livekit" && this.floor.speaker === speaker) {
      this.bumpLivekitHang(speaker);
      this.ensureMaxTalk();
    }
  }

  livekitFrame(speaker: string, pcm: Int16Array): void {
    if (!this.livekitArmed.has(speaker)) return;
    const silent = pcmIsSilent(pcm);
    if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) {
      if (silent) return;
      this.apply({
        type: "livekit-start",
        speaker,
        priority: this.priorities.get(speaker) === true,
      });
    }
    if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) return;
    let heard = false;
    for (const frame of takePcmFrames(this.pending, pcm, this.ports.frameSamples)) {
      if (!pcmIsSilent(frame)) heard = true;
      this.sendToZello(this.ports.encode(frame));
    }
    if (heard) this.bumpLivekitHang(speaker);
  }

  livekitStop(speaker: string): void {
    this.livekitArmed.delete(speaker);
    this.apply({ type: "livekit-stop", speaker });
  }

  zelloStart(speaker: string, streamId: number, header?: CodecHeader | null): void {
    if (speaker.toLowerCase() === this.ports.username.toLowerCase()) return;
    if (header) this.incomingHeader = header;
    this.incomingStreamId = streamId;
    this.apply({ type: "zello-start", speaker });
    if (this.floor.holder === "zello") {
      this.incomingStreamId = streamId;
      if (header) this.incomingHeader = header;
      this.bumpZelloHang();
      this.ensureMaxTalk();
    }
  }

  zelloAudio(streamId: number, opus: Uint8Array, packetId = 0): void {
    if (this.floor.holder !== "zello") return;
    if (this.incomingStreamId !== null && streamId !== this.incomingStreamId) {
      this.incomingStreamId = streamId;
    }
    if (streamId !== this.incomingStreamId) return;
    this.bumpZelloHang();
    if (this.ports.playZelloOpus) {
      this.ports.playZelloOpus(opus, packetId, this.incomingHeader);
      return;
    }
    const pcm = this.ports.decode(opus);
    void this.ports.livekitSend(pcm).catch((error: unknown) => console.error(error));
  }

  zelloStop(streamId: number): void {
    if (this.floor.holder !== "zello") return;
    if (this.incomingStreamId !== null && streamId !== this.incomingStreamId) return;
    this.stopReason = "zello-stop";
    this.apply({ type: "zello-stop", speaker: this.floor.speaker });
  }

  releaseAll(): void {
    this.livekitArmed.clear();
    this.apply({ type: "reset" });
  }

  private apply(event: Parameters<typeof stepFloor>[1]): void {
    const next = stepFloor(this.floor, event);
    const previous = this.floor;
    this.floor = next.floor;
    this.ports.onFloor(this.floor);
    if (next.effect !== "ignore") {
      const speaker =
        this.floor.holder !== "idle" ? this.floor.speaker : previous.holder !== "idle" ? previous.speaker : "-";
      console.info(
        `Floor ${previous.holder}->${this.floor.holder} effect=${next.effect} reason=${event.type} speaker=${speaker} stream=${this.incomingStreamId ?? "-"}`,
      );
    }
    if (next.effect === "ignore") return;
    if (next.effect === "take-livekit") {
      this.pending = [];
      this.outbound = [];
      if (previous.holder === "zello") {
        this.incomingHeader = null;
        this.ports.abortZelloPlay?.("web-break-in");
        void this.ports.livekitStop().catch((error: unknown) => console.error(error));
      }
      this.clearZelloHang();
      this.starting = true;
      this.ensureMaxTalk();
      void this.ports
        .zelloStart()
        .then(() => {
          this.starting = false;
          const queued = this.outbound;
          this.outbound = [];
          for (const frame of queued) this.ports.zelloSend(frame);
        })
        .catch((error: unknown) => {
          this.starting = false;
          this.outbound = [];
          console.error(error);
        });
      return;
    }
    if (next.effect === "take-zello") {
      this.clearLivekitHang();
      this.ensureMaxTalk();
      this.ports.beginZelloPlay?.(this.incomingHeader, {
        speaker: this.floor.holder === "zello" ? this.floor.speaker : undefined,
        streamId: this.incomingStreamId ?? undefined,
      });
      void this.ports.livekitStart().catch((error: unknown) => console.error(error));
      return;
    }
    this.pending = [];
    this.incomingStreamId = null;
    this.starting = false;
    this.outbound = [];
    this.clearAllTimers();
    if (previous.holder === "livekit") {
      console.info(`Zello stop_stream after ${previous.speaker} released the floor`);
      void this.ports.zelloStop().catch((error: unknown) => console.error(error));
    }
    if (previous.holder === "zello") {
      console.info(`LiveKit release after Zello speaker ${previous.speaker} stopped reason=${this.stopReason}`);
      this.incomingHeader = null;
      if (this.ports.endZelloPlay) {
        void this.ports
          .endZelloPlay(this.stopReason)
          .catch((error: unknown) => console.error(error))
          .then(() => this.ports.livekitStop())
          .catch((error: unknown) => console.error(error));
      } else {
        void this.ports.livekitStop().catch((error: unknown) => console.error(error));
      }
    }
  }

  private sendToZello(opus: Uint8Array): void {
    if (this.starting) {
      this.outbound.push(opus);
      if (this.outbound.length > 50) this.outbound.shift();
      return;
    }
    this.ports.zelloSend(opus);
  }

  private bumpLivekitHang(speaker: string): void {
    this.clearLivekitHang();
    this.livekitHang = this.clock.setTimeout(() => {
      this.livekitHang = null;
      console.info(`LiveKit hang timeout for ${speaker}, sending Zello stop_stream`);
      this.livekitStop(speaker);
    }, this.livekitHangMs);
  }

  private bumpZelloHang(): void {
    this.clearZelloHang();
    this.zelloHang = this.clock.setTimeout(() => {
      this.zelloHang = null;
      if (this.floor.holder !== "zello") return;
      console.info(`Zello packet timeout for ${this.floor.speaker}, unpublishing LiveKit`);
      this.stopReason = "packet-timeout";
      this.apply({ type: "zello-stop", speaker: this.floor.speaker });
    }, this.zelloHangMs);
  }

  private ensureMaxTalk(): void {
    if (this.maxTalk !== null) return;
    this.maxTalk = this.clock.setTimeout(() => {
      this.maxTalk = null;
      console.warn("Max talk duration reached, releasing the floor");
      this.stopReason = "max-talk";
      this.releaseAll();
    }, this.maxTalkMs);
  }

  private clearLivekitHang(): void {
    if (this.livekitHang !== null) this.clock.clearTimeout(this.livekitHang);
    this.livekitHang = null;
  }

  private clearZelloHang(): void {
    if (this.zelloHang !== null) this.clock.clearTimeout(this.zelloHang);
    this.zelloHang = null;
  }

  private clearMaxTalk(): void {
    if (this.maxTalk !== null) this.clock.clearTimeout(this.maxTalk);
    this.maxTalk = null;
  }

  private clearAllTimers(): void {
    this.clearLivekitHang();
    this.clearZelloHang();
    this.clearMaxTalk();
  }
}
