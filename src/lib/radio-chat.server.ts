import { asRecord, isResponse, jsonResponse, methodNotAllowed, readJsonBody } from "@/lib/api-response";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { authorizeAdmin, verifyParticipantToken } from "@/lib/radio-admin.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import {
  CHAT_HISTORY_KEY,
  CHAT_NOTE_MAX,
  CHAT_PHOTO_MAX_BYTES,
  CHAT_PHOTO_PREFIX,
  CHAT_PHOTO_TTL_SECONDS,
  CHAT_VOICE_MAX_BYTES,
  CHAT_VOICE_MAX_SECONDS,
  CHAT_VOICE_PREFIX,
  CHAT_VOICE_TTL_SECONDS,
  CHAT_PIN_KEY,
  CHAT_ROOM,
  CHAT_TEXT_MAX,
  chatPreview,
  clipChatText,
  emptyChatHistory,
  isChatCoord,
  newChatId,
  parseChatHistory,
  trimChatHistory,
  type ChatHistory,
  type ChatMessage,
} from "@/lib/radio-chat";
import { radioRoomBinding, relayChatEvent } from "@/lib/radio-chat-relay.server";
import { sendChatPushes } from "@/lib/fcm-push.server";
import { listFcmTokens, tokensForChat } from "@/lib/fcm-tokens.server";
import { extractMentions, resolveMemberMentions } from "@/lib/chat-mentions";
import { collectKnownMembers } from "@/lib/radio-admin.server";
import { groupAiPublicState, maybeReplyToGroupAi, setGroupAiMuted, stopGroupAi } from "@/lib/ai-group.server";
import {
  deleteKvKey,
  getRadioRepository,
  getRequestPlatformContext,
  readKvJson,
  writeKvJson,
} from "@/lib/radio-repository";

const POST_LIMIT = 40;
const PHOTO_LIMIT = 12;
const WINDOW_MS = 60 * 1000;
const PHOTO_JSON_MAX = 700_000;

type ChatPhotoRecord = { mime: "image/jpeg" | "image/webp"; data: string; at: number };

let memoryHistory: ChatHistory = emptyChatHistory();
const memoryPhotos = new Map<string, ChatPhotoRecord>();
const memoryVoices = new Map<string, { mime: string; data: string; expiresAt: number }>();

export function resetChatForTests(): void {
  memoryHistory = emptyChatHistory();
  memoryPhotos.clear();
  memoryVoices.clear();
}

export async function handleRadioChat(request: Request): Promise<Response> {
  if (request.method === "GET") return getChat(request);
  if (request.method === "POST") return postChat(request);
  return methodNotAllowed("GET, POST");
}

export async function handleRadioChatPhoto(request: Request): Promise<Response> {
  if (request.method === "GET") return getChatPhoto(request);
  if (request.method === "POST") return postChatPhoto(request);
  return methodNotAllowed("GET, POST");
}

export async function handleChatWebSocket(request: Request): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("expected websocket", { status: 426 });
  }
  const token = tokenFrom(request);
  const auth = await authorizeMember(token);
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  const binding = radioRoomBinding(getRequestPlatformContext());
  if (!binding) return jsonResponse({ ok: false, error: "unavailable" }, 503);
  const room = auth.room || CHAT_ROOM;
  const stub = binding.get(binding.idFromName(room));
  const headers = new Headers(request.headers);
  headers.set("x-chat-internal", "1");
  headers.set("x-chat-identity", auth.identity);
  headers.set("x-chat-admin", auth.admin ? "1" : "0");
  return stub.fetch(`https://radio-room/chat/${encodeURIComponent(room)}`, {
    method: "GET",
    headers,
  });
}

async function authorizeMember(token: string) {
  if (!token) return null;
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  const participant = await verifyParticipantToken(config, token);
  if (!participant) return null;
  if (state.banned.includes(participant.identity)) return null;
  const { gateRadioIdentity } = await import("@/lib/member-accounts.server");
  const gate = await gateRadioIdentity({ identity: participant.identity, admin: participant.admin });
  if (!gate.ok) return null;
  return { identity: participant.identity, admin: participant.admin, room: config.room || CHAT_ROOM, config };
}

