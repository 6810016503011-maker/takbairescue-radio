import { asRecord, isResponse, jsonResponse, methodNotAllowed, readJsonBody } from "@/lib/api-response";
import {
  channelLabel,
  DISPATCH_ANNOUNCE_LIMIT,
  DISPATCH_HISTORY_LIMIT,
  DISPATCH_KV_KEY,
  emptyDispatchState,
  isFiniteCoord,
  parseChannel,
  type DispatchAnnouncement,
  type DispatchChannel,
  type DispatchHistoryEntry,
  type DispatchState,
  type MemberPosition,
} from "@/lib/dispatch-protocol";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { verifyParticipantToken } from "@/lib/radio-admin.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import { getRadioRepository, readKvJson, writeKvJson } from "@/lib/radio-repository";
import { profileCallsign } from "@/lib/radio-profile.server";
import { publicAppUpdateFields, readAppUpdateInfo } from "@/lib/app-update-info.server";

const POST_LIMIT = 60;
const WINDOW_MS = 60 * 1000;
const TEXT_MAX = 500;

let memory: DispatchState = emptyDispatchState();
let memoryLoaded = false;

export function resetDispatchStateForTests(): void {
  memory = emptyDispatchState();
  memoryLoaded = false;
}

export async function handleRadioDispatch(request: Request): Promise<Response> {
  if (request.method === "GET") return getDispatch(request);
  if (request.method === "POST") return postDispatch(request);
  return methodNotAllowed("GET, POST");
}

async function getDispatch(request: Request): Promise<Response> {
  const auth = await authorize(tokenFromRequest(request));
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  const state = await loadState();
  const update = publicAppUpdateFields(await readAppUpdateInfo());
  if (!auth.admin) {
    return jsonResponse({ ok: true, announcements: state.announcements, inbox: true, ...update }, 200);
  }
  return jsonResponse({ ok: true, ...state, ...update }, 200);
}

async function postDispatch(request: Request): Promise<Response> {
  const limited = consumeRateLimit(`dispatch:${clientIp(request)}`, POST_LIMIT, WINDOW_MS);
  if (!limited.allowed) return jsonResponse({ ok: false, error: "rate" }, 429);
  const payload = await readJsonBody(request, 8_192);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid" }, 400);
  const token = stringField(record, "token") || tokenFromRequest(request);
  const auth = await authorize(token);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);

  const event = stringField(record, "event");
  if (event === "position") {
    const point = coordsFrom(record);
    if (!point) return jsonResponse({ ok: false, error: "coords" }, 400);
    const channel = parseChannel(record["channel"]);
    await upsertPosition(auth.identity, point.lat, point.lng, channel);
    const transmissionId = stringField(record, "transmissionId");
    if (transmissionId) {
      const callsign = await profileCallsign(auth.identity);
      await appendHistory({
        at: new Date().toISOString(),
        callsign,
        identity: auth.identity,
        channel: channelLabel(channel),
        ...(channel ? { transport: channel } : {}),
        transmissionId,
        lat: point.lat,
        lng: point.lng,
      });
    }
    return jsonResponse({ ok: true }, 200);
  }

  if (event === "talk") {
    const phase = stringField(record, "phase");
    if (phase !== "start" && phase !== "end") {
      return jsonResponse({ ok: false, error: "phase" }, 400);
    }
    if (phase === "start") {
      const channel = parseChannel(record["channel"]);
      const point = coordsFrom(record);
      if (point) await upsertPosition(auth.identity, point.lat, point.lng, channel);
      const callsign = await profileCallsign(auth.identity);
      const transmissionId = stringField(record, "transmissionId");
      await appendHistory({
        at: new Date().toISOString(),
        callsign,
        identity: auth.identity,
        channel: channelLabel(channel),
        ...(channel ? { transport: channel } : {}),
        ...(transmissionId ? { transmissionId } : {}),
        ...(point ?? {}),
      });
    }
    return jsonResponse({ ok: true }, 200);
  }

  if (event === "announce") {
    if (!auth.admin) return jsonResponse({ ok: false, error: "admin_only" }, 403);
    const text = stringField(record, "text").trim().slice(0, TEXT_MAX);
    if (!text) return jsonResponse({ ok: false, error: "text" }, 400);
    const announcement = await addAnnouncement({
      id: crypto.randomUUID(),
      from: auth.identity,
      text,
      priority: record["priority"] === true,
      at: new Date().toISOString(),
      ...coordsFrom(record),
    });
    return jsonResponse({ ok: true, announcement }, 200);
  }

  if (event === "ack") {
    const id = stringField(record, "announcementId") || stringField(record, "id");
    if (!id) return jsonResponse({ ok: false, error: "id" }, 400);
    const announcement = await ackAnnouncement(id, auth.identity);
    if (!announcement) return jsonResponse({ ok: false, error: "not_found" }, 404);
    return jsonResponse({ ok: true, announcement }, 200);
  }

  return jsonResponse({ ok: false, error: "event" }, 400);
}

