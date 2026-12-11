/** Shared loc / announce / history shapes for LiveKit data, WS backup, and the Worker API. */

export const DISPATCH_DATA_TOPIC = "dispatch";
export const DISPATCH_KV_KEY = "dispatch:state";
export const DISPATCH_HISTORY_LIMIT = 100;
export const DISPATCH_ANNOUNCE_LIMIT = 50;

export const TAK_BAI_CENTER = { lat: 6.2592, lng: 102.0546 } as const;

export type DispatchChannel = "main" | "backup" | "zello";

export type MemberPosition = {
  identity: string;
  lat: number;
  lng: number;
  at: string;
  channel?: DispatchChannel;
};

export type DispatchHistoryEntry = {
  at: string;
  callsign: string;
  identity?: string;
  channel: "ช่องหลัก" | "ช่องสำรอง";
  transport?: DispatchChannel;
  transmissionId?: string;
  lat?: number;
  lng?: number;
};

export type AnnouncementAck = {
  identity: string;
  at: string;
};

export type DispatchAnnouncement = {
  id: string;
  from: string;
  text: string;
  priority: boolean;
  at: string;
  lat?: number;
  lng?: number;
  acks?: AnnouncementAck[];
};

export type MemberProfile = {
  identity: string;
  callsign: string;
  displayName: string;
  phone: string;
  unit: string;
  emergencyNote: string;
  photoVersion: number;
  updatedAt: string;
};

export type PublicProfile = {
  identity: string;
  callsign: string;
  displayName: string;
  unit: string;
  emergencyNote: string;
  photoVersion: number;
  phone?: string;
};

export const PROFILE_PHOTO_MAX = 100 * 1024;
export const PROFILE_KV_PREFIX = "profile:";
export const PROFILE_PHOTO_PREFIX = "profile-photo:";
export const PROFILE_INDEX_KEY = "profiles:index";

export function publicProfile(profile: MemberProfile, includePhone: boolean): PublicProfile {
  return {
    identity: profile.identity,
    callsign: profile.callsign || profile.identity,
    displayName: profile.displayName || profile.callsign || profile.identity,
    unit: profile.unit,
    emergencyNote: profile.emergencyNote,
    photoVersion: profile.photoVersion,
    ...(includePhone ? { phone: profile.phone } : {}),
  };
}

export function displayCallsign(profile: { callsign?: string; displayName?: string } | null | undefined, identity: string): string {
  const callsign = profile?.callsign?.trim();
  if (callsign) return callsign;
  return identity;
}

export function displayLabel(profile: { callsign?: string; displayName?: string } | null | undefined, identity: string): string {
  const name = profile?.displayName?.trim();
  const callsign = displayCallsign(profile, identity);
  if (name && name !== callsign) return `${callsign} · ${name}`;
  return callsign;
}

export type DispatchState = {
  positions: Record<string, MemberPosition>;
  history: DispatchHistoryEntry[];
  announcements: DispatchAnnouncement[];
};

export type LocPayload = {
  t: "loc";
  i: string;
  id?: string;
  lat: number;
  lng: number;
  ch?: DispatchChannel;
  down: boolean;
};

export type AnnouncePayload = {
  t: "announce";
  id: string;
  from: string;
  text: string;
  priority?: boolean;
  lat?: number;
  lng?: number;
  at: string;
};

export type ProfileUpdatedPayload = {
  t: "profile_updated";
  identity: string;
  callsign: string;
  displayName: string;
  unit: string;
  photoVersion: number;
  updatedAt: string;
};

export type DispatchPayload = LocPayload | AnnouncePayload | ProfileUpdatedPayload;

export function emptyDispatchState(): DispatchState {
  return { positions: {}, history: [], announcements: [] };
}

export function channelLabel(channel?: DispatchChannel | string | null): "ช่องหลัก" | "ช่องสำรอง" {
  return channel === "backup" || channel === "zello" ? "ช่องสำรอง" : "ช่องหลัก";
}

export function isFiniteCoord(lat: unknown, lng: unknown): lat is number {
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

export function parseDispatchPayload(value: unknown): DispatchPayload | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record["t"] === "loc") {
    const i = typeof record["i"] === "string" ? record["i"].trim() : "";
    const lat = typeof record["lat"] === "number" ? record["lat"] : Number(record["lat"]);
    const lng = typeof record["lng"] === "number" ? record["lng"] : Number(record["lng"]);
    if (!i || !isFiniteCoord(lat, lng)) return null;
    const ch = parseChannel(record["ch"]);
    const id = typeof record["id"] === "string" ? record["id"] : undefined;
    return { t: "loc", i, lat, lng, down: record["down"] !== false, ...(id ? { id } : {}), ...(ch ? { ch } : {}) };
  }
  if (record["t"] === "announce") {
    const id = typeof record["id"] === "string" ? record["id"].trim() : "";
    const from = typeof record["from"] === "string" ? record["from"].trim() : "";
    const text = typeof record["text"] === "string" ? record["text"].trim() : "";
    const at = typeof record["at"] === "string" ? record["at"] : new Date().toISOString();
    if (!id || !from || !text) return null;
    const payload: AnnouncePayload = {
      t: "announce",
      id,
      from,
      text: text.slice(0, 500),
      at,
      priority: record["priority"] === true,
    };
    const lat = typeof record["lat"] === "number" ? record["lat"] : Number(record["lat"]);
    const lng = typeof record["lng"] === "number" ? record["lng"] : Number(record["lng"]);
    if (isFiniteCoord(lat, lng)) {
      payload.lat = lat;
      payload.lng = lng;
    }
    return payload;
  }
  if (record["t"] === "profile_updated" || record["type"] === "profile_updated") {
    const identity = typeof record["identity"] === "string" ? record["identity"].trim() : "";
    if (!identity) return null;
    const callsign = typeof record["callsign"] === "string" && record["callsign"].trim() ? record["callsign"].trim() : identity;
    const displayName = typeof record["displayName"] === "string" ? record["displayName"] : "";
    const unit = typeof record["unit"] === "string" ? record["unit"] : "";
    const photoVersion = typeof record["photoVersion"] === "number" && Number.isFinite(record["photoVersion"]) ? record["photoVersion"] : 0;
    const updatedAt = typeof record["updatedAt"] === "string" && record["updatedAt"] ? record["updatedAt"] : new Date().toISOString();
    return { t: "profile_updated", identity, callsign, displayName, unit, photoVersion, updatedAt };
  }
  return null;
}

export function decodeDispatchBytes(bytes: ArrayBuffer | Uint8Array): DispatchPayload | null {
  try {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const text = new TextDecoder().decode(view);
    return parseDispatchPayload(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

export function encodeDispatchBytes(payload: DispatchPayload): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(payload));
}

export function parseChannel(value: unknown): DispatchChannel | undefined {
  return value === "main" || value === "backup" || value === "zello" ? value : undefined;
}

export function formatBangkokTime(iso: string, withDate = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  const parts = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    ...(withDate ? { day: "2-digit", month: "2-digit" } : {}),
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
  const clock = `${get("hour")}:${get("minute")}:${get("second")}`;
  return withDate ? `${get("day")}/${get("month")} ${clock}` : clock;
}

export function formatTxClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
