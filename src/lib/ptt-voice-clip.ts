const MAX_MS = 60_000;
const MIN_MS = 1_000;

type RecorderState = {
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  stream: MediaStream;
  owned: boolean;
};

let active: RecorderState | null = null;

function pickMime(): string {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

export async function startPttVoiceClip(existing?: MediaStreamTrack | null): Promise<void> {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return;
  stopRecorder(false);
  try {
    let stream: MediaStream;
    let owned = false;
    if (existing) {
      stream = new MediaStream([existing.clone()]);
      owned = true;
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      owned = true;
    }
    const mime = pickMime();
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24_000 }) : new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.start(250);
    active = { recorder, chunks, startedAt: Date.now(), stream, owned };
    window.setTimeout(() => {
      if (active?.recorder === recorder && recorder.state === "recording") recorder.stop();
    }, MAX_MS);
  } catch {
    active = null;
  }
}

export async function finishPttVoiceClip(token: string): Promise<void> {
  const current = active;
  if (!current) return;
  active = null;
  const durationMs = Date.now() - current.startedAt;
  const blob = await stopAndCollect(current);
  if (!token || durationMs < MIN_MS || !blob || blob.size < 16) return;
  const dataUrl = await blobToDataUrl(blob);
  void fetch("/api/chat/voice", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      token,
      dataUrl,
      durationSec: Math.min(60, Math.max(1, durationMs / 1000)),
    }),
  }).catch(() => undefined);
}

export async function recordStandaloneVoiceNote(token: string, maxMs = 15_000): Promise<boolean> {
  await startPttVoiceClip();
  await new Promise((resolve) => window.setTimeout(resolve, Math.min(MAX_MS, maxMs)));
  const before = Date.now();
  await finishPttVoiceClip(token);
  return Date.now() - before >= 0;
}

function stopRecorder(collect: boolean): void {
  if (!active) return;
  try {
    if (active.recorder.state !== "inactive") active.recorder.stop();
  } catch {
    /* ignore */
  }
  if (!collect) {
    for (const track of active.stream.getTracks()) track.stop();
    active = null;
  }
}

function stopAndCollect(state: RecorderState): Promise<Blob | null> {
  return new Promise((resolve) => {
    const finish = () => {
      if (state.owned) {
        for (const track of state.stream.getTracks()) track.stop();
      }
      if (state.chunks.length === 0) {
        resolve(null);
        return;
      }
      resolve(new Blob(state.chunks, { type: state.recorder.mimeType || "audio/webm" }));
    };
    if (state.recorder.state === "inactive") {
      finish();
      return;
    }
    state.recorder.onstop = finish;
    try {
      state.recorder.stop();
    } catch {
      finish();
    }
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
