/**
 * Real audio level metering for the RX/TX meters.
 *
 * Levels come from Web Audio AnalyserNodes attached to the actual
 * MediaStreamTracks the radio is already playing (remote LiveKit tracks) or
 * sending (the local LiveKit microphone track). Nothing here plays or sends
 * audio: analysers are dead-end nodes and never connect to the destination.
 */

export const METER_SEGMENTS = 10;

/** RMS (0..1) to a 0..1 display value on a -60..0 dBFS scale. */
export function rmsToDisplay(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0.0025) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db + 60) / 60));
}

/** Peak-hold style smoothing: rise instantly, fall back towards 0 on silence. */
export function smoothLevel(previous: number, next: number, decay = 0.82): number {
  if (next >= previous) return next;
  const fallen = previous * decay;
  return fallen < 0.01 ? Math.max(0, next) : Math.max(next, fallen);
}

export type MeterColor = "green" | "yellow" | "orange" | "red";

/** Colour of a segment by its position (0-based) in the bar. */
export function segmentColor(index: number, total = METER_SEGMENTS): MeterColor {
  const position = (index + 1) / total;
  if (position <= 0.5) return "green";
  if (position <= 0.7) return "yellow";
  if (position <= 0.9) return "orange";
  return "red";
}

export function litSegments(level: number, total = METER_SEGMENTS): number {
  if (!Number.isFinite(level) || level <= 0) return 0;
  return Math.min(total, Math.max(0, Math.round(level * total)));
}

type Tap = {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  buffer: Float32Array<ArrayBuffer>;
};

export class TrackLevelReader {
  private context: AudioContext | null = null;
  private readonly taps = new Map<MediaStreamTrack, Tap>();

  /** Highest RMS (0..1) across the given live audio tracks. */
  read(tracks: MediaStreamTrack[]): number {
    const wanted = new Set(
      tracks.filter((track) => track.kind === "audio" && track.readyState === "live"),
    );
    for (const [track, tap] of this.taps) {
      if (!wanted.has(track)) this.drop(track, tap);
    }
    if (wanted.size === 0) return 0;
    const context = this.ensureContext();
    if (!context) return 0;
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    let peak = 0;
    for (const track of wanted) {
      let tap = this.taps.get(track);
      if (!tap) {
        try {
          const source = context.createMediaStreamSource(new MediaStream([track]));
          const analyser = context.createAnalyser();
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = 0;
          source.connect(analyser);
          tap = { source, analyser, buffer: new Float32Array(analyser.fftSize) };
          this.taps.set(track, tap);
        } catch {
          continue;
        }
      }
      tap.analyser.getFloatTimeDomainData(tap.buffer);
      let total = 0;
      for (const sample of tap.buffer) total += sample * sample;
      peak = Math.max(peak, Math.sqrt(total / tap.buffer.length));
    }
    return peak;
  }

  resume(): void {
    if (this.context?.state === "suspended") void this.context.resume().catch(() => undefined);
  }

  close(): void {
    for (const [track, tap] of this.taps) this.drop(track, tap);
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }

  private drop(track: MediaStreamTrack, tap: Tap): void {
    try {
      tap.source.disconnect();
    } catch {
      // already disconnected
    }
    this.taps.delete(track);
  }

  private ensureContext(): AudioContext | null {
    if (this.context) return this.context;
    if (typeof window === "undefined") return null;
    const browser = window as Window & { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext ?? browser.webkitAudioContext;
    if (!Ctor) return null;
    this.context = new Ctor();
    return this.context;
  }
}
