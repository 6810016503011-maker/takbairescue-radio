/**
 * PTT start / end tones ("เสียงข้อความพร้อมส่ง" / "เสียงสิ้นสุดข้อความ").
 *
 * Safety rules (a tone must never break PTT, RX or TX):
 * - Every public function swallows its own errors.
 * - A custom file that fails to load or decode falls back to the built-in tone.
 * - The start tone delays TX by at most START_TONE_MAX_WAIT_MS, even when the
 *   audio context is still locked or decoding hangs; playback is cut there so
 *   the tone never runs over the speech.
 */
export type ToneKind = "start" | "end";

export type ToneSettings = {
  enabled: boolean;
  /** True when the user picked their own file (stored in IndexedDB). */
  custom: boolean;
  fileName: string | null;
};

export const TONE_MAX_BYTES = 2_000_000;
export const TONE_MAX_SECONDS = 3;
export const START_TONE_MAX_WAIT_MS = 1000;

const SETTINGS_KEY: Record<ToneKind, string> = {
  start: "rescue-radio-start-tone",
  end: "rescue-radio-end-tone",
};
const FILE_KEY: Record<ToneKind, string> = { start: "start-tone", end: "end-tone" };
export const DEFAULT_TONE_URL: Record<ToneKind, string> = {
  start: "/start-tone.mp3",
  end: "/end-tone.mp3",
};
const DB_NAME = "rescue-radio";
const STORE = "files";
const ALLOWED_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/mp4",
  "audio/aac",
  "audio/x-m4a",
  "audio/m4a",
  "audio/ogg",
  "audio/opus",
  "audio/webm",
  "audio/3gpp",
  "audio/amr",
]);
const ALLOWED_EXTENSIONS = ["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "webm", "3gp", "amr"];
export const TONE_FILE_ACCEPT = "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.webm,.3gp,.amr";

export function defaultToneSettings(): ToneSettings {
  return { enabled: true, custom: false, fileName: null };
}

/** Pure parser; also migrates the old end-tone format `{ enabled, choice }`. */
export function parseToneSettings(raw: string | null): ToneSettings {
  if (!raw) return defaultToneSettings();
  try {
    const parsed = JSON.parse(raw) as {
      enabled?: unknown;
      custom?: unknown;
      fileName?: unknown;
      choice?: unknown;
    };
    if (!parsed || typeof parsed !== "object") return defaultToneSettings();
    const fileName =
      typeof parsed.fileName === "string" && parsed.fileName ? parsed.fileName.slice(0, 120) : null;
    if ("choice" in parsed && !("custom" in parsed)) {
      return {
        enabled: parsed.enabled !== false && parsed.choice !== "off",
        custom: parsed.choice === "custom",
        fileName: parsed.choice === "custom" ? (fileName ?? "เสียงของฉัน") : null,
      };
    }
    const custom = parsed.custom === true;
    return {
      enabled: parsed.enabled !== false,
      custom,
      fileName: custom ? (fileName ?? "เสียงของฉัน") : null,
    };
  } catch {
    return defaultToneSettings();
  }
}

export function readToneSettings(kind: ToneKind): ToneSettings {
  try {
    if (typeof localStorage === "undefined") return defaultToneSettings();
    return parseToneSettings(localStorage.getItem(SETTINGS_KEY[kind]));
  } catch {
    return defaultToneSettings();
  }
}

export function writeToneSettings(kind: ToneKind, settings: ToneSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY[kind], JSON.stringify(settings));
  } catch {
    // Private mode / full storage: the setting only lasts this session.
  }
}

/** Validates a picked file. Returns a Thai error message, or null when it is usable. */
export function toneFileError(
  file: { name: string; type: string; size: number },
  durationSeconds: number | null,
): string | null {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const typeOk = ALLOWED_TYPES.has(file.type.toLowerCase());
  const extOk = ALLOWED_EXTENSIONS.includes(extension);
  if (!typeOk && !extOk) return "ใช้ไฟล์เสียงเท่านั้น (mp3, wav, m4a, ogg)";
  if (file.size <= 0) return "ไฟล์ว่างเปล่า";
  if (file.size > TONE_MAX_BYTES) return "ไฟล์ต้องไม่เกิน 2 MB";
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0)
    return "เปิดไฟล์เสียงนี้ไม่ได้ ลองไฟล์อื่น";
  if (durationSeconds > TONE_MAX_SECONDS + 0.05)
    return `เสียงต้องยาวไม่เกิน ${TONE_MAX_SECONDS} วินาที`;
  return null;
}

