import { StreamProbe } from "./diagnostics.js";
import { expectedPacketSamples, outputPacketSamples, packedInt16, resampleInt16 } from "./pcm.js";
import type { CodecHeader } from "./packets.js";

export const LIVEKIT_OUTPUT_RATE = 48_000;
export const JITTER_BUFFER_MS = 400;
export const JITTER_MAX_MS = 800;
export const OUTPUT_FRAME_MS = 10;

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
  resyncs: number;
  outputFrames: number;
  lost: number;
  queuedSamples: number;
};

const DEFAULT_HEADER: CodecHeader = { sampleRate: 16000, framesPerPacket: 1, frameSizeMs: 20 };

export class ZelloAudioPipeline {
  private header: CodecHeader = DEFAULT_HEADER;
  private lastPacketId: number | null = null;
  private chunks: Int16Array[] = [];
  private chunkOffset = 0;
  private queuedSamples = 0;
  private flushing = false;
  private started = false;
  private ending: (() => void) | null = null;
  private timer: unknown = null;
  private generation = 0;
  private endReason = "stream_stop";
  private reported = false;
  private targetJitterMs = JITTER_BUFFER_MS;
  private readonly stats: PipelineStats = {
    packets: 0,
    concealed: 0,
    underruns: 0,
    resyncs: 0,
    outputFrames: 0,
    lost: 0,
    queuedSamples: 0,
  };
  private readonly clock: PipelineClock;
  private readonly jitterMs: number;
  private readonly maxJitterMs: number;
  private readonly outputRate: number;
  private readonly frameMs: number;
  private readonly probe: StreamProbe;
  private readonly log: ((line: string) => void) | undefined;
  private framePool: Int16Array | null = null;
  private primed = false;
  private lastArrivalTime = 0;
  private readonly onPrimed: (() => Promise<void>) | undefined;

  constructor(
    private readonly ports: {
      decode: (opus: Uint8Array, header: CodecHeader) => Int16Array;
      conceal: (header: CodecHeader) => Int16Array;
      send: (pcm: Int16Array) => Promise<void>;
    },
    options?: {
      clock?: PipelineClock;
      jitterMs?: number;
      maxJitterMs?: number;
      outputRate?: number;
      frameMs?: number;
      probe?: StreamProbe;
      log?: (line: string) => void;
      onPrimed?: () => Promise<void>;
    },
  ) {
    this.clock = options?.clock ?? defaultClock;
    this.jitterMs = options?.jitterMs ?? JITTER_BUFFER_MS;
    this.maxJitterMs = options?.maxJitterMs ?? Math.max(this.jitterMs, JITTER_MAX_MS);
    this.outputRate = options?.outputRate ?? LIVEKIT_OUTPUT_RATE;
    this.frameMs = options?.frameMs ?? OUTPUT_FRAME_MS;
    this.probe = options?.probe ?? new StreamProbe();
    this.log = options?.log;
    this.onPrimed = options?.onPrimed;
    this.targetJitterMs = this.jitterMs;
  }

  get snapshot(): PipelineStats {
    return { ...this.stats, queuedSamples: this.queuedSamples };
  }

  begin(header: CodecHeader | null, meta?: { speaker?: string; streamId?: number }): void {
    this.finish("superseded");
    this.generation += 1;
    this.stopTimer();
    this.header = header ?? DEFAULT_HEADER;
    this.lastPacketId = null;
    this.chunks = [];
    this.chunkOffset = 0;
    this.queuedSamples = 0;
    this.flushing = false;
    this.started = false;
    this.primed = false;
    this.lastArrivalTime = 0;
    this.endReason = "stream_stop";
    this.reported = false;
    this.targetJitterMs = this.jitterMs;
    this.stats.packets = 0;
    this.stats.concealed = 0;
    this.stats.underruns = 0;
    this.stats.resyncs = 0;
    this.stats.outputFrames = 0;
    this.stats.lost = 0;
    this.probe.start(meta?.speaker ?? "", meta?.streamId ?? 0);
  }