async function authorize(
  token: string,
): Promise<{ ok: true; identity: string; admin: boolean } | { ok: false; error: string; status: number }> {
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  const participant = await verifyParticipantToken(config, token);
  if (!participant) return { ok: false, error: "unauthorized", status: 401 };
  return { ok: true, identity: participant.identity, admin: participant.admin };
}

async function upsertPosition(
  identity: string,
  lat: number,
  lng: number,
  channel?: DispatchChannel,
): Promise<void> {
  const state = await loadState();
  const next: MemberPosition = {
    identity,
    lat,
    lng,
    at: new Date().toISOString(),
    ...(channel ? { channel } : {}),
  };
  const prev = state.positions[identity];
  state.positions = { ...state.positions, [identity]: next };
  if (shouldPersistPosition(prev, next)) await saveState(state);
  else memory = state;
}

async function appendHistory(entry: DispatchHistoryEntry): Promise<void> {
  const state = await loadState();
  const last = state.history[0];
  if (
    last &&
    last.callsign === entry.callsign &&
    last.transmissionId &&
    entry.transmissionId &&
    last.transmissionId === entry.transmissionId
  ) {
    state.history[0] = { ...last, ...entry, at: last.at };
  } else {
    state.history = [entry, ...state.history].slice(0, DISPATCH_HISTORY_LIMIT);
  }
  await saveState(state);
}

export async function publishRoomAnnouncement(
  announcement: DispatchAnnouncement,
): Promise<DispatchAnnouncement> {
  return addAnnouncement(announcement);
}

async function addAnnouncement(announcement: DispatchAnnouncement): Promise<DispatchAnnouncement> {
  const state = await loadState();
  state.announcements = [announcement, ...state.announcements].slice(0, DISPATCH_ANNOUNCE_LIMIT);
  await saveState(state);
  return announcement;
}

async function ackAnnouncement(id: string, identity: string) {
  const state = await loadState();
  const index = state.announcements.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const current = state.announcements[index];
  if (!current) return null;
  const acks = current.acks ? current.acks.filter((row) => row.identity !== identity) : [];
  acks.push({ identity, at: new Date().toISOString() });
  const next = { ...current, acks };
  state.announcements = state.announcements.slice();
  state.announcements[index] = next;
  await saveState(state);
  return next;
}

async function loadState(): Promise<DispatchState> {
  if (memoryLoaded) return memory;
  const stored = await readKvJson(DISPATCH_KV_KEY);
  if (stored && typeof stored === "object") {
    memory = normalizeState(stored);
  }
  memoryLoaded = true;
  return memory;
}

async function saveState(state: DispatchState): Promise<void> {
  memory = state;
  await writeKvJson(DISPATCH_KV_KEY, state);
}


export const POSITION_KV_MIN_MS = 15_000;
export const POSITION_KV_MIN_METERS = 25;

export function shouldPersistPosition(
  prev: MemberPosition | undefined,
  next: MemberPosition,
): boolean {
  if (!prev) return true;
  if (positionDistanceMeters(prev, next) >= POSITION_KV_MIN_METERS) return true;
  const prevAt = Date.parse(prev.at);
  const nextAt = Date.parse(next.at);
  if (!Number.isFinite(prevAt) || !Number.isFinite(nextAt)) return true;
  return nextAt - prevAt >= POSITION_KV_MIN_MS;
}

function positionDistanceMeters(a: MemberPosition, b: MemberPosition): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sin = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(sin)));
}

function normalizeState(value: unknown): DispatchState {
  const empty = emptyDispatchState();
  if (!value || typeof value !== "object") return empty;
  const record = value as Partial<DispatchState>;
  const positions: Record<string, MemberPosition> = {};
  if (record.positions && typeof record.positions === "object") {
    for (const [key, item] of Object.entries(record.positions)) {
      if (!item || typeof item !== "object") continue;
      const row = item as MemberPosition;
      if (!isFiniteCoord(row.lat, row.lng) || typeof row.identity !== "string") continue;
      const channel = parseChannel(row.channel);
      positions[key] = {
        identity: row.identity,
        lat: row.lat,
        lng: row.lng,
        at: typeof row.at === "string" ? row.at : new Date().toISOString(),
        ...(channel ? { channel } : {}),
      };
    }
  }
  return {
    positions,
    history: Array.isArray(record.history) ? record.history.slice(0, DISPATCH_HISTORY_LIMIT) : [],
    announcements: Array.isArray(record.announcements)
      ? record.announcements.slice(0, DISPATCH_ANNOUNCE_LIMIT)
      : [],
  };
}

function coordsFrom(record: Record<string, unknown>): { lat: number; lng: number } | undefined {
  const lat = typeof record["lat"] === "number" ? record["lat"] : Number(record["lat"]);
  const lng = typeof record["lng"] === "number" ? record["lng"] : Number(record["lng"]);
  return isFiniteCoord(lat, lng) ? { lat, lng } : undefined;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function tokenFromRequest(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  try {
    return new URL(request.url).searchParams.get("token") ?? "";
  } catch {
    return "";
  }
}
