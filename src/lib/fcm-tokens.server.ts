import { normalizeCallsign } from "@/lib/radio-access";
import { kvNamespaceFromContext } from "@/lib/radio-kv";
import {
  deleteKvKey,
  getRequestPlatformContext,
  listKvKeys,
  readKvJson,
  writeKvJson,
} from "@/lib/radio-repository";

export const FCM_TOKEN_PREFIX = "fcm:token:";
export const FCM_INDEX_KEY = "fcm:tokens";

export type FcmTokenRecord = {
  token: string;
  callsign: string;
  allowRemoteWake: boolean;
  chatMuted?: boolean;
  updatedAt: number;
};

type FcmIndex = { callsigns: string[] };

let memoryTokens = new Map<string, FcmTokenRecord>();
let kvAvailableOverride: boolean | null = null;

export function resetFcmTokensForTests(): void {
  memoryTokens = new Map();
  kvAvailableOverride = null;
}

export function setFcmKvAvailableForTests(available: boolean | null): void {
  kvAvailableOverride = available;
}

export function fcmTokenKey(callsign: string): string {
  return `${FCM_TOKEN_PREFIX}${callsign}`;
}

function parseRecord(value: unknown, fallbackCallsign = ""): FcmTokenRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const token = typeof record["token"] === "string" ? record["token"].trim() : "";
  const callsign = normalizeCallsign(
    typeof record["callsign"] === "string" ? record["callsign"] : fallbackCallsign,
  );
  if (!token || !callsign) return null;
  return {
    token,
    callsign,
    allowRemoteWake: record["allowRemoteWake"] !== false,
    chatMuted: record["chatMuted"] === true,
    updatedAt: typeof record["updatedAt"] === "number" ? record["updatedAt"] : 0,
  };
}

function kvReady(): boolean {
  if (kvAvailableOverride !== null) return kvAvailableOverride;
  return kvNamespaceFromContext(getRequestPlatformContext()) !== null;
}

async function readIndex(): Promise<string[]> {
  const raw = await readKvJson(FCM_INDEX_KEY);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const callsigns = (raw as FcmIndex).callsigns;
  if (!Array.isArray(callsigns)) return [];
  return callsigns.filter((item): item is string => typeof item === "string");
}

async function writeIndex(callsigns: string[]): Promise<void> {
  const unique = [...new Set(callsigns)].sort((a, b) => a.localeCompare(b, "th"));
  await writeKvJson(FCM_INDEX_KEY, { callsigns: unique } satisfies FcmIndex);
}

export async function saveFcmToken(input: {
  callsign: string;
  token: string;
  allowRemoteWake: boolean;
  chatMuted?: boolean;
}): Promise<FcmTokenRecord | null> {
  const callsign = normalizeCallsign(input.callsign);
  const token = input.token.trim();
  if (!callsign || !token) return null;
  const previous = (await readFcmToken(callsign)) ?? memoryTokens.get(callsign);
  const record: FcmTokenRecord = {
    token,
    callsign,
    allowRemoteWake: input.allowRemoteWake !== false,
    chatMuted:
      typeof input.chatMuted === "boolean" ? input.chatMuted : previous?.chatMuted === true,
    updatedAt: Date.now(),
  };
  if (kvReady()) {
    await writeKvJson(fcmTokenKey(callsign), record);
    const index = await readIndex();
    if (!index.includes(callsign)) await writeIndex([...index, callsign]);
    memoryTokens.set(callsign, record);
    return record;
  }
  memoryTokens.set(callsign, record);
  return record;
}

export async function removeFcmToken(callsign: string): Promise<void> {
  const normalized = normalizeCallsign(callsign);
  if (!normalized) return;
  memoryTokens.delete(normalized);
  if (kvReady()) {
    await deleteKvKey(fcmTokenKey(normalized));
    await writeIndex((await readIndex()).filter((name) => name !== normalized));
  }
}

export async function readFcmToken(callsign: string): Promise<FcmTokenRecord | null> {
  const normalized = normalizeCallsign(callsign);
  if (!normalized) return null;
  if (kvReady()) {
    const parsed = parseRecord(await readKvJson(fcmTokenKey(normalized)), normalized);
    if (parsed) {
      memoryTokens.set(normalized, parsed);
      return parsed;
    }
  }
  return memoryTokens.get(normalized) ?? null;
}

export async function listFcmTokens(): Promise<FcmTokenRecord[]> {
  const found = new Map<string, FcmTokenRecord>();
  if (kvReady()) {
    const indexed = await readIndex();
    const listed = (await listKvKeys(FCM_TOKEN_PREFIX)).map((key) => key.slice(FCM_TOKEN_PREFIX.length));
    for (const callsign of [...indexed, ...listed]) {
      const record = parseRecord(await readKvJson(fcmTokenKey(callsign)), callsign);
      if (record) found.set(record.callsign, record);
    }
  }
  for (const [callsign, record] of memoryTokens) {
    if (!found.has(callsign)) found.set(callsign, record);
  }
  return [...found.values()].sort((a, b) => a.callsign.localeCompare(b.callsign, "th"));
}

export async function pruneFcmToken(callsign: string, token?: string): Promise<void> {
  const current = await readFcmToken(callsign);
  if (!current) return;
  if (token && current.token !== token) return;
  await removeFcmToken(callsign);
}

export function tokensForWake(
  records: FcmTokenRecord[],
  target: string,
): FcmTokenRecord[] {
  return records.filter((record) => {
    if (record.allowRemoteWake === false) return false;
    if (target === "*") return true;
    return record.callsign === target;
  });
}

/** Chat pushes skip the sender, off-duty members, and anyone who muted chat. */
export function tokensForChat(records: FcmTokenRecord[], sender: string): FcmTokenRecord[] {
  return records.filter((record) => {
    if (record.callsign === sender) return false;
    if (record.allowRemoteWake === false) return false;
    if (record.chatMuted === true) return false;
    return true;
  });
}
