/** Shared group-chat shapes for the Worker, web console, and tests. */

export const CHAT_HISTORY_LIMIT = 100;
export const CHAT_TEXT_MAX = 1_000;
export const CHAT_NOTE_MAX = 200;
export const CHAT_PHOTO_MAX_BYTES = 450 * 1024;
export const CHAT_PHOTO_TTL_SECONDS = 7 * 24 * 60 * 60;
export const CHAT_HISTORY_KEY = "chat:history";
export const CHAT_PIN_KEY = "chat:pin";
export const CHAT_PHOTO_PREFIX = "chat:photo:";
export const CHAT_VOICE_PREFIX = "chat:voice:";
export const CHAT_VOICE_TTL_SECONDS = 86_400;
export const CHAT_VOICE_MAX_BYTES = 512 * 1024;
export const CHAT_VOICE_MAX_SECONDS = 60;
export const CHAT_ROOM = "rescuetakbai";

export type ChatKind = "text" | "location" | "photo" | "voice";

export type ChatMessage = {
  id: string;
  kind: ChatKind;
  from: string;
  at: number;
  text?: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  note?: string;
  photoId?: string;
  photoMime?: "image/jpeg" | "image/webp";
  voiceId?: string;
  durationSec?: number;
  mimeType?: string;
  expiresAt?: number;
  fromName?: string;
  voiceExpired?: boolean;
  ai?: boolean;
};

export type ChatHistory = {
  messages: ChatMessage[];
  pinnedId: string | null;
};

export function emptyChatHistory(): ChatHistory {
  return { messages: [], pinnedId: null };
}

export function mapsUrl(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${lat},${lng}`;
}

export function isChatCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function clipChatText(value: string, max = CHAT_TEXT_MAX): string {
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

export function chatPreview(message: ChatMessage): string {
  if (message.kind === "location") {
    const note = message.note?.trim();
    return note ? `พิกัด ${note}` : "ส่งพิกัด GPS";
  }
  if (message.kind === "photo") {
    const note = message.note?.trim() || message.text?.trim();
    return note ? `รูปหน้างาน ${note}` : "ส่งรูปหน้างาน";
  }
  if (message.kind === "voice") {
    return message.voiceExpired ? "ไฟล์เสียงหมดอายุ (เกิน 24 ชม.)" : "ข้อความเสียง";
  }
  return message.text?.trim() || "ข้อความ";
}

export function parseChatMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = typeof record["id"] === "string" ? record["id"].trim() : "";
  const from = typeof record["from"] === "string" ? record["from"].trim() : "";
  const at = typeof record["at"] === "number" && Number.isFinite(record["at"]) ? record["at"] : 0;
  const kind = record["kind"];
  if (!id || !from || !at) return null;
  if (kind !== "text" && kind !== "location" && kind !== "photo" && kind !== "voice") return null;
  const message: ChatMessage = { id, kind, from, at };
  if (typeof record["text"] === "string" && record["text"]) message.text = record["text"];
  if (typeof record["note"] === "string" && record["note"]) message.note = record["note"];
  if (kind === "location") {
    if (!isChatCoord(record["lat"], record["lng"])) return null;
    message.lat = record["lat"] as number;
    message.lng = record["lng"] as number;
    if (typeof record["accuracy"] === "number" && Number.isFinite(record["accuracy"])) {
      message.accuracy = record["accuracy"];
    }
  }
  if (kind === "photo") {
    const photoId = typeof record["photoId"] === "string" ? record["photoId"].trim() : "";
    if (!photoId) return null;
    message.photoId = photoId;
    message.photoMime = record["photoMime"] === "image/webp" ? "image/webp" : "image/jpeg";
  }
  if (kind === "voice") {
    const voiceId = typeof record["voiceId"] === "string" ? record["voiceId"].trim() : "";
    if (!voiceId) return null;
    message.voiceId = voiceId;
    if (typeof record["durationSec"] === "number" && Number.isFinite(record["durationSec"])) {
      message.durationSec = record["durationSec"];
    }
    if (typeof record["mimeType"] === "string") message.mimeType = record["mimeType"];
    if (typeof record["expiresAt"] === "number") message.expiresAt = record["expiresAt"];
    if (typeof record["fromName"] === "string") message.fromName = record["fromName"];
    if (record["voiceExpired"] === true || (message.expiresAt != null && message.expiresAt <= Date.now())) {
      message.voiceExpired = true;
    }
  }
  if (record["ai"] === true) message.ai = true;
  return message;
}

export function parseChatHistory(value: unknown): ChatHistory {
  const empty = emptyChatHistory();
  if (!value || typeof value !== "object" || Array.isArray(value)) return empty;
  const record = value as Record<string, unknown>;
  const messages = Array.isArray(record["messages"])
    ? record["messages"].map(parseChatMessage).filter((item): item is ChatMessage => item !== null)
    : [];
  const pinnedId = typeof record["pinnedId"] === "string" && record["pinnedId"] ? record["pinnedId"] : null;
  const known = new Set(messages.map((item) => item.id));
  return {
    messages: messages.slice(-CHAT_HISTORY_LIMIT),
    pinnedId: pinnedId && known.has(pinnedId) ? pinnedId : null,
  };
}

export function trimChatHistory(history: ChatHistory): ChatHistory {
  const messages = history.messages.slice(-CHAT_HISTORY_LIMIT);
  const known = new Set(messages.map((item) => item.id));
  return {
    messages,
    pinnedId: history.pinnedId && known.has(history.pinnedId) ? history.pinnedId : null,
  };
}

export function newChatId(now = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `c${now.toString(36)}${rand}`;
}
