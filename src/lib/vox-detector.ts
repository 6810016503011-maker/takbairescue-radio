import { stepVox, idleVox, VOX_THRESHOLDS, type VoxMoment, type VoxSettings } from "@/lib/vox";

/**
 * Transport-independent VOX ("เปิดพูดอัตโนมัติ"): its own getUserMedia + analyser, a 50 ms
 * poll and the shared stepVox gate. Used for the Render WebSocket backup transport, which the
 * LiveKit hook's VOX never drove (so VOX did nothing while LiveKit was down or out of quota).
 *
 * The analyser keeps running while VOX is sending (browsers allow a second capture of the
 * same mic), so the hang time is measured on the real voice.
 */
export type VoxDetector = { stop(): void };

export type VoxDetectorInput = {
  settings: () => VoxSettings;
  noiseSuppression: boolean;
  /** Floor free and link up (same rule as the PTT button). */
  canTransmit: () => boolean;
  /** A real PTT is held: VOX stays out of the way. */
  suspended: () => boolean;
  onChange: (live: boolean) => void;
  onError?: (error: unknown) => void;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  now?: () => number;
};

export function timeDomainRms(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let total = 0;
  for (const sample of samples) {
    const centered = (sample - 128) / 128;
    total += centered * centered;
  }
  return Math.sqrt(total / samples.length);
}

/** Pure tick: one 50 ms step of the detector (exported for tests). */
export function voxTick(
  state: { moment: VoxMoment; live: boolean },
  input: {
    now: number;
    level: number;
    settings: VoxSettings;
    canTransmit: boolean;
    suspended: boolean;
  },
): { moment: VoxMoment; live: boolean; changed: boolean } {
  if (input.suspended) {
    return { moment: idleVox(), live: false, changed: false };
  }
  const moment = stepVox(state.moment, {
    now: input.now,
    level: input.level,
    threshold: VOX_THRESHOLDS[input.settings.sensitivity],
    activationMs: input.settings.activationMs,
    deactivationMs: input.settings.deactivationMs,
    canTransmit: state.live || input.canTransmit,
  });
  return { moment, live: moment.transmitting, changed: moment.transmitting !== state.live };
}

/** Resume a suspended AudioContext on the next tap/key (autoplay policy after a reload). */
export function keepAudioContextRunning(context: AudioContext): () => void {
  const resume = () => {
    if (context.state === "suspended") void context.resume().catch(() => undefined);
  };
  const events = ["pointerdown", "keydown", "touchstart"] as const;
  for (const name of events)
    window.addEventListener(name, resume, { capture: true, passive: true });
  resume();
  return () => {
    for (const name of events) window.removeEventListener(name, resume, { capture: true });
  };
}

export async function startVoxDetector(input: VoxDetectorInput): Promise<VoxDetector> {
  const getUserMedia =
    input.getUserMedia ?? ((c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c));
  const now = input.now ?? (() => Date.now());
  const stream = await getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: input.noiseSuppression,
      autoGainControl: true,
    },
  });
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  if (input.settings().voiceFilter) {
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1000;
    filter.Q.value = 0.33;
    source.connect(filter);
    filter.connect(analyser);
  } else {
    source.connect(analyser);
  }
  const unlock = keepAudioContextRunning(context);
  const samples = new Uint8Array(analyser.fftSize);
  let state = { moment: idleVox(), live: false };
  let stopped = false;
  const timer = window.setInterval(() => {
    if (stopped) return;
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    analyser.getByteTimeDomainData(samples);
    const level = context.state === "running" ? timeDomainRms(samples) : 0;
    const next = voxTick(state, {
      now: now(),
      level,
      settings: input.settings(),
      canTransmit: input.canTransmit(),
      suspended: input.suspended(),
    });
    state = { moment: next.moment, live: next.live };
    // While a real PTT is held it owns the channel; VOX just forgets its own press.
    if (next.changed) input.onChange(next.live);
  }, 50);
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      window.clearInterval(timer);
      unlock();
      for (const track of stream.getTracks()) track.stop();
      void context.close().catch(() => undefined);
      if (state.live) {
        state = { moment: idleVox(), live: false };
        input.onChange(false);
      }
    },
  };
}
