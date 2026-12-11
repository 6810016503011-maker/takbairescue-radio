import type { Floor } from "./floor.js";
import { idleFloor, stepFloor } from "./floor.js";
import { takePcmFrames } from "./packets.js";
import type { CodecHeader } from "./packets.js";

/**
 * LiveKit -> Zello is driven by the talker's PTT: track unmute starts the Zello
 * stream, and mute / unpublish / disconnect / EOT ends it after a short hang.
 * Audio level never ends a transmission early; silence is only a long
 * stuck-PTT safety net. Opus frames are paced to Zello in real time.
 */
/** Short hang after the talker releases PTT so the last words in flight still reach Zello. */
export const LIVEKIT_RELEASE_HANG_MS = 400;
/** Stuck-PTT safety: release if a talker stays unmuted with no voice at all for this long. */
export const LIVEKIT_SILENCE_SAFETY_MS = 60_000;
export const ZELLO_HANG_MS = 4000;
export const MAX_TALK_MS = 90_000;
/** RMS treated as "someone is there" (~-47 dBFS). Only used for the safety timer and re-taking the floor. */
export const VOICE_RMS = 150;
/** Outbound pacing: max queued frames (2 s) before dropping the oldest, so CPU stalls do not lose speech. */
const OUTBOUND_CAP = 100;
/** Above this queue depth, quiet frames are skipped so latency recovers during pauses. */
const OUTBOUND_TRIM = 5;
/** Consecutive empty ticks before sending encoded silence so Zello's stream stays real time. */
const FILLER_AFTER_EMPTY_TICKS = 3;

export type PatchClock = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  now?: () => number;
};

const defaultClock: PatchClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  now: () => performance.now(),
};

type TxStats = {
  speaker: string;
  startedAt: number;
  framesIn: number;
  voiceFrames: number;
  sent: number;
  filler: number;
  dropped: number;
  rmsMax: number;
  rmsSum: number;
  secIn: number;
  secSent: number;
  secFiller: number;
  secRmsMax: number;
  secIndex: number;
};

export function pcmRms(pcm: ArrayLike<number>): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = pcm[index] ?? 0;
    sum += sample * sample;
  }
  return Math.sqrt(sum / pcm.length);
}

