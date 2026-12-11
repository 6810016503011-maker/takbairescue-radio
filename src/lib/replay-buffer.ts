export const REPLAY_MAX_CLIPS = 10;
export const REPLAY_MAX_MS = 10 * 60 * 1000;

export type ReplayClip = {
  id: string;
  speaker: string;
  startedAt: number;
  durationMs: number;
  sampleRate: number;
  samples: Float32Array;
};

type Listener = () => void;

const listeners = new Set<Listener>();
const clips: ReplayClip[] = [];
let open: { speaker: string; startedAt: number; sampleRate: number; chunks: Float32Array[] } | null =
  null;
let playingId: string | null = null;
let sourceNode: AudioBufferSourceNode | null = null;
let replayContext: AudioContext | null = null;
let ducked = false;
let onChangePlaying: ((id: string | null) => void) | null = null;

export function subscribeReplay(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function listReplayClips(): ReplayClip[] {
  return clips.slice();
}

export function getPlayingReplayId(): string | null {
  return playingId;
}

const UNKNOWN = "ไม่ทราบชื่อ";

export function startReplayClip(speaker: string, sampleRate = 48000): void {
  const name = speaker.trim() || UNKNOWN;
  const rate = sampleRate > 0 ? sampleRate : 48000;
  if (open) {
    if (open.speaker === name || open.speaker === UNKNOWN || name === UNKNOWN) {
      if (name !== UNKNOWN) open.speaker = name;
      if (rate > 0) open.sampleRate = rate;
      return;
    }
    endReplayClip();
  }
  open = { speaker: name, startedAt: Date.now(), sampleRate: rate, chunks: [] };
}

export function pushReplayPcm(samples: Float32Array, sampleRate?: number, speaker?: string): void {
  if (samples.length === 0) return;
  if (!open) startReplayClip(speaker || UNKNOWN, sampleRate ?? 8000);
  else if (speaker && speaker.trim() && open.speaker === UNKNOWN) open.speaker = speaker.trim();
  if (!open) return;
  if (sampleRate && sampleRate > 0) open.sampleRate = sampleRate;
  const copy = new Float32Array(samples.length);
  copy.set(samples);
  open.chunks.push(copy);
}

export function endReplayClip(): ReplayClip | null {
  if (!open) return null;
  const current = open;
  open = null;
  const length = current.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (length < Math.max(800, Math.floor(current.sampleRate * 0.25))) return null;
  const samples = new Float32Array(length);
  let offset = 0;
  for (const chunk of current.chunks) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }
  const durationMs = Math.round((samples.length / current.sampleRate) * 1000);
  const clip: ReplayClip = {
    id: `r-${current.startedAt}-${Math.random().toString(36).slice(2, 8)}`,
    speaker: current.speaker,
    startedAt: current.startedAt,
    durationMs,
    sampleRate: current.sampleRate,
    samples,
  };
  clips.unshift(clip);
  trimReplay();
  emit();
  return clip;
}

export function clearReplay(): void {
  stopReplayPlayback();
  clips.length = 0;
  open = null;
  emit();
}

function trimReplay(): void {
  while (clips.length > REPLAY_MAX_CLIPS) clips.pop();
  let total = clips.reduce((sum, clip) => sum + clip.durationMs, 0);
  while (clips.length > 1 && total > REPLAY_MAX_MS) {
    const removed = clips.pop();
    total -= removed?.durationMs ?? 0;
  }
}

export function audioConstructor(): typeof AudioContext {
  const browser = window as Window & { webkitAudioContext?: typeof AudioContext };
  return window.AudioContext ?? browser.webkitAudioContext ?? AudioContext;
}

function context(): AudioContext {
  replayContext ??= new (audioConstructor())();
  return replayContext;
}

/** Shared, resume-able context for capturing RX PCM and playing clips. */
export function getReplayContext(): AudioContext {
  const ctx = context();
  void ctx.resume();
  return ctx;
}

export function playReplayClip(id: string): boolean {
  const clip = clips.find((item) => item.id === id);
  if (!clip || clip.samples.length === 0) return false;
  stopReplayPlayback();
  const ctx = context();
  const start = () => {
    if (playingId && playingId !== id) return;
    const rate = clip.sampleRate > 0 ? clip.sampleRate : ctx.sampleRate || 8000;
    const buffer = ctx.createBuffer(1, clip.samples.length, rate);
    buffer.getChannelData(0).set(clip.samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (playingId === id) {
        playingId = null;
        sourceNode = null;
        emit();
      }
    };
    sourceNode = source;
    playingId = id;
    source.start();
    emit();
  };
  playingId = id;
  emit();
  if (ctx.state === "suspended") {
    void ctx.resume().then(start).catch(() => {
      if (playingId === id) {
        playingId = null;
        emit();
      }
    });
  } else {
    start();
  }
  return true;
}

export function playLatestReplay(): boolean {
  const latest = clips[0];
  return latest ? playReplayClip(latest.id) : false;
}

export function stopReplayPlayback(): void {
  if (sourceNode) {
    try {
      sourceNode.onended = null;
      sourceNode.stop();
      sourceNode.disconnect();
    } catch {
      /* already stopped */
    }
    sourceNode = null;
  }
  if (playingId) {
    playingId = null;
    emit();
  }
}

/** Pause or duck replay when live RX arrives so it never fights the radio. */
export function notifyLiveReceive(active: boolean): void {
  if (active) {
    if (playingId) {
      ducked = true;
      stopReplayPlayback();
    }
    return;
  }
  ducked = false;
}

export function isReplayDucked(): boolean {
  return ducked;
}

export function setReplayPlayingListener(_listener: ((id: string | null) => void) | null): void {
  onChangePlaying = _listener;
}

export function formatReplayDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
