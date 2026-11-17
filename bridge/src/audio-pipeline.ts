import { StreamProbe } from "./diagnostics.js";
import { expectedPacketSamples, packedInt16, resampleInt16 } from "./pcm.js";
import type { CodecHeader } from "./packets.js";

export const LIVEKIT_OUTPUT_RATE = 48_000;
export const JITTER_BUFFER_MS = 350;
export const JITTER_MIN_MS = 200;
export const JITTER_MAX_MS = 800;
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
  resyncs: number;
  outputFrames: number;
  lost: number;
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
  private nextDue = 0;
  private targetJitterMs = JITTER_BUFFER_MS;
  private endReason = "stream_stop";
  private reported = false;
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
    },
  ) {
    this.clock = options?.clock ?? defaultClock;
    this.jitterMs = options?.jitterMs ?? JITTER_BUFFER_MS;
    this.maxJitterMs = options?.maxJitterMs ?? Math.max(this.jitterMs, JITTER_MAX_MS);
    this.outputRate = options?.outputRate ?? LIVEKIT_OUTPUT_RATE;
    this.frameMs = options?.frameMs ?? OUTPUT_FRAME_MS;
    this.probe = options?.probe ?? new StreamProbe();
    this.log = options?.log;
    this.targetJitterMs = this.jitterMs;
  }

  get snapshot(): PipelineStats {
    return { ...this.stats, queuedSamples: this.queue.length };
  }

  begin(header: CodecHeader | null, meta?: { speaker?: string; streamId?: number }): void {
    this.finish("superseded");
    this.generation += 1;
    this.stopTimer();
    this.header = header ?? DEFAULT_HEADER;
    this.lastPacketId = null;
    this.queue = [];
    this.pumping = false;
    this.started = false;
    this.nextDue = 0;
    this.targetJitterMs = this.jitterMs;
    this.endReason = "stream_stop";
    this.reported = false;
    this.stats.packets = 0;
    this.stats.concealed = 0;
    this.stats.underruns = 0;
    this.stats.resyncs = 0;
    this.stats.outputFrames = 0;
    this.stats.lost = 0;
    this.probe.start(meta?.speaker ?? "", meta?.streamId ?? 0);
  }

  push(opus: Uint8Array, packetId?: number): void {
    this.probe.noteArrival(this.clock.now());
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
    if (typeof packetId === "number" && packetId > 0) this.lastPacketId = packetId;
    this.maybeStart();
  }

  async end(reason = "stream_stop"): Promise<void> {
    this.endReason = reason;
    if (this.queue.length === 0 && !this.pumping) {
      this.finish(reason);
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

  reset(reason = "abort"): void {
    this.generation += 1;
    this.stopTimer();
    this.queue = [];
    this.pumping = false;
    this.started = false;
    this.nextDue = 0;
    this.lastPacketId = null;
    this.finish(reason);
  }

  private enqueueRaw(pcm: Int16Array): void {
    const resampled = resampleInt16(pcm, this.header.sampleRate, this.outputRate);
    for (let index = 0; index < resampled.length; index += 1) this.queue.push(resampled[index] ?? 0);
    this.resyncIfOverflow();
  }

  private resyncIfOverflow(): void {
    if (!this.started) return;
    const maxSamples = Math.round((this.outputRate * this.maxJitterMs) / 1000);
    const frameSamples = this.frameSamples();
    if (this.queue.length <= maxSamples) return;
    while (this.queue.length > maxSamples && this.queue.length >= frameSamples) {
      this.queue.splice(0, frameSamples);
      this.stats.resyncs += 1;
    }
  }

  private maybeStart(): void {
    if (this.started) {
      if (!this.pumping) this.schedule(0);
      return;
    }
    const needed = Math.round((this.outputRate * this.targetJitterMs) / 1000);
    if (this.queue.length >= needed) {
      this.started = true;
      this.nextDue = this.clock.now();
      this.schedule(0);
    } else if (this.timer === null) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        if (this.started || this.queue.length === 0) return;
        this.started = true;
        this.nextDue = this.clock.now();
        this.schedule(0);
      }, this.targetJitterMs);
    }
  }

  private schedule(delayMs: number): void {
    this.stopTimer();
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      void this.pump();
    }, Math.max(0, delayMs));
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    const generation = this.generation;
    this.pumping = true;
    try {
      const frame = this.takeFrame(this.frameSamples());
      const sendStarted = performance.now();
      await this.ports.send(frame);
      if (generation !== this.generation) return;
      this.probe.noteCapture(performance.now() - sendStarted);
      this.stats.outputFrames += 1;
      if (this.queue.length > 0 || this.ending === null) {
        this.schedule(this.nextDelayMs());
      } else {
        this.finish(this.endReason);
      }
    } catch (error) {
      console.error(error);
      if (generation === this.generation) this.schedule(this.frameMs);
    } finally {
      if (generation === this.generation) this.pumping = false;
    }
  }

  private nextDelayMs(): number {
    // After the official stream end, flush remaining frames into AudioSource
    // immediately and let its queue pace playout instead of adding more JS delay.
    if (this.ending) return 0;
    const now = this.clock.now();
    if (this.nextDue === 0) this.nextDue = now;
    this.nextDue += this.frameMs;
    const delay = this.nextDue - now;
    if (delay < -this.frameMs * 2) {
      this.nextDue = now;
      return 0;
    }
    return Math.max(0, delay);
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
    this.targetJitterMs = Math.min(this.maxJitterMs, this.targetJitterMs + 40);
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