/** How long the start tone holds TX back (ms): the tone length, never more than 1 s. */
export function startToneWaitMs(durationSeconds: number | null): number {
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0)
    return 0;
  return Math.min(START_TONE_MAX_WAIT_MS, Math.ceil(durationSeconds * 1000));
}

// ------------------------------------------------------------------ audio

let context: AudioContext | null = null;
const defaultBuffers: Partial<Record<ToneKind, Promise<AudioBuffer | null>>> = {};
const customBuffers: Partial<Record<ToneKind, Promise<AudioBuffer | null>>> = {};
const pendingEnd: { at: number; settings: ToneSettings } = {
  at: 0,
  settings: defaultToneSettings(),
};
let playing: AudioBufferSourceNode[] = [];

function audioContext(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    if (context && context.state !== "closed") return context;
    const browser = window as Window & { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext ?? browser.webkitAudioContext;
    if (!Ctor) return null;
    context = new Ctor();
    return context;
  } catch {
    return null;
  }
}

/** Call from a user gesture (PTT press, channel pick): unlocks audio and preloads both tones. */
export function primeTones(): void {
  const current = audioContext();
  if (!current) return;
  try {
    void current
      .resume()
      .then(() => flushPendingEnd())
      .catch(() => undefined);
  } catch {
    // ignore
  }
  for (const kind of ["start", "end"] as const) {
    defaultBuffers[kind] ??= decodeUrl(current, DEFAULT_TONE_URL[kind]);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

async function bufferFor(
  current: AudioContext,
  kind: ToneKind,
  settings: ToneSettings,
): Promise<AudioBuffer | null> {
  if (settings.custom) {
    const custom = await loadCustom(current, kind);
    if (custom) return custom;
    // Broken / missing custom file: fall back to the system tone silently.
  }
  defaultBuffers[kind] ??= decodeUrl(current, DEFAULT_TONE_URL[kind]);
  const buffer = await defaultBuffers[kind];
  if (!buffer) delete defaultBuffers[kind];
  return buffer ?? null;
}

function startBuffer(current: AudioContext, buffer: AudioBuffer, maxSeconds: number | null) {
  const source = current.createBufferSource();
  source.buffer = buffer;
  source.connect(current.destination);
  source.start();
  if (maxSeconds !== null && buffer.duration > maxSeconds)
    source.stop(current.currentTime + maxSeconds);
  playing.push(source);
  source.onended = () => {
    playing = playing.filter((item) => item !== source);
  };
  return source;
}

/**
 * Plays the start tone and resolves when TX may open: after the tone (cut at 1 s),
 * or after 1 s at the latest if audio is locked or slow. Never rejects.
 */
export async function playStartTone(settings: ToneSettings): Promise<void> {
  if (!settings.enabled) return;
  const startedAt = Date.now();
  const budget = START_TONE_MAX_WAIT_MS;
  try {
    const current = audioContext();
    if (!current) return;
    if (current.state !== "running") {
      const resumed = await withTimeout(
        current.resume().then(() => true),
        300,
        false,
      );
      if (!resumed || (current.state as AudioContextState) !== "running") return;
    }
    const left = budget - (Date.now() - startedAt);
    const buffer = await withTimeout(
      bufferFor(current, "start", settings),
      Math.max(0, left),
      null,
    );
    if (!buffer) return;
    const remaining = budget - (Date.now() - startedAt);
    if (remaining <= 40) return;
    const playMs = Math.min(remaining, startToneWaitMs(buffer.duration));
    const source = startBuffer(current, buffer, playMs / 1000);
    await new Promise((resolve) => setTimeout(resolve, playMs));
    try {
      source.stop();
    } catch {
      // already ended
    }
  } catch {
    // never block or break TX because of a tone
  }
}

/** End-of-message tone: played on listeners when someone else stops talking (the sender never hears it). Never rejects. */
export async function playEndTone(settings: ToneSettings): Promise<void> {
  if (!settings.enabled) return;
  try {
    const current = audioContext();
    if (!current) return;
    if (current.state !== "running") {
      pendingEnd.at = Date.now();
      pendingEnd.settings = settings;
      void current
        .resume()
        .then(() => flushPendingEnd())
        .catch(() => undefined);
      return;
    }
    const buffer = await withTimeout(bufferFor(current, "end", settings), 2000, null);
    if (buffer) startBuffer(current, buffer, TONE_MAX_SECONDS);
  } catch {
    // ignore
  }
}

async function flushPendingEnd(): Promise<void> {
  if (!pendingEnd.at) return;
  const fresh = Date.now() - pendingEnd.at < 15_000;
  const settings = pendingEnd.settings;
  pendingEnd.at = 0;
  if (fresh && context?.state === "running") await playEndTone(settings);
}

/** Preview from the settings page: plays the whole tone (≤3 s). Returns false if nothing could play. */
export async function previewTone(kind: ToneKind, settings: ToneSettings): Promise<boolean> {
  try {
    const current = audioContext();
    if (!current) return false;
    if (current.state !== "running") await withTimeout(current.resume(), 1000, undefined);
    stopTones();
    const buffer = await withTimeout(bufferFor(current, kind, settings), 3000, null);
    if (!buffer) return false;
    startBuffer(current, buffer, TONE_MAX_SECONDS);
    return true;
  } catch {
    return false;
  }
}

export function stopTones(): void {
  for (const source of playing) {
    try {
      source.stop();
    } catch {
      // ignore
    }
  }
  playing = [];
}

/** Decodes a picked file; returns its length in seconds, or null if the browser cannot play it. */
export async function decodeToneFile(file: Blob): Promise<number | null> {
  try {
    const current = audioContext();
    if (!current) return null;
    const buffer = await withTimeout(decodeBytes(current, await blobBytes(file)), 5000, null);
    return buffer ? buffer.duration : null;
  } catch {
    return null;
  }
}

export async function storeCustomTone(kind: ToneKind, file: Blob): Promise<void> {
  delete customBuffers[kind];
  // Read the bytes first: an IndexedDB transaction closes as soon as we await anything else.
  // Raw bytes, not the Blob: some older WebViews cannot keep Blobs in IndexedDB.
  const bytes = await blobBytes(file);
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ bytes, type: file.type }, FILE_KEY[kind]);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearCustomTone(kind: ToneKind): Promise<void> {
  delete customBuffers[kind];
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(FILE_KEY[kind]);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    // nothing stored
  }
}