async function getChat(request: Request): Promise<Response> {
  const auth = await authorizeMember(tokenFrom(request));
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  const history = await loadHistory();
  const url = new URL(request.url);
  const since = Number(url.searchParams.get("since") ?? 0);
  const messages =
    Number.isFinite(since) && since > 0
      ? history.messages.filter((item) => item.at > since)
      : history.messages;
  const state = await getRadioRepository().read();
  const members = (await collectKnownMembers(state)).map((item) => item.callsign);
  const ai = await groupAiPublicState();
  return jsonResponse(
    {
      ok: true,
      room: auth.room,
      identity: auth.identity,
      admin: auth.admin,
      pinnedId: history.pinnedId,
      messages,
      members,
      aiMuted: ai.muted,
      aiThinking: ai.thinking,
      aiRequestId: ai.requestId,
    },
    200,
  );
}

async function postChat(request: Request): Promise<Response> {
  const payload = await readJsonBody(request, 16_384);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const token = stringField(record, "token") || tokenFrom(request);
  const auth = await authorizeMember(token);
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);

  const action = stringField(record, "action") || "send";
  if (action === "pin" || action === "unpin" || action === "delete" || action === "clear") {
    return adminChatAction(action, record, token, auth);
  }
  if (action === "stop-ai") {
    await stopGroupAi(stringField(record, "requestId") || null);
    return jsonResponse({ ok: true, ...(await groupAiPublicState()) }, 200);
  }
  if (action === "mute-ai" || action === "unmute-ai") {
    const allowed =
      auth.admin ||
      (await authorizeAdmin({ pin: stringField(record, "pin"), token, config: auth.config }));
    if (!allowed) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    await setGroupAiMuted(action === "mute-ai");
    return jsonResponse({ ok: true, ...(await groupAiPublicState()) }, 200);
  }
  if (action !== "send") return jsonResponse({ ok: false, error: "invalid_request" }, 400);

  const limit = consumeRateLimit(`chat:${auth.identity}:${clientIp(request)}`, POST_LIMIT, WINDOW_MS);
  if (!limit.allowed) {
    return jsonResponse({ ok: false, error: "rate_limited" }, 429, {
      "retry-after": String(limit.retryAfterSeconds),
    });
  }

  const kind = stringField(record, "kind") || "text";
  const built = buildMemberMessage(kind, record, auth.identity);
  if (!built.ok) return jsonResponse({ ok: false, error: built.error }, 400);
  const history = await appendMessage(built.message);
  await relayChatEvent({ event: "message", room: auth.room, message: built.message, pinnedId: history.pinnedId });
  void notifyChat(built.message, auth.identity);
  maybeReplyToGroupAi(built.message, auth.room);
  return jsonResponse({ ok: true, message: built.message, pinnedId: history.pinnedId }, 200);
}

export async function readChatHistory() {
  return loadHistory();
}

export async function publishChatMessage(message: ChatMessage, room: string) {
  const history = await appendMessage(message);
  await relayChatEvent({ event: "message", room, message, pinnedId: history.pinnedId });
  void notifyChat(message, message.from);
  return history;
}

export async function clearGroupChat(room: string) {
  const previous = await loadHistory();
  await saveHistory(emptyChatHistory());
  await writeKvJson(CHAT_PIN_KEY, { pinnedId: null });
  for (const message of previous.messages) {
    if (message.photoId) await deletePhoto(message.photoId);
  }
  await relayChatEvent({ event: "clear", room, pinnedId: null });
}

async function postChatPhoto(request: Request): Promise<Response> {
  const payload = await readJsonBody(request, PHOTO_JSON_MAX);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const token = stringField(record, "token") || tokenFrom(request);
  const auth = await authorizeMember(token);
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  const limit = consumeRateLimit(`chat-photo:${auth.identity}:${clientIp(request)}`, PHOTO_LIMIT, WINDOW_MS);
  if (!limit.allowed) {
    return jsonResponse({ ok: false, error: "rate_limited" }, 429, {
      "retry-after": String(limit.retryAfterSeconds),
    });
  }
  const parsed = parsePhotoDataUrl(stringField(record, "dataUrl") || stringField(record, "photo"));
  if (!parsed) return jsonResponse({ ok: false, error: "invalid_photo" }, 400);
  const photoId = newChatId();
  await savePhoto(photoId, parsed);
  const note = clipChatText(stringField(record, "note") || stringField(record, "text"), CHAT_NOTE_MAX);
  const message: ChatMessage = {
    id: newChatId(),
    kind: "photo",
    from: auth.identity,
    at: Date.now(),
    photoId,
    photoMime: parsed.mime,
    ...(note ? { note, text: note } : {}),
  };
  const history = await appendMessage(message);
  await relayChatEvent({ event: "message", room: auth.room, message, pinnedId: history.pinnedId });
  void notifyChat(message, auth.identity);
  return jsonResponse({ ok: true, message, photoId, pinnedId: history.pinnedId }, 200);
}