export class CrossPatch {
  private floor: Floor = idleFloor();
  private pending: number[] = [];
  private outbound: Int16Array[] = [];
  private starting = false;
  private zelloStreamOpen = false;
  private pacer: unknown = null;
  private pacerNext = 0;
  private emptyTicks = 0;
  private tx: TxStats | null = null;
  private txStopReason = "release";
  private releasing: string | null = null;
  private releaseHang: unknown = null;
  private silenceSafety: unknown = null;
  private zelloChain: Promise<void> = Promise.resolve();
  private zelloHang: unknown = null;
  private maxTalk: unknown = null;
  private incomingStreamId: number | null = null;
  private incomingHeader: CodecHeader | null = null;
  private stopReason = "zello-stop";
  private readonly priorities = new Map<string, boolean>();
  private readonly livekitArmed = new Set<string>();
  private readonly clock: PatchClock;
  private readonly releaseHangMs: number;
  private readonly silenceSafetyMs: number;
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
      releaseHangMs?: number;
      silenceSafetyMs?: number;
      zelloHangMs?: number;
      maxTalkMs?: number;
      clock?: PatchClock;
    },
  ) {
    this.clock = options?.clock ?? defaultClock;
    this.releaseHangMs = options?.releaseHangMs ?? LIVEKIT_RELEASE_HANG_MS;
    this.silenceSafetyMs = options?.silenceSafetyMs ?? LIVEKIT_SILENCE_SAFETY_MS;
    this.zelloHangMs = options?.zelloHangMs ?? ZELLO_HANG_MS;
    this.maxTalkMs = options?.maxTalkMs ?? MAX_TALK_MS;
  }

  get state(): Floor {
    return this.floor;
  }

  /** Talker pressed PTT (remote mic unmuted or first published unmuted). */
  livekitStart(speaker: string, priority: boolean): void {
    this.priorities.set(speaker, priority);
    this.livekitArmed.add(speaker);
    if (this.releasing === speaker) {
      // PTT pressed again inside the release hang: keep the same Zello stream.
      this.clearReleaseHang();
      console.info(`LiveKit ${speaker} pressed PTT again during release hang, keeping Zello stream`);
    }
    this.apply({ type: "livekit-start", speaker, priority });
    if (this.floor.holder === "livekit" && this.floor.speaker === speaker) {
      this.bumpSilenceSafety(speaker);
      this.ensureMaxTalk();
    }
  }

  livekitFrame(speaker: string, pcm: Int16Array): void {
    const holding = this.floor.holder === "livekit" && this.floor.speaker === speaker;
    if (!holding) {
      // Still holding PTT after someone else let go: take the floor once we hear them.
      if (!this.livekitArmed.has(speaker)) return;
      if (pcmRms(pcm) < VOICE_RMS) return;
      this.apply({
        type: "livekit-start",
        speaker,
        priority: this.priorities.get(speaker) === true,
      });
      if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) return;
      this.bumpSilenceSafety(speaker);
      this.ensureMaxTalk();
    } else if (!this.livekitArmed.has(speaker) && this.releasing !== speaker) {
      return;
    }
    let heard = false;
    for (const frame of takePcmFrames(this.pending, pcm, this.ports.frameSamples)) {
      const rms = pcmRms(frame);
      if (rms >= VOICE_RMS) heard = true;
      this.noteFrameIn(rms);
      this.enqueue(frame);
    }
    if (heard && this.releasing !== speaker) this.bumpSilenceSafety(speaker);
  }

  /** Talker released PTT (mute, unpublish, unsubscribe, disconnect, EOT). */
  livekitStop(speaker: string, reason = "mute"): void {
    this.livekitArmed.delete(speaker);
    if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) return;
    if (this.releasing === speaker) return;
    this.clearSilenceSafety();
    this.releasing = speaker;
    console.info(`LiveKit ${speaker} released PTT reason=${reason}, Zello stop_stream in ${this.releaseHangMs} ms`);
    this.releaseHang = this.clock.setTimeout(() => {
      this.releaseHang = null;
      if (this.releasing !== speaker) return;
      this.releasing = null;
      this.txStopReason = reason;
      this.apply({ type: "livekit-stop", speaker });
    }, this.releaseHangMs);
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

  releaseAll(reason = "reset"): void {
    this.livekitArmed.clear();
    this.txStopReason = reason;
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
      if (previous.holder === "livekit") {
        // Priority break-in over another LiveKit talker: close their Zello stream first.
        this.txStopReason = "priority-break-in";
        this.finishOutbound();
      }
      this.pending = [];
      this.outbound = [];
      this.clearReleaseHang();
      if (previous.holder === "zello") {
        this.incomingHeader = null;
        this.ports.abortZelloPlay?.("web-break-in");
        void this.ports.livekitStop().catch((error: unknown) => console.error(error));
      }
      this.clearZelloHang();
      this.starting = true;
      this.ensureMaxTalk();
      this.beginTx(this.floor.holder === "livekit" ? this.floor.speaker : "-");
      const requestedAt = this.now();
      this.zelloChain = this.zelloChain
        .then(() => this.ports.zelloStart())
        .then(() => {
          if (!this.starting) return;
          this.starting = false;
          this.zelloStreamOpen = true;
          console.info(
            `Zello start_stream ok after ${Math.round(this.now() - requestedAt)} ms, queued=${this.outbound.length} frames, pacing every ${this.ports.header.frameSizeMs} ms`,
          );
          this.startPacer();
        })
        .catch((error: unknown) => {
          this.starting = false;
          this.outbound = [];
          console.error("Zello start_stream failed", error);
        });
      return;
    }
    if (next.effect === "take-zello") {
      this.clearSilenceSafety();
      this.ensureMaxTalk();
      this.ports.beginZelloPlay?.(this.incomingHeader, {
        speaker: this.floor.holder === "zello" ? this.floor.speaker : undefined,
        streamId: this.incomingStreamId ?? undefined,
      });
      void this.ports.livekitStart().catch((error: unknown) => console.error(error));
      return;
    }
    this.incomingStreamId = null;
    this.clearAllTimers();
    if (previous.holder === "livekit") this.finishOutbound();
    this.pending = [];
    this.starting = false;
    this.outbound = [];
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

  private now(): number {
    return this.clock.now ? this.clock.now() : performance.now();
  }

  private enqueue(frame: Int16Array): void {
    this.outbound.push(frame);
    if (this.outbound.length > OUTBOUND_CAP) {
      this.outbound.shift();
      if (this.tx) this.tx.dropped += 1;
    }
  }

  /** Flush what is queued, stop pacing, log the summary and send Zello stop_stream. */
  private finishOutbound(): void {
    const reason = this.txStopReason;
    this.txStopReason = "release";
    this.stopPacer();
    const wasOpen = this.zelloStreamOpen;
    const wasStarting = this.starting;
    if (wasOpen) {
      for (const frame of this.outbound) this.sendFrame(frame);
    }
    this.outbound = [];
    this.pending = [];
    this.starting = false;
    this.zelloStreamOpen = false;
    this.clearReleaseHang();
    this.clearSilenceSafety();
    this.endTx(reason);
    if (!wasOpen && !wasStarting) return;
    this.zelloChain = this.zelloChain
      .then(() => this.ports.zelloStop())
      .catch((error: unknown) => console.error("Zello stop_stream failed", error));
  }

  private startPacer(): void {
    this.stopPacer();
    this.emptyTicks = 0;
    this.pacerNext = this.now();
    this.tick();
  }

  private stopPacer(): void {
    if (this.pacer !== null) this.clock.clearTimeout(this.pacer);
    this.pacer = null;
  }

  private tick(): void {
    this.pacer = null;
    if (!this.zelloStreamOpen) return;
    const frameMs = this.ports.header.frameSizeMs;
    const now = this.now();
    const late = now - this.pacerNext;
    if (late > 10 * frameMs) {
      // Event loop stalled: send the audio that is due (no filler) and resync, instead of dropping it.
      const due = Math.min(this.outbound.length, Math.floor(late / frameMs) + 1);
      console.warn(`Zello pacer late by ${Math.round(late)} ms, catching up ${due} frames`);
      for (let index = 0; index < due; index += 1) this.sendNext();
      this.pacerNext = now + frameMs;
    } else {
      while (now >= this.pacerNext) {
        this.sendNext();
        this.pacerNext += frameMs;
      }
    }
    this.pacer = this.clock.setTimeout(() => this.tick(), Math.max(1, this.pacerNext - this.now()));
  }

  private sendNext(): void {
    while (this.outbound.length > OUTBOUND_TRIM && pcmRms(this.outbound[0] ?? []) < VOICE_RMS) {
      this.outbound.shift();
      if (this.tx) this.tx.dropped += 1;
    }
    const frame = this.outbound.shift();
    if (frame) {
      this.emptyTicks = 0;
      this.sendFrame(frame);
      return;
    }
    this.emptyTicks += 1;
    if (this.emptyTicks < FILLER_AFTER_EMPTY_TICKS) return;
    if (this.tx) {
      this.tx.filler += 1;
      this.tx.secFiller += 1;
    }
    this.sendFrame(new Int16Array(this.ports.frameSamples), true);
  }

  private sendFrame(frame: Int16Array, filler = false): void {
    this.ports.zelloSend(this.ports.encode(frame));
    const tx = this.tx;
    if (!tx) return;
    if (!filler) {
      tx.sent += 1;
      tx.secSent += 1;
    }
    const second = Math.floor((this.now() - tx.startedAt) / 1000);
    if (second > tx.secIndex) {
      console.info(
        `Zello tx ${tx.speaker} t=${tx.secIndex + 1}s in=${tx.secIn} sent=${tx.secSent} filler=${tx.secFiller} rms_max=${Math.round(tx.secRmsMax)} queue=${this.outbound.length}`,
      );
      tx.secIndex = second;
      tx.secIn = 0;
      tx.secSent = 0;
      tx.secFiller = 0;
      tx.secRmsMax = 0;
    }
  }

  private noteFrameIn(rms: number): void {
    const tx = this.tx;
    if (!tx) return;
    tx.framesIn += 1;
    tx.secIn += 1;
    tx.rmsSum += rms;
    if (rms >= VOICE_RMS) tx.voiceFrames += 1;
    if (rms > tx.rmsMax) tx.rmsMax = rms;
    if (rms > tx.secRmsMax) tx.secRmsMax = rms;
  }

  private beginTx(speaker: string): void {
    this.tx = {
      speaker,
      startedAt: this.now(),
      framesIn: 0,
      voiceFrames: 0,
      sent: 0,
      filler: 0,
      dropped: 0,
      rmsMax: 0,
      rmsSum: 0,
      secIn: 0,
      secSent: 0,
      secFiller: 0,
      secRmsMax: 0,
      secIndex: 0,
    };
  }

  private endTx(reason: string): void {
    const tx = this.tx;
    this.tx = null;
    if (!tx) return;
    const frameMs = this.ports.header.frameSizeMs;
    console.info(
      `Zello stop_stream speaker=${tx.speaker} reason=${reason} duration_ms=${Math.round(this.now() - tx.startedAt)} frames_in=${tx.framesIn} sent=${tx.sent} audio_ms=${tx.sent * frameMs} filler=${tx.filler} dropped=${tx.dropped} voice_frames=${tx.voiceFrames} rms_avg=${tx.framesIn ? Math.round(tx.rmsSum / tx.framesIn) : 0} rms_max=${Math.round(tx.rmsMax)}`,
    );
  }

  private bumpSilenceSafety(speaker: string): void {
    this.clearSilenceSafety();
    this.silenceSafety = this.clock.setTimeout(() => {
      this.silenceSafety = null;
      if (this.floor.holder !== "livekit" || this.floor.speaker !== speaker) return;
      console.warn(`LiveKit ${speaker} unmuted with no voice for ${this.silenceSafetyMs} ms, releasing (stuck PTT)`);
      this.livekitArmed.delete(speaker);
      this.clearReleaseHang();
      this.txStopReason = "silence-safety";
      this.apply({ type: "livekit-stop", speaker });
    }, this.silenceSafetyMs);
  }

  private clearSilenceSafety(): void {
    if (this.silenceSafety !== null) this.clock.clearTimeout(this.silenceSafety);
    this.silenceSafety = null;
  }

  private clearReleaseHang(): void {
    if (this.releaseHang !== null) this.clock.clearTimeout(this.releaseHang);
    this.releaseHang = null;
    this.releasing = null;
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
      this.releaseAll("max-talk");
    }, this.maxTalkMs);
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
    this.clearSilenceSafety();
    this.clearZelloHang();
    this.clearMaxTalk();
  }
}
