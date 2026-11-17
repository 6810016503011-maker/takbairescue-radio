import type { Floor } from "./floor.js";
import { idleFloor, stepFloor } from "./floor.js";
import { takePcmFrames } from "./packets.js";
import type { CodecHeader } from "./packets.js";

const HANG_MS = 700;

export class CrossPatch {
  private floor: Floor = idleFloor();
  private pending: number[] = [];
  private outbound: Uint8Array[] = [];
  private starting = false;
  private hang: ReturnType<typeof setTimeout> | null = null;
  private incomingStreamId: number | null = null;
  private readonly priorities = new Map<string, boolean>();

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
    },
  ) {}

  get state(): Floor {
    return this.floor;
  }

  livekitStart(speaker: string, priority: boolean): void {
    this.priorities.set(speaker, priority);
    this.apply({ type: "livekit-start", speaker, priority });
  }

  livekitFrame(speaker: string, pcm: Int16Array): void {
    if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) {
      this.apply({
        type: "livekit-start",
        speaker,
        priority: this.priorities.get(speaker) === true,
      });
    }
    if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) return;
    this.bumpHang(speaker);
    for (const frame of takePcmFrames(this.pending, pcm, this.ports.frameSamples)) {
      this.sendToZello(this.ports.encode(frame));
    }
  }

  livekitStop(speaker: string): void {
    this.apply({ type: "livekit-stop", speaker });
  }

  zelloStart(speaker: string, streamId: number): void {
    if (speaker.toLowerCase() === this.ports.username.toLowerCase()) return;
    const before = this.floor.holder;
    this.apply({ type: "zello-start", speaker });
    if (this.floor.holder === "zello" && before !== "zello") this.incomingStreamId = streamId;
  }

  zelloAudio(streamId: number, opus: Uint8Array): void {
    if (this.floor.holder !== "zello" || streamId !== this.incomingStreamId) return;
    const pcm = this.ports.decode(opus);
    void this.ports.livekitSend(pcm).catch((error: unknown) => console.error(error));
  }

  zelloStop(streamId: number): void {
    if (this.floor.holder !== "zello" || streamId !== this.incomingStreamId) return;
    this.apply({ type: "zello-stop", speaker: this.floor.speaker });
  }

  private apply(event: Parameters<typeof stepFloor>[1]): void {
    const next = stepFloor(this.floor, event);
    const previous = this.floor;
    this.floor = next.floor;
    this.ports.onFloor(this.floor);
    if (next.effect === "ignore") return;
    if (next.effect === "take-livekit") {
      this.pending = [];
      this.outbound = [];
      if (previous.holder === "zello") void this.ports.livekitStop();
      this.starting = true;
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
      void this.ports.livekitStart().catch((error: unknown) => console.error(error));
      return;
    }
    this.clearHang();
    this.pending = [];
    this.incomingStreamId = null;
    if (previous.holder === "livekit") void this.ports.zelloStop();
    if (previous.holder === "zello") void this.ports.livekitStop();
  }

  private sendToZello(opus: Uint8Array): void {
    if (this.starting) {
      this.outbound.push(opus);
      if (this.outbound.length > 50) this.outbound.shift();
      return;
    }
    this.ports.zelloSend(opus);
  }

  private bumpHang(speaker: string): void {
    this.clearHang();
    this.hang = setTimeout(() => this.livekitStop(speaker), HANG_MS);
  }

  private clearHang(): void {
    if (this.hang) clearTimeout(this.hang);
    this.hang = null;
  }
}
