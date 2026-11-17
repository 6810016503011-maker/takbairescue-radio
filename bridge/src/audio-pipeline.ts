import { expectedPacketSamples, packedInt16, resampleInt16 } from "./pcm.js";
import type { CodecHeader } from "./packets.js";

export const LIVEKIT_OUTPUT_RATE = 48_000;
export const JITTER_BUFFER_MS = 160;
export const OUTPUT_FRAME_MS = 20;

export type PipelineClock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

const defaultClock: PipelineClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export type PipelineStats = {
  packets: number;
  concealed: number;
  underruns: number;
  outputFrames: number;
  queuedSamples: number;
};

const DEFAULT_HEADER: CodecHeader = { sampleRate: 16000, framesPerPacket: 1, frameSizeMs: 20 };

export class ZelloAudioPipeline {
  private header: CodecHeader = DEFAULT_HEADER;
  private lastPacketId: number | null = null;
  private queue: number[] = [];
  private pumping = false;
  private started = false;
  private ending: (() => void) | null = null;
  private timer: unknown = null;
  private generation = 0;
  private readonly stats: PipelineStats = {
    packets: 0,
    concealed: 0,
    underruns: 0,
    outputFrames: 0,
    queuedSamples: 0,
  };
  private readonly clock: PipelineClock;
  private readonly jitterMs: number;
  private readonly outputRate: number;
  private readonly frameMs: number;

  constructor(
    private readonly ports: {
      decode: (opus: Uint8Array, header: CodecHeader) => Int16Array;
      conceal: (header: CodecHeader) => Int16Array;
      send: (pcm: Int16Array) => Promise<void>;
    },
    options?: {
      clock?: PipelineClock;
      jitterMs?: number;
      outputRate?: number;
      frameMs?: number;
    },
  ) {
    this.clock = options?.clock ?? defaultClock;
    this.jitterMs = options?.jitterMs ?? JITTER_BUFFER_MS;
    this.outputRate = options?.outputRate ?? LIVEKIT_OUTPUT_RATE;
    this.frameMs = options?.frameMs ?? OUTPUT_FRAME_MS;
  }

  get snapshot(): PipelineStats {
    return { ...this.stats, queuedSamples: this.queue.length };
  }

  begin(header: CodecHeader | null): void {
    this.generation += 1;
    this.stopTimer();
    this.header = header ?? DEFAULT_HEADER;
    this.lastPacketId = null;
    this.queue = [];
    this.pumping = false;
    this.started = false;
    this.ending = null;
    this.stats.packets = 0;
    this.stats.concealed = 0;
    this.stats.underruns = 0;
    this.stats.outputFrames = 0;
  }

  push(opus: Uint8Array, packetId?: number): void {
    const lost = this.lostPackets(packetId);
    for (let index = 0; index < lost; index += 1) {
      this.enqueueRaw(this.ports.conceal(this.header));
      this.stats.concealed += 1;
    }
    this.enqueueRaw(this.ports.decode(opus, this.header));
    this.stats.packets += 1;
    if (typeof packetId === "number" && packetId > 0) this.lastPacketId = packetId;
    this.maybeStart();
  }

  async end(): Promise<void> {
    if (this.queue.length === 0 && !this.pumping) {
      this.stopTimer();
      this.started = false;
      return;
    }
    this.started = true;
    if (!this.pumping) this.schedule(0);
    await new Promise<void>((resolve) => {
      const previous = this.ending;
      this.ending = () => {
        previous?.();
        resolve();
      };
    });
  }

  reset(): void {
    this.generation += 1;
    this.stopTimer();
    this.queue = [];
    this.pumping = false;
    this.started = false;
    this.lastPacketId = null;
    const ended = this.ending;
    this.ending = null;
    ended?.();
  }

  private enqueueRaw(pcm: Int16Array): void {
    const resampled = resampleInt16(pcm, this.header.sampleRate, this.outputRate);
    for (let index = 0; index < resampled.length; index += 1) this.queue.push(resampled[index] ?? 0);
  }

  private maybeStart(): void {
    if (this.started) {
      if (!this.pumping) this.schedule(0);
      return;
    }
    const needed = Math.round((this.outputRate * this.jitterMs) / 1000);
    if (this.queue.length >= needed) {
      this.started = true;
      this.schedule(0);
    } else if (this.timer === null) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        if (this.started || this.queue.length === 0) return;
        this.started = true;
        this.schedule(0);
      }, this.jitterMs);
    }
  }

  private schedule(delayMs: number): void {
    this.stopTimer();
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      void this.pump();
    }, delayMs);
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    const generation = this.generation;
    this.pumping = true;
    const frameSamples = Math.round((this.outputRate * this.frameMs) / 1000);
    try {
      const frame = this.takeFrame(frameSamples);
      const start = this.clock.now();
      await this.ports.send(frame);
      if (generation !== this.generation) return;
      this.stats.outputFrames += 1;
      if (this.queue.length > 0 || this.ending === null) {
        const used = this.clock.now() - start;
        this.schedule(Math.max(0, this.frameMs - used));
      } else {
        this.finish();
      }
    } catch (error) {
      console.error(error);
      if (generation === this.generation) this.schedule(this.frameMs);
    } finally {
      if (generation === this.generation) this.pumping = false;
    }
  }

  private takeFrame(frameSamples: number): Int16Array {
    if (this.queue.length >= frameSamples) {
      return packedInt16(this.queue.splice(0, frameSamples));
    }
    if (this.ending && this.queue.length > 0) {
      const tail = packedInt16(this.queue.splice(0, this.queue.length));
      const padded = new Int16Array(frameSamples);
      padded.set(tail);
      return padded;
    }
    if (this.ending) return new Int16Array(frameSamples);
    this.stats.underruns += 1;
    this.enqueueRaw(this.ports.conceal(this.header));
    if (this.queue.length >= frameSamples) return packedInt16(this.queue.splice(0, frameSamples));
    const frame = new Int16Array(frameSamples);
    const have = this.queue.splice(0, this.queue.length);
    frame.set(have);
    return frame;
  }

  private lostPackets(packetId: number | undefined): number {
    if (typeof packetId !== "number" || packetId <= 0 || this.lastPacketId === null) return 0;
    if (packetId <= this.lastPacketId) return 0;
    const gap = packetId - this.lastPacketId - 1;
    if (gap <= 0) return 0;
    return Math.min(gap, 10);
  }

  private finish(): void {
    this.stopTimer();
    this.started = false;
    const ended = this.ending;
    this.ending = null;
    ended?.();
  }

  private stopTimer(): void {
    if (this.timer === null) return;
    this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}

export function defaultZelloHeader(): CodecHeader {
  return { ...DEFAULT_HEADER };
}

export function packetDurationMs(header: CodecHeader): number {
  return expectedPacketSamples(header) / header.sampleRate * 1000;
}