const VOICE_MIMES = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/m4a", "audio/aac", "audio/mpeg"]);

function parseVoiceDataUrl(value: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:(audio\/[a-z0-9.+-]+)(?:;codecs=[^;]+)?;base64,([A-Za-z0-9+/]+=*)$/i.exec(value.trim());
  if (!match) return null;
  const mime = (match[1] ?? "").toLowerCase();
  if (![...VOICE_MIMES].some((allowed) => mime === allowed || mime.startsWith(`${allowed};`))) {
    if (!mime.startsWith("audio/")) return null;
  }
  const bytes = Uint8Array.from(Buffer.from(match[2] ?? "", "base64"));
  if (bytes.length < 16 || bytes.length > CHAT_VOICE_MAX_BYTES) return null;
  return { mime: mime === "audio/m4a" ? "audio/mp4" : mime, bytes };
}

export async function handleRadioChatVoice(request: Request): Promise<Response> {
  if (request.method === "GET") return getChatVoice(request);
  if (request.method === "POST") return postChatVoice(request);
  return methodNotAllowed("GET, POST");
}

async function postChatVoice(request: Request): Promise<Response> {
  const payload = await readJsonBody(request, 800_000);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const token = stringField(record, "token") || tokenFrom(request);
  const auth = await authorizeMember(token);
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  const durationSec = Number(record["durationSec"] ?? record["duration"] ?? 0);
  if (!Number.isFinite(durationSec) || durationSec < 1 || durationSec > CHAT_VOICE_MAX_SECONDS) {
    return jsonResponse({ ok: false, error: "invalid_duration" }, 400);
  }
  const parsed = parseVoiceDataUrl(stringField(record, "dataUrl") || stringField(record, "audio"));
  if (!parsed) return jsonResponse({ ok: false, error: "invalid_voice" }, 400);
  const voiceId = newChatId();
  const expiresAt = Date.now() + CHAT_VOICE_TTL_SECONDS * 1000;
  const stored = { mime: parsed.mime, data: Buffer.from(parsed.bytes).toString("base64"), expiresAt };
  memoryVoices.set(voiceId, stored);
  await writeKvJson(CHAT_VOICE_PREFIX + voiceId, stored, { expirationTtl: CHAT_VOICE_TTL_SECONDS });
  const { findAccountByRadioIdAny } = await import("@/lib/member-accounts.server");
  const account = await findAccountByRadioIdAny(auth.identity);
  const message: ChatMessage = {
    id: newChatId(),
    kind: "voice",
    from: auth.identity,
    at: Date.now(),
    voiceId,
    durationSec: Math.round(durationSec * 10) / 10,
    mimeType: parsed.mime,
    expiresAt,
    ...(account?.fullName ? { fromName: account.fullName } : {}),
  };
  const history = await appendMessage(message);
  await relayChatEvent({ event: "message", room: auth.room, message, pinnedId: history.pinnedId });
  void notifyChat(message, auth.identity);
  return jsonResponse({ ok: true, message, voiceId, pinnedId: history.pinnedId }, 200);
}

async function getChatVoice(request: Request): Promise<Response> {
  const auth = await authorizeMember(tokenFrom(request));
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  const url = new URL(request.url);
  const id = (url.searchParams.get("id") || url.pathname.split("/").pop() || "").trim();
  if (!id || id === "voice") return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const voice = await loadVoice(id);
  if (!voice) return jsonResponse({ ok: false, error: "not_found" }, 404);
  return new Response(voice.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": voice.mime,
      "cache-control": "private, max-age=300",
    },
  });
}

async function loadVoice(voiceId: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const stored = (await readKvJson(CHAT_VOICE_PREFIX + voiceId)) as
    | { mime?: string; data?: string; expiresAt?: number }
    | null;
  const record = stored && typeof stored.data === "string" ? stored : memoryVoices.get(voiceId) ?? null;
  if (!record?.data) return null;
  if (typeof record.expiresAt === "number" && record.expiresAt <= Date.now()) return null;
  try {
    const bytes = Uint8Array.from(Buffer.from(record.data, "base64"));
    return bytes.length > 0 ? { mime: record.mime || "audio/webm", bytes } : null;
  } catch {
    return null;
  }
}