async function loadCustom(current: AudioContext, kind: ToneKind): Promise<AudioBuffer | null> {
  customBuffers[kind] ??= (async () => {
    const bytes = await readCustomBytes(kind);
    if (!bytes) return null;
    return decodeBytes(current, bytes);
  })().catch(() => null);
  const buffer = await customBuffers[kind];
  if (!buffer) delete customBuffers[kind];
  return buffer ?? null;
}

async function decodeUrl(current: AudioContext, url: string): Promise<AudioBuffer | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await decodeBytes(current, await response.arrayBuffer());
  } catch {
    return null;
  }
}

function decodeBytes(current: AudioContext, bytes: ArrayBuffer): Promise<AudioBuffer | null> {
  return new Promise((resolve) => {
    try {
      // Callback form: works on old Safari/WebViews where decodeAudioData has no promise.
      const result = current.decodeAudioData(
        bytes.slice(0),
        (buffer) => resolve(buffer),
        () => resolve(null),
      ) as Promise<AudioBuffer> | undefined;
      if (result && typeof result.catch === "function") result.catch(() => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function readCustomBytes(kind: ToneKind): Promise<ArrayBuffer | null> {
  const db = await openDb();
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(FILE_KEY[kind]);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (value instanceof Blob) return await blobBytes(value); // old end-tone format
    if (
      value &&
      typeof value === "object" &&
      (value as { bytes?: unknown }).bytes instanceof ArrayBuffer
    )
      return (value as { bytes: ArrayBuffer }).bytes;
    return null;
  } finally {
    db.close();
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("no indexedDB"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
