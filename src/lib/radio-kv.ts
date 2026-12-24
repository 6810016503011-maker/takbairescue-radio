export const RADIO_STATE_BINDING = "RADIO_STATE";

export type KvGetOptions = "text" | "json" | "arrayBuffer" | "stream" | { type?: "text" | "json" | "arrayBuffer" | "stream" };

export type KvListResult = {
  keys: { name: string }[];
  list_complete: boolean;
  cursor?: string;
};

export type KvPutOptions = { expirationTtl?: number };

export type KvLike = {
  get(key: string, typeOrOptions?: KvGetOptions): Promise<unknown>;
  put(key: string, value: string, options?: KvPutOptions): Promise<unknown>;
  delete?(key: string): Promise<unknown>;
  list?(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<KvListResult>;
};

const RADIO_ENV_KEYS = [
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "LIVEKIT_ROOM",
  "RADIO_ACCESS_CODE",
  "RADIO_ADMIN_PIN",
  "RADIO_PRIORITY_CODE",
  "BACKUP_WS_URL",
  "BACKUP_WS_SECRET",
  "ZELLO_BRIDGE_URL",
  "FCM_SERVICE_ACCOUNT_JSON",
  "GEMINI_API_KEY",
] as const;

export function kvNamespaceFromContext(input: unknown): KvLike | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const nested = asRecord(record["env"]);
  for (const candidate of [record[RADIO_STATE_BINDING], nested?.[RADIO_STATE_BINDING]]) {
    if (isKvLike(candidate)) return candidate;
  }
  return null;
}

export function applyWorkerEnvBindings(
  input: unknown,
  env: Record<string, string | undefined> = process.env,
): void {
  if (!input || typeof input !== "object") return;
  const record = input as Record<string, unknown>;
  const nested = asRecord(record["env"]);
  for (const key of RADIO_ENV_KEYS) {
    const value = stringValue(record[key]) ?? (nested ? stringValue(nested[key]) : undefined);
    if (value !== undefined) env[key] = value;
  }
}

export function isKvLike(value: unknown): value is KvLike {
  return Boolean(
    value &&
    typeof value === "object" &&
    typeof (value as KvLike).get === "function" &&
    typeof (value as KvLike).put === "function",
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