async function getChatPhoto(request: Request): Promise<Response> {
  const auth = await authorizeMember(tokenFrom(request));
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  const id = new URL(request.url).searchParams.get("id")?.trim() ?? "";
  if (!id) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const photo = await loadPhoto(id);
  if (!photo) return jsonResponse({ ok: false, error: "not_found" }, 404);
  return new Response(photo.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": photo.mime,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}

async function adminChatAction(
  action: "pin" | "unpin" | "delete" | "clear",
  record: Record<string, unknown>,
  token: string,
  auth: { identity: string; admin: boolean; room: string; config: Parameters<typeof authorizeAdmin>[0]["config"] },
): Promise<Response> {
  const allowed =
    auth.admin ||
    (await authorizeAdmin({ pin: stringField(record, "pin"), token, config: auth.config }));
  if (!allowed) return jsonResponse({ ok: false, error: "unauthorized" }, 401);

  if (action === "clear") {
    const previous = await loadHistory();
    await saveHistory(emptyChatHistory());
    await writeKvJson(CHAT_PIN_KEY, { pinnedId: null });
    for (const message of previous.messages) {
      if (message.photoId) await deletePhoto(message.photoId);
    }
    await relayChatEvent({ event: "clear", room: auth.room, pinnedId: null });
    return jsonResponse({ ok: true, messages: [], pinnedId: null }, 200);
  }

  const id = stringField(record, "id");
  if (!id) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const history = await loadHistory();
  const found = history.messages.find((item) => item.id === id);
  if (!found) return jsonResponse({ ok: false, error: "not_found" }, 404);

  if (action === "delete") {
    const next = trimChatHistory({
      messages: history.messages.filter((item) => item.id !== id),
      pinnedId: history.pinnedId === id ? null : history.pinnedId,
    });
    await saveHistory(next);
    if (found.photoId) await deletePhoto(found.photoId);
    await relayChatEvent({ event: "delete", room: auth.room, id, pinnedId: next.pinnedId });
    return jsonResponse({ ok: true, id, pinnedId: next.pinnedId }, 200);
  }

  const next = {
    ...history,
    pinnedId: action === "pin" ? id : history.pinnedId === id ? null : history.pinnedId,
  };
  await saveHistory(next);
  await writeKvJson(CHAT_PIN_KEY, { pinnedId: next.pinnedId });
  await relayChatEvent({
    event: next.pinnedId ? "pin" : "unpin",
    room: auth.room,
    id,
    pinnedId: next.pinnedId,
  });
  return jsonResponse({ ok: true, pinnedId: next.pinnedId }, 200);
}

function buildMemberMessage(
  kind: string,
  record: Record<string, unknown>,
  from: string,
): { ok: true; message: ChatMessage } | { ok: false; error: string } {
  const at = Date.now();
  const id = newChatId(at);
  if (kind === "text") {
    const raw = stringField(record, "text").trim();
    if (raw.length > CHAT_TEXT_MAX) return { ok: false, error: "too_long" };
    const text = clipChatText(raw);
    if (!text) return { ok: false, error: "invalid_request" };
    return { ok: true, message: { id, kind: "text", from, at, text } };
  }
  if (kind === "location") {
    const lat = numberField(record, "lat");
    const lng = numberField(record, "lng");
    if (typeof lat !== "number" || typeof lng !== "number" || !isChatCoord(lat, lng)) {
      return { ok: false, error: "invalid_location" };
    }
    const accuracy = numberField(record, "accuracy");
    const note = clipChatText(stringField(record, "note") || stringField(record, "text"), CHAT_NOTE_MAX);
    return {
      ok: true,
      message: {
        id,
        kind: "location",
        from,
        at,
        lat,
        lng,
        ...(accuracy != null && accuracy >= 0 ? { accuracy } : {}),
        ...(note ? { note, text: note } : {}),
      },
    };
  }
  return { ok: false, error: "invalid_request" };
}

async function appendMessage(message: ChatMessage): Promise<ChatHistory> {
  const history = await loadHistory();
  const next = trimChatHistory({
    messages: [...history.messages, message],
    pinnedId: history.pinnedId,
  });
  await saveHistory(next);
  return next;
}

function markExpiredVoices(history: ChatHistory, now = Date.now()): ChatHistory {
  return {
    ...history,
    messages: history.messages.map((message) => {
      if (message.kind !== "voice") return message;
      if (message.expiresAt != null && message.expiresAt <= now) {
        return { ...message, voiceExpired: true };
      }
      return message;
    }),
  };
}

async function loadHistory(): Promise<ChatHistory> {
  const stored = await readKvJson(CHAT_HISTORY_KEY);
  if (stored) {
    memoryHistory = markExpiredVoices(parseChatHistory(stored));
    return memoryHistory;
  }
  return markExpiredVoices(memoryHistory);
}

async function saveHistory(history: ChatHistory): Promise<void> {
  memoryHistory = trimChatHistory(history);
  await writeKvJson(CHAT_HISTORY_KEY, memoryHistory);
}

async function savePhoto(
  photoId: string,
  photo: { mime: "image/jpeg" | "image/webp"; bytes: Uint8Array },
): Promise<void> {
  const record: ChatPhotoRecord = {
    mime: photo.mime,
    data: Buffer.from(photo.bytes).toString("base64"),
    at: Date.now(),
  };
  memoryPhotos.set(photoId, record);
  await writeKvJson(CHAT_PHOTO_PREFIX + photoId, record, { expirationTtl: CHAT_PHOTO_TTL_SECONDS });
}

async function loadPhoto(photoId: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const stored = await readKvJson(CHAT_PHOTO_PREFIX + photoId);
  if (stored && typeof stored === "object") {
    const record = stored as { mime?: string; data?: string };
    if (typeof record.data === "string" && record.data) {
      try {
        const bytes = Uint8Array.from(Buffer.from(record.data, "base64"));
        const mime = record.mime === "image/webp" ? "image/webp" : "image/jpeg";
        if (bytes.length > 0) {
          memoryPhotos.set(photoId, { mime, data: record.data, at: Date.now() });
          return { mime, bytes };
        }
      } catch {
        return null;
      }
    }
  }
  const current = memoryPhotos.get(photoId);
  if (!current?.data) return null;
  return { mime: current.mime, bytes: Uint8Array.from(Buffer.from(current.data, "base64")) };
}

async function deletePhoto(photoId: string): Promise<void> {
  memoryPhotos.delete(photoId);
  await deleteKvKey(CHAT_PHOTO_PREFIX + photoId);
}

async function notifyChat(message: ChatMessage, sender: string): Promise<void> {
  try {
    const records = await listFcmTokens();
    const tokens = tokensForChat(records, sender);
    const preview = chatPreview(message);
    if (tokens.length > 0) {
      await sendChatPushes({
        tokens,
        id: message.id,
        from: message.from,
        kind: message.kind,
        preview,
        ts: message.at,
      });
    }
    const mentioned = resolveMemberMentions(
      extractMentions(message.text ?? message.note ?? ""),
      records.map((item) => item.callsign),
    );
    const mentionTokens = tokensForChat(records, sender).filter((item) => mentioned.includes(item.callsign));
    if (mentionTokens.length === 0) return;
    await sendChatPushes({
      tokens: mentionTokens,
      id: `${message.id}-mention`,
      from: message.from,
      kind: message.kind,
      preview: `กล่าวถึงคุณ: ${preview}`.slice(0, 180),
      ts: message.at,
    });
  } catch (error) {
    console.error("chat fcm failed", error);
  }
}

function parsePhotoDataUrl(value: string): { mime: "image/jpeg" | "image/webp"; bytes: Uint8Array } | null {
  const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(value.trim());
  if (!match) return null;
  const mime = match[1] as "image/jpeg" | "image/webp";
  const bytes = Uint8Array.from(Buffer.from(match[2] ?? "", "base64"));
  if (bytes.length < 32 || bytes.length > CHAT_PHOTO_MAX_BYTES) return null;
  if (mime === "image/jpeg" && !(bytes[0] === 0xff && bytes[1] === 0xd8)) return null;
  if (
    mime === "image/webp" &&
    !(bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)
  ) {
    return null;
  }
  return { mime, bytes };
}

function tokenFrom(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  try {
    return new URL(request.url).searchParams.get("token") ?? "";
  } catch {
    return "";
  }
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function numberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
