import { asRecord, isResponse, jsonResponse, methodNotAllowed, readJsonBody } from "@/lib/api-response";
import {
  PROFILE_INDEX_KEY,
  PROFILE_KV_PREFIX,
  PROFILE_PHOTO_MAX,
  PROFILE_PHOTO_PREFIX,
  publicProfile,
  type MemberProfile,
} from "@/lib/dispatch-protocol";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { normalizeCallsign } from "@/lib/radio-access";
import { verifyParticipantToken } from "@/lib/radio-admin.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import { getRadioRepository, readKvJson, writeKvJson } from "@/lib/radio-repository";

const POST_LIMIT = 30;
const WINDOW_MS = 60 * 1000;
const TEXT = 80;
const NOTE = 240;
const PHONE = 32;

const memory = new Map<string, MemberProfile>();
const photos = new Map<string, { mime: string; bytes: Uint8Array }>();

export function resetProfilesForTests(): void {
  memory.clear();
  photos.clear();
}

export async function handleRadioProfile(request: Request): Promise<Response> {
  if (request.method === "GET") return getProfile(request);
  if (request.method === "POST") return postProfile(request);
  return methodNotAllowed("GET, POST");
}

async function authorize(token: string) {
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  const participant = await verifyParticipantToken(config, token);
  if (!participant) return null;
  const { gateRadioIdentity } = await import("@/lib/member-accounts.server");
  const gate = await gateRadioIdentity({ identity: participant.identity, admin: participant.admin });
  if (!gate.ok) return null;
  return { identity: participant.identity, admin: participant.admin };
}

async function getProfile(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token = tokenFrom(request);
  const auth = await authorize(token);
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);

  const photoId = url.searchParams.get("photo");
  if (photoId) {
    const photo = await loadPhoto(photoId);
    if (!photo) return jsonResponse({ ok: false, error: "not_found" }, 404);
    return new Response(photo.bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        "content-type": photo.mime,
        // v= on the URL already cache-busts clients; do not let intermediaries reuse bytes.
        "cache-control": "private, no-cache, must-revalidate",
      },
    });
  }

  if (url.searchParams.get("all") === "1" || auth.admin) {
    const list = await listProfiles();
    return jsonResponse(
      {
        ok: true,
        profile: publicProfile(await loadOrCreate(auth.identity), true),
        profiles: list.map((row) => publicProfile(row, auth.admin)),
      },
      200,
    );
  }

  const mine = publicProfile(await loadOrCreate(auth.identity), true);
  const list = await listProfiles();
  return jsonResponse(
    {
      ok: true,
      profile: mine,
      profiles: list.map((row) => publicProfile(row, false)),
    },
    200,
  );
}

