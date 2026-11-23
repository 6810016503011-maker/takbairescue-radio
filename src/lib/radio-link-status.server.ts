import { readKvJson, writeKvJson } from "@/lib/radio-repository";

const KEY = "link:livekit";
const HOLD_MS = 15 * 60 * 1000;
/** LiveKit Build quota resets 1 Dec 2026 00:00 Asia/Bangkok (UTC+7). */
export const LIVEKIT_QUOTA_RESET_MS = Date.parse("2026-11-30T17:00:00.000Z");

export type LiveKitLinkStatus = {
  minutesQuotaUntil: number | null;
};

let memory: LiveKitLinkStatus = { minutesQuotaUntil: null };

export function publicLinkView(status: LiveKitLinkStatus, now = Date.now()) {
  const reset = Number.isFinite(LIVEKIT_QUOTA_RESET_MS) ? LIVEKIT_QUOTA_RESET_MS : now;
  const until = status.minutesQuotaUntil && status.minutesQuotaUntil > now && status.minutesQuotaUntil <= reset
    ? status.minutesQuotaUntil
    : null;
  return {
    minutesQuota: until != null,
    preferBackup: until != null,
    quotaUntil: until,
  };
}

export async function readLinkStatus(): Promise<LiveKitLinkStatus> {
  const stored = await readKvJson(KEY);
  if (stored && typeof stored === "object") {
    const until = (stored as { minutesQuotaUntil?: unknown }).minutesQuotaUntil;
    if (typeof until === "number" || until === null) {
      memory = { minutesQuotaUntil: typeof until === "number" ? until : null };
    }
  }
  return { ...memory };
}

export async function reportMinutesQuota(now = Date.now()): Promise<LiveKitLinkStatus> {
  const reset = Number.isFinite(LIVEKIT_QUOTA_RESET_MS) ? LIVEKIT_QUOTA_RESET_MS : now + HOLD_MS;
  const until = Math.min(now + HOLD_MS, reset);
  memory = { minutesQuotaUntil: until };
  await writeKvJson(KEY, memory);
  return { ...memory };
}

export async function reportLiveKitOk(): Promise<LiveKitLinkStatus> {
  memory = { minutesQuotaUntil: null };
  await writeKvJson(KEY, memory);
  return { ...memory };
}