  push(opus: Uint8Array, packetId?: number): void {
    this.lastArrivalTime = this.clock.now();
    this.probe.noteArrival(this.lastArrivalTime);
    const lost = this.lostPackets(packetId);
    for (let index = 0; index < lost; index += 1) {
      this.enqueueRaw(this.ports.conceal(this.header));
      this.stats.concealed += 1;
      this.stats.lost += 1;
    }
    const decodeStarted = performance.now();
    this.enqueueRaw(this.ports.decode(opus, this.header));
    this.probe.noteDecode(performance.now() - decodeStarted);
    this.stats.packets += 1;
    if (typeof packetId === "number" && packetId >= 0) this.lastPacketId = packetId;
    this.maybeStart();
    if (this.started) void this.flush();
  }

  async end(reason = "stream_stop"): Promise<void> {
    this.endReason = reason;
    this.started = true;
    if (this.queuedSamples === 0 && !this.flushing) {
      this.finish(reason);
      return;
    }
    void this.flush();
    await new Promise<void>((resolve) => {
      const previous = this.ending;
      this.ending = () => {
        previous?.();
        resolve();
      };
    });
  }

  reset(reason = "abort"): void {
    this.generation += 1;
    this.stopTimer();
    this.chunks = [];
    this.chunkOffset = 0;
    this.queuedSamples = 0;
    this.flushing = false;
    this.started = false;
    this.primed = false;
    this.lastPacketId = null;
    this.finish(reason);
  }

  private enqueueRaw(pcm: Int16Array): void {
    const samples = this.toOutputRate(pcm);
    if (samples.length === 0) return;
    this.chunks.push(samples);
    this.queuedSamples += samples.length;
    this.resyncIfOverflow();
  }

  private toOutputRate(pcm: Int16Array): Int16Array {
    const outputExpected = outputPacketSamples(this.header, this.outputRate);
    if (pcm.length === outputExpected) return packedInt16(pcm);
    const inputExpected = expectedPacketSamples(this.header);
    if (pcm.length === inputExpected && this.header.sampleRate !== this.outputRate) {
      return resampleInt16(pcm, this.header.sampleRate, this.outputRate);
    }
    if (this.header.sampleRate !== this.outputRate && pcm.length > 0) {
      return resampleInt16(pcm, this.header.sampleRate, this.outputRate);
    }
    return packedInt16(pcm);
  }

  private resyncIfOverflow(): void {
    if (!this.started) return;
    const maxSamples = Math.round((this.outputRate * this.maxJitterMs) / 1000);
    const frameSamples = this.frameSamples();
    while (this.queuedSamples > maxSamples && this.queuedSamples >= frameSamples) {
      this.dropSamples(frameSamples);
      this.stats.resyncs += 1;
    }
  }

