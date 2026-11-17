import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

export class StreamProbe {
  private histogram: IntervalHistogram | null = null;
  private cpuStart: NodeJS.CpuUsage | null = null;
  private startedAt = 0;
  private decodeMs = 0;
  private readonly captureMs: number[] = [];
  private readonly arrivals: number[] = [];
  private lastArrival = 0;
  speaker = "";
  streamId = 0;

  start(speaker: string, streamId: number): void {
    this.stop();
    this.speaker = speaker;
    this.streamId = streamId;
    this.decodeMs = 0;
    this.captureMs.length = 0;
    this.arrivals.length = 0;
    this.lastArrival = 0;
    this.startedAt = Date.now();
    this.cpuStart = process.cpuUsage();
    this.histogram = monitorEventLoopDelay({ resolution: 20 });
    this.histogram.enable();
  }

  noteArrival(nowMs: number): void {
    if (this.lastArrival > 0) this.arrivals.push(nowMs - this.lastArrival);
    this.lastArrival = nowMs;
  }

  noteDecode(ms: number): void {
    this.decodeMs += ms;
  }

  noteCapture(ms: number): void {
    this.captureMs.push(ms);
  }

  summarize(stats: {
    packets: number;
    concealed: number;
    underruns: number;
    resyncs: number;
    outputFrames: number;
    lost: number;
  }, reason: string): string {
    const lag = this.eventLoopMs();
    const cpu = this.cpuMs();
    const duration = Math.max(0, Date.now() - this.startedAt);
    const jitterMax = this.arrivals.length ? Math.max(...this.arrivals) : 0;
    const jitterP95 = percentile(this.arrivals, 95);
    const captureMax = this.captureMs.length ? Math.max(...this.captureMs) : 0;
    const captureP95 = percentile(this.captureMs, 95);
    this.stop();
    return (
      `Zello stream ${reason} speaker=${this.speaker || "-"} id=${this.streamId || "-"} ` +
      `duration_ms=${duration} packets=${stats.packets} lost=${stats.lost} concealed=${stats.concealed} ` +
      `underruns=${stats.underruns} resyncs=${stats.resyncs} captured=${stats.outputFrames} ` +
      `jitter_ms max=${jitterMax.toFixed(0)} p95=${jitterP95.toFixed(0)} ` +
      `capture_lat_ms max=${captureMax.toFixed(1)} p95=${captureP95.toFixed(1)} ` +
      `event_loop_lag_ms max=${lag.max.toFixed(1)} p95=${lag.p95.toFixed(1)} ` +
      `cpu_ms=${cpu.toFixed(0)} decode_ms=${this.decodeMs.toFixed(0)}`
    );
  }

  stop(): void {
    if (this.histogram) {
      this.histogram.disable();
      this.histogram = null;
    }
    this.cpuStart = null;
  }

  private eventLoopMs(): { max: number; p95: number } {
    const histogram = this.histogram;
    if (!histogram) return { max: 0, p95: 0 };
    return { max: nanosecondsToMs(histogram.max), p95: nanosecondsToMs(histogram.percentile(95)) };
  }

  private cpuMs(): number {
    if (!this.cpuStart) return 0;
    const used = process.cpuUsage(this.cpuStart);
    return (used.user + used.system) / 1000;
  }
}

function nanosecondsToMs(value: number | bigint): number {
  return Number(value) / 1e6;
}
