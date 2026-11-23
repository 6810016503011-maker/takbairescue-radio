/**
 * Latest APK advertised in app:manifest, cached in memory so the 3 s dispatch
 * poll can carry it without an extra KV read on every request (and never a list
 * or a write).
 */
import { readKvJson } from "@/lib/radio-repository";

export type AppUpdateInfo = {
  latestApk: string | null;
  latestVersion: string | null;
  latestVersionCode: number | null;
  mandatory: boolean;
  etag: string;
};

const TTL_MS = 30_000;
const VERSION_IN_NAME = /^TAKBAIRESCUEPOC-([0-9]+(?:\.[0-9]+)*)\.apk$/;

let cache: { at: number; info: AppUpdateInfo } | null = null;

export const EMPTY_APP_UPDATE_INFO: AppUpdateInfo = {
  latestApk: null,
  latestVersion: null,
  latestVersionCode: null,
  mandatory: false,
  etag: 'W/"empty"',
};

export function resetAppUpdateInfoForTests(): void {
  cache = null;
}

export function setAppUpdateInfoForTests(info: AppUpdateInfo, now = Date.now()): void {
  cache = { at: now, info };
}

export function parseAppUpdateInfo(value: unknown): AppUpdateInfo {
  if (!value || typeof value !== "object") return EMPTY_APP_UPDATE_INFO;
  const record = value as Record<string, unknown>;
  const latestApk = typeof record.latest === "string" ? record.latest : null;
  const fromName = latestApk ? VERSION_IN_NAME.exec(latestApk)?.[1] ?? null : null;
  const latestVersion = typeof record.latestVersion === "string" ? record.latestVersion : fromName;
  const rawCode = record.latestVersionCode;
  const latestVersionCode =
    typeof rawCode === "number" && Number.isInteger(rawCode) && rawCode > 0 ? rawCode : null;
  const mandatory = record.mandatory === true;
  const etag = `W/"${latestApk ?? ""}-${latestVersionCode ?? ""}-${mandatory ? "1" : "0"}"`;
  return { latestApk, latestVersion, latestVersionCode, mandatory, etag };
}

export async function readAppUpdateInfo(now = Date.now()): Promise<AppUpdateInfo> {
  if (cache && now - cache.at < TTL_MS) return cache.info;
  const stored = await readKvJson("app:manifest");
  const info = parseAppUpdateInfo(stored);
  cache = { at: now, info };
  return info;
}

export function publicAppUpdateFields(info: AppUpdateInfo): Record<string, unknown> {
  const fields: Record<string, unknown> = { mandatory: info.mandatory };
  if (info.latestApk) fields.latestApk = info.latestApk;
  if (info.latestVersion) fields.latestVersion = info.latestVersion;
  if (info.latestVersionCode != null) fields.latestVersionCode = info.latestVersionCode;
  return fields;
}