  private maybeStart(): void {
    if (this.started) return;
    const needed = Math.round((this.outputRate * this.targetJitterMs) / 1000);
    if (this.queuedSamples >= needed) {
      this.started = true;
      this.stopTimer();
      return;
    }
    if (this.timer === null) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        if (this.started || this.queuedSamples === 0) return;
        this.started = true;
        void this.flush();
      }, this.targetJitterMs);
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing) return;
    const generation = this.generation;
    this.flushing = true;
    try {
      if (!this.primed) {
        this.primed = true;
        if (this.onPrimed) await this.onPrimed();
        if (generation !== this.generation) return;
        this.armUnderrunWatch(generation);
      }
      while (generation === this.generation) {
        const frameSamples = this.frameSamples();
        if (this.queuedSamples >= frameSamples) {
          const frame = this.takeFrame(frameSamples);
          const sendStarted = performance.now();
          await this.ports.send(frame);
          if (generation !== this.generation) return;
          this.probe.noteCapture(performance.now() - sendStarted);
          this.stats.outputFrames += 1;
          continue;
        }
        if (this.ending) {
          if (this.queuedSamples > 0) {
            const frame = this.takeFrame(frameSamples);
            const sendStarted = performance.now();
            await this.ports.send(frame);
            if (generation !== this.generation) return;
            this.probe.noteCapture(performance.now() - sendStarted);
            this.stats.outputFrames += 1;
          }
          this.finish(this.endReason);
          return;
        }
        break;
      }
    } catch (error) {
      console.error(error);
    } finally {
      if (generation === this.generation) this.flushing = false;
    }
    if (generation === this.generation && this.started && (this.queuedSamples >= this.frameSamples() || this.ending)) {
      void this.flush();
    }
  }

  private armUnderrunWatch(generation: number): void {
    const tick = (): void => {
      if (generation !== this.generation || this.ending || !this.started) return;
      const sincePacket = this.clock.now() - this.lastArrivalTime;
      if (this.queuedSamples < this.frameSamples() && sincePacket >= this.frameMs * 2) {
        this.stats.underruns += 1;
        this.enqueueRaw(this.ports.conceal(this.header));
        void this.flush();
      }
      this.timer = this.clock.setTimeout(tick, this.frameMs);
    };
    this.stopTimer();
    this.timer = this.clock.setTimeout(tick, this.frameMs);
  }

  private takeFrame(frameSamples: number): Int16Array {
    const frame = this.acquireFrame(frameSamples);
    frame.fill(0);
    let filled = 0;
    while (filled < frameSamples && this.chunks.length > 0) {
      const chunk = this.chunks[0]!;
      const available = chunk.length - this.chunkOffset;
      const copy = Math.min(available, frameSamples - filled);
      frame.set(chunk.subarray(this.chunkOffset, this.chunkOffset + copy), filled);
      this.chunkOffset += copy;
      this.queuedSamples -= copy;
      filled += copy;
      if (this.chunkOffset >= chunk.length) {
        this.chunks.shift();
        this.chunkOffset = 0;
      }
    }
    return frame;
  }

  private dropSamples(count: number): void {
    let left = count;
    while (left > 0 && this.chunks.length > 0) {
      const chunk = this.chunks[0]!;
      const available = chunk.length - this.chunkOffset;
      const drop = Math.min(available, left);
      this.chunkOffset += drop;
      this.queuedSamples -= drop;
      left -= drop;
      if (this.chunkOffset >= chunk.length) {
        this.chunks.shift();
        this.chunkOffset = 0;
      }
    }
  }

  private acquireFrame(frameSamples: number): Int16Array {
    if (this.framePool && this.framePool.length === frameSamples) {
      const frame = this.framePool;
      this.framePool = null;
      return frame;
    }
    return new Int16Array(frameSamples);
  }

  private lostPackets(packetId: number | undefined): number {
    if (typeof packetId !== "number" || packetId < 0 || this.lastPacketId === null) return 0;
    const last = this.lastPacketId;
    let gap = packetId - last - 1;
    if (gap < 0 && last > 0xffff0000 && packetId < 0x10000) {
      gap = packetId + 0x100000000 - last - 1;
    }
    if (gap <= 0) return 0;
    return Math.min(gap, 10);
  }

  private finish(reason: string): void {
    this.stopTimer();
    this.started = false;
    const ended = this.ending;
    this.ending = null;
    if (!this.reported && (this.stats.packets > 0 || this.stats.outputFrames > 0)) {
      this.reported = true;
      const line = this.probe.summarize(this.snapshot, reason);
      if (this.log) this.log(line);
      else console.info(line);
    } else {
      this.probe.stop();
    }
    ended?.();
  }

  private frameSamples(): number {
    return Math.round((this.outputRate * this.frameMs) / 1000);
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
  return (expectedPacketSamples(header) / header.sampleRate) * 1000;
}
