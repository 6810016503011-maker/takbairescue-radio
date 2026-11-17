export type EndToneChoice = "default" | "custom" | "off";

export type EndToneSettings = {
  enabled: boolean;
  choice: EndToneChoice;
};

const SETTINGS_KEY = "rescue-radio-end-tone";
const DB_NAME = "rescue-radio";
const STORE = "files";
const FILE_KEY = "end-tone";
const ALLOWED = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mp4",
  "audio/aac",
  "audio/x-m4a",
  "audio/m4a",
]);

export function defaultEndTone(): EndToneSettings {
  return { enabled: true, choice: "default" };
}

export function readEndToneSettings(): EndToneSettings {
  if (typeof localStorage === "undefined") return defaultEndTone();
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (!raw) return defaultEndTone();
  try {
    const parsed = JSON.parse(raw) as { enabled?: unknown; choice?: unknown };
    const choice = parsed.choice;
    return {
      enabled: parsed.enabled !== false,
      choice: choice === "custom" || choice === "off" || choice === "default" ? choice : "default",
    };
  } catch {
    return defaultEndTone();
  }
}

export function writeEndToneSettings(settings: EndToneSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function endToneFileError(file: File, durationSeconds: number | null): string | null {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const allowed = ALLOWED.has(file.type) || ["mp3", "wav", "m4a", "aac"].includes(extension);
  if (!allowed) return "ใช้ไฟล์ mp3, wav หรือ m4a เท่านั้น";
  if (file.size > 1_000_000) return "ไฟล์ต้องไม่เกิน 1 MB";
  if (durationSeconds === null) return "อ่านความยาวของไฟล์ไม่ได้";
  if (durationSeconds > 5) return "เสียงต้องไม่เกิน 5 วินาที";
  return null;
}

export function readAudioDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const duration = audio.duration;
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(duration) ? duration : null);
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    audio.src = url;
  });
}

let context: AudioContext | null = null;
let defaultBuffer: Promise<AudioBuffer | null> | null = null;
let customBuffer: Promise<AudioBuffer | null> | null = null;
let pending: { settings: EndToneSettings; at: number } | null = null;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (context) return context;
  const browser = window as Window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext ?? browser.webkitAudioContext;
  if (!Ctor) return null;
  context = new Ctor();
  return context;
}

export function primeEndTone(): void {
  const current = audioContext();
  if (!current) return;
  void current.resume().then(() => void flushPending());
  defaultBuffer ??= decodeUrl(current, "/end-tone.mp3");
}

export async function storeCustomEndTone(file: Blob): Promise<void> {
  customBuffer = null;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(file, FILE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function playEndTone(settings: EndToneSettings): Promise<void> {
  if (!settings.enabled || settings.choice === "off") return;
  const current = audioContext();
  if (!current) return;
  if (current.state !== "running") {
    pending = { settings, at: Date.now() };
    void current.resume().then(() => void flushPending());
    return;
  }
  await playBuffer(current, settings);
}

async function flushPending(): Promise<void> {
  const queued = pending;
  if (!queued || Date.now() - queued.at > 15_000) {
    pending = null;
    return;
  }
  const current = context;
  if (!current || current.state !== "running") return;
  pending = null;
  await playBuffer(current, queued.settings);
}

async function playBuffer(current: AudioContext, settings: EndToneSettings): Promise<void> {
  const buffer =
    settings.choice === "custom"
      ? await loadCustom(current)
      : await (defaultBuffer ?? decodeUrl(current, "/end-tone.mp3"));
  if (!buffer) return;
  const source = current.createBufferSource();
  source.buffer = buffer;
  source.connect(current.destination);
  source.start();
}

async function loadCustom(current: AudioContext): Promise<AudioBuffer | null> {
  customBuffer ??= (async () => {
    const blob = await readCustomBlob();
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    try {
      return await decodeUrl(current, url);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  const buffer = await customBuffer;
  if (!buffer) customBuffer = null;
  return buffer;
}

async function decodeUrl(current: AudioContext, url: string): Promise<AudioBuffer | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await current.decodeAudioData(await response.arrayBuffer());
  } catch {
    return null;
  }
}

async function readCustomBlob(): Promise<Blob | null> {
  const db = await openDb();
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(FILE_KEY);
    request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