async function postProfile(request: Request): Promise<Response> {
  const limited = consumeRateLimit(`profile:${clientIp(request)}`, POST_LIMIT, WINDOW_MS);
  if (!limited.allowed) return jsonResponse({ ok: false, error: "rate" }, 429);
  const payload = await readJsonBody(request, 200_000);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid" }, 400);
  const token = stringField(record, "token") || tokenFrom(request);
  const auth = await authorize(token);
  if (!auth) return jsonResponse({ ok: false, error: "unauthorized" }, 401);

  const event = stringField(record, "event") || "update";
  if (event !== "update") return jsonResponse({ ok: false, error: "event" }, 400);

  const target = stringField(record, "identity") || auth.identity;
  if (target !== auth.identity && !auth.admin) return jsonResponse({ ok: false, error: "forbidden" }, 403);
  const current = await loadOrCreate(target);
  const next: MemberProfile = { ...current, updatedAt: new Date().toISOString() };

  if (target === auth.identity) {
    if ("displayName" in record) next.displayName = clip(stringField(record, "displayName"), TEXT);
    if ("phone" in record) next.phone = clip(stringField(record, "phone"), PHONE);
    if ("unit" in record) next.unit = clip(stringField(record, "unit"), TEXT);
    if ("emergencyNote" in record) next.emergencyNote = clip(stringField(record, "emergencyNote"), NOTE);
    if ("callsign" in record) {
      const callsign = normalizeCallsign(stringField(record, "callsign")) || current.callsign || target;
      if (await callsignTaken(callsign, target)) return jsonResponse({ ok: false, error: "callsign_taken" }, 409);
      next.callsign = callsign;
    }
    if (typeof record["photo"] === "string" && record["photo"]) {
      const parsed = parsePhotoDataUrl(record["photo"]);
      if (!parsed) return jsonResponse({ ok: false, error: "photo" }, 400);
      await savePhoto(target, parsed.mime, parsed.bytes);
      next.photoVersion = current.photoVersion + 1;
    }
    if (record["photo"] === null) {
      await savePhoto(target, "image/jpeg", new Uint8Array());
      next.photoVersion = current.photoVersion + 1;
    }
  } else if (auth.admin && "callsign" in record) {
    const callsign = normalizeCallsign(stringField(record, "callsign"));
    if (!callsign) return jsonResponse({ ok: false, error: "callsign" }, 400);
    if (await callsignTaken(callsign, target)) return jsonResponse({ ok: false, error: "callsign_taken" }, 409);
    next.callsign = callsign;
  } else {
    return jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  await saveProfile(next);
  return jsonResponse({ ok: true, profile: publicProfile(next, target === auth.identity || auth.admin) }, 200);
}

export async function loadOrCreate(identity: string): Promise<MemberProfile> {
  const existing = await loadProfile(identity);
  if (existing) return existing;
  return {
    identity,
    callsign: identity,
    displayName: "",
    phone: "",
    unit: "",
    emergencyNote: "",
    photoVersion: 0,
    updatedAt: new Date().toISOString(),
  };
}

export async function profileCallsign(identity: string): Promise<string> {
  const profile = await loadProfile(identity);
  return profile?.callsign?.trim() || identity;
}

async function loadProfile(identity: string): Promise<MemberProfile | null> {
  // Prefer KV so a warm isolate cannot keep a stale photoVersion. Fall back to
  // memory when KV is unbound (unit tests) or a just-written record is not visible yet.
  const stored = await readKvJson(PROFILE_KV_PREFIX + identity);
  if (stored && typeof stored === "object") {
    const profile = normalizeProfile(identity, stored);
    memory.set(identity, profile);
    return profile;
  }
  return memory.get(identity) ?? null;
}

async function saveProfile(profile: MemberProfile): Promise<void> {
  memory.set(profile.identity, profile);
  await writeKvJson(PROFILE_KV_PREFIX + profile.identity, profile);
  await addToProfileIndex(profile.identity);
}

async function listProfiles(): Promise<MemberProfile[]> {
  // Read path uses the index + in-isolate memory only. Cloudflare's free plan
  // allows 1,000 KV lists/day; scanning profile:* on every ?all=1 refresh
  // (Android polls every 3s) would exhaust that in under an hour.
  const ids = new Set<string>(memory.keys());
  for (const id of await readProfileIndex()) ids.add(id);
  const rows: MemberProfile[] = [];
  for (const id of ids) {
    if (!id) continue;
    const profile = await loadProfile(id);
    if (profile) rows.push(profile);
  }
  return rows;
}

async function readProfileIndex(): Promise<string[]> {
  const stored = await readKvJson(PROFILE_INDEX_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter((item): item is string => typeof item === "string" && item.length > 0);
}

async function writeProfileIndex(ids: string[]): Promise<void> {
  await writeKvJson(PROFILE_INDEX_KEY, [...new Set(ids)].sort());
}

async function addToProfileIndex(identity: string): Promise<void> {
  const current = await readProfileIndex();
  if (current.includes(identity)) return;
  await writeProfileIndex([...current, identity]);
}

async function callsignTaken(callsign: string, except: string): Promise<boolean> {
  const needle = callsign.trim().toLowerCase();
  if (!needle) return false;
  for (const row of await listProfiles()) {
    if (row.identity === except) continue;
    if ((row.callsign || row.identity).trim().toLowerCase() === needle) return true;
  }
  return false;
}

async function loadPhoto(identity: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
  // Prefer KV so a warm isolate cannot keep a previous image after another
  // isolate already saved a newer one. Fall back to memory when KV is unbound.
  const stored = await readKvJson(PROFILE_PHOTO_PREFIX + identity);
  if (stored && typeof stored === "object") {
    const record = stored as { mime?: string; data?: string };
    if (typeof record.data === "string" && record.data) {
      try {
        const bytes = Uint8Array.from(Buffer.from(record.data, "base64"));
        const value = { mime: record.mime === "image/webp" ? "image/webp" : "image/jpeg", bytes };
        photos.set(identity, value);
        return bytes.length > 0 ? value : null;
      } catch {
        return null;
      }
    }
  }
  const current = photos.get(identity);
  return current && current.bytes.length > 0 ? current : null;
}

async function savePhoto(identity: string, mime: string, bytes: Uint8Array): Promise<void> {
  photos.set(identity, { mime, bytes });
  await writeKvJson(PROFILE_PHOTO_PREFIX + identity, {
    mime,
    data: bytes.length ? Buffer.from(bytes).toString("base64") : "",
  });
}

function normalizeProfile(identity: string, value: unknown): MemberProfile {
  const record = (value ?? {}) as Partial<MemberProfile>;
  return {
    identity,
    callsign: typeof record.callsign === "string" && record.callsign.trim() ? record.callsign.trim() : identity,
    displayName: typeof record.displayName === "string" ? record.displayName : "",
    phone: typeof record.phone === "string" ? record.phone : "",
    unit: typeof record.unit === "string" ? record.unit : "",
    emergencyNote: typeof record.emergencyNote === "string" ? record.emergencyNote : "",
    photoVersion: typeof record.photoVersion === "number" ? record.photoVersion : 0,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
  };
}

function parsePhotoDataUrl(value: string): { mime: "image/jpeg" | "image/webp"; bytes: Uint8Array } | null {
  const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(value.trim());
  if (!match) return null;
  const mime = match[1] as "image/jpeg" | "image/webp";
  const bytes = Uint8Array.from(Buffer.from(match[2] ?? "", "base64"));
  if (bytes.length < 32 || bytes.length > PROFILE_PHOTO_MAX) return null;
  if (mime === "image/jpeg" && !(bytes[0] === 0xff && bytes[1] === 0xd8)) return null;
  if (mime === "image/webp" && !(bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)) {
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

function clip(value: string, max: number): string {
  return value.trim().slice(0, max);
}

/** Test-only: simulate a warm isolate that still holds an old photo in memory. */
export function overwritePhotoMemoryForTests(identity: string, mime: string, bytes: Uint8Array): void {
  photos.set(identity, { mime, bytes });
}

/** Test-only: simulate a warm isolate that still holds an old profile in memory. */
export function overwriteProfileMemoryForTests(profile: MemberProfile): void {
  memory.set(profile.identity, profile);
}
