import { AccessToken } from "livekit-server-sdk";

import { readKvJson, writeKvJson } from "@/lib/radio-repository";
import { isMinutesQuotaError } from "@/lib/radio-link-errors";
import type { EffectiveRadioConfig } from "@/lib/radio-auth.server";

const KEY = "link:livekit";
const PROBE_IDENTITY = "health-probe";
const PROBE_MIN_INTERVAL_MS = 8 * 60 * 1000;
const PROBE_ERROR_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PROBE_TIMEOUT_MS = 5_000;
/** LiveKit Build quota resets 1 Dec 2026 00:00 Asia/Bangkok (UTC+7). */
export const LIVEKIT_QUOTA_RESET_MS = Date.parse("2026-11-30T17:00:00.000Z");

export type LiveKitLinkStatus = {
  /** Sticky: stay on backup until a server-side probe confirms LiveKit is usable. */
  preferBackup: boolean;
  minutesQuotaUntil: number | null;
  lastProbeAt: number | null;
  lastProbeReason?: "ok" | "quota" | "error" | "not_configured" | null;
};

let memory: LiveKitLinkStatus = { preferBackup: false, minutesQuotaUntil: null, lastProbeAt: null, lastProbeReason: null };

export function nextQuotaResetMs(now = Date.now()): number {
  const fixed = Number.isFinite(LIVEKIT_QUOTA_RESET_MS) ? LIVEKIT_QUOTA_RESET_MS : 0;
  if (fixed && now < fixed) return fixed;
  const ict = new Date(now + 7 * 3_600_000);
  const year = ict.getUTCFullYear();
  const month = ict.getUTCMonth();
  const thisMonth = Date.UTC(year, month, 1, 0, 0, 0, 0) - 7 * 3_600_000;
  if (now < thisMonth) return thisMonth;
  return Date.UTC(year, month + 1, 1, 0, 0, 0, 0) - 7 * 3_600_000;
}

function normalize(status: Partial<LiveKitLinkStatus> | null | undefined): LiveKitLinkStatus {
  return {
    preferBackup: status?.preferBackup === true || (typeof status?.minutesQuotaUntil === "number" && status.minutesQuotaUntil > Date.now()),
    minutesQuotaUntil: typeof status?.minutesQuotaUntil === "number" ? status.minutesQuotaUntil : null,
    lastProbeAt: typeof status?.lastProbeAt === "number" ? status.lastProbeAt : null,
    lastProbeReason:
      status?.lastProbeReason === "ok" ||
      status?.lastProbeReason === "quota" ||
      status?.lastProbeReason === "error" ||
      status?.lastProbeReason === "not_configured"
        ? status.lastProbeReason
        : null,
  };
}

/** LiveKit stays dormant unless an admin explicitly sets LIVEKIT_ENABLED=1. */
export function liveKitEnabled(): boolean {
  const value = (process.env["LIVEKIT_ENABLED"] ?? "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export function publicLinkView(status: LiveKitLinkStatus, now = Date.now()) {
  if (!liveKitEnabled()) {
    return {
      minutesQuota: false,
      preferBackup: true,
      quotaUntil: null,
      transport: "websocket" as const,
      liveKitEnabled: false,
    };
  }
  const reset = nextQuotaResetMs(now);
  const until = status.minutesQuotaUntil && status.minutesQuotaUntil > now ? status.minutesQuotaUntil : null;
  const preferBackup = status.preferBackup || until != null;
  return {
    minutesQuota: preferBackup,
    preferBackup,
    quotaUntil: until ?? (preferBackup ? reset : null),
    transport: preferBackup ? ("websocket" as const) : ("livekit" as const),
    liveKitEnabled: true,
  };
}

export async function readLinkStatus(): Promise<LiveKitLinkStatus> {
  const stored = await readKvJson(KEY);
  if (stored && typeof stored === "object") {
    memory = normalize(stored as Partial<LiveKitLinkStatus>);
  }
  return { ...memory };
}

async function persist(status: LiveKitLinkStatus): Promise<LiveKitLinkStatus> {
  memory = { ...status };
  await writeKvJson(KEY, memory);
  return { ...memory };
}


export function resetLinkStatusForTests(): void {
  memory = { preferBackup: false, minutesQuotaUntil: null, lastProbeAt: null, lastProbeReason: null };
}

export async function reportMinutesQuota(now = Date.now()): Promise<LiveKitLinkStatus> {
  const current = await readLinkStatus();
  return persist({
    preferBackup: true,
    minutesQuotaUntil: Math.max(current.minutesQuotaUntil ?? 0, nextQuotaResetMs(now)),
    lastProbeAt: current.lastProbeAt,
    lastProbeReason: "quota",
  });
}

export async function reportLiveKitOk(reason: "ok" | null = "ok"): Promise<LiveKitLinkStatus> {
  // Do not auto-return to LiveKit while WebSocket is the permanent primary.
  if (!liveKitEnabled()) {
    const current = await readLinkStatus();
    return persist({
      ...current,
      preferBackup: true,
      lastProbeAt: Date.now(),
      lastProbeReason: reason,
    });
  }
  return persist({ preferBackup: false, minutesQuotaUntil: null, lastProbeAt: Date.now(), lastProbeReason: reason });
}

async function rememberProbeReason(
  reason: "ok" | "quota" | "error" | "not_configured",
): Promise<LiveKitLinkStatus> {
  const current = await readLinkStatus();
  return persist({ ...current, lastProbeAt: current.lastProbeAt ?? Date.now(), lastProbeReason: reason });
}

export function probeIntervalMs(status: Pick<LiveKitLinkStatus, "lastProbeReason">): number {
  if (status.lastProbeReason === "error" || status.lastProbeReason === "not_configured") {
    return PROBE_ERROR_INTERVAL_MS;
  }
  return PROBE_MIN_INTERVAL_MS;
}

export type LiveKitProbeResult = {
  status: LiveKitLinkStatus;
  view: ReturnType<typeof publicLinkView>;
  probed: boolean;
  reason: "already_ok" | "waiting_reset" | "rate_limited" | "ok" | "quota" | "error" | "not_configured";
};

/**
 * Server-side LiveKit usability check. Clients must not probe while preferBackup is set.
 * Does not attempt a connection before the known quota reset, and only clears the flag
 * after a successful signal handshake.
 */
export async function probeLiveKitFromServer(
  config: Pick<EffectiveRadioConfig, "livekitUrl" | "apiKey" | "apiSecret" | "room">,
  now = Date.now(),
): Promise<LiveKitProbeResult> {
  if (!liveKitEnabled()) {
    const current = await readLinkStatus();
    return { status: current, view: publicLinkView(current, now), probed: false, reason: "already_ok" };
  }
  const current = await readLinkStatus();
  const view = () => publicLinkView(memory, Date.now());
  if (!current.preferBackup && (current.minutesQuotaUntil == null || current.minutesQuotaUntil <= now)) {
    return { status: current, view: publicLinkView(current, now), probed: false, reason: "already_ok" };
  }
  const until = current.minutesQuotaUntil ?? 0;
  if (until > now) {
    return { status: current, view: publicLinkView(current, now), probed: false, reason: "waiting_reset" };
  }
  if (current.lastProbeAt && now - current.lastProbeAt < probeIntervalMs(current)) {
    return { status: current, view: publicLinkView(current, now), probed: false, reason: "rate_limited" };
  }
  memory = { ...current, lastProbeAt: now };
  await writeKvJson(KEY, memory);

  if (!config.livekitUrl || !config.apiKey || !config.apiSecret || !config.room) {
    const status = await rememberProbeReason("not_configured");
    return { status, view: publicLinkView(status), probed: false, reason: "not_configured" };
  }

  try {
    const usable = await signalProbe(config);
    if (usable === "ok") {
      const status = await reportLiveKitOk("ok");
      return { status, view: publicLinkView(status), probed: true, reason: "ok" };
    }
    if (usable === "quota") {
      const status = await reportMinutesQuota(now);
      return { status, view: publicLinkView(status), probed: true, reason: "quota" };
    }
    const status = await rememberProbeReason("error");
    return { status, view: publicLinkView(status), probed: true, reason: "error" };
  } catch (error) {
    if (isMinutesQuotaError(error)) {
      const status = await reportMinutesQuota(now);
      return { status, view: publicLinkView(status), probed: true, reason: "quota" };
    }
    const status = await rememberProbeReason("error");
    return { status, view: publicLinkView(status), probed: true, reason: "error" };
  }
}

async function signalProbe(
  config: Pick<EffectiveRadioConfig, "livekitUrl" | "apiKey" | "apiSecret" | "room">,
): Promise<"ok" | "quota" | "error"> {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: PROBE_IDENTITY,
    name: PROBE_IDENTITY,
    ttl: "60s",
  });
  token.addGrant({
    roomJoin: true,
    room: config.room,
    canPublish: false,
    canSubscribe: false,
    canPublishData: false,
  });
  const jwt = await token.toJwt();
  const signal = livekitSignalUrl(config.livekitUrl, jwt);
  if (!signal) return "error";

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (result: "ok" | "quota" | "error") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        /* ignore */
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish("error"), PROBE_TIMEOUT_MS);
    let socket: WebSocket;
    try {
      socket = new WebSocket(signal);
    } catch (error) {
      finish(isMinutesQuotaError(error) ? "quota" : "error");
      return;
    }
    socket.addEventListener("open", () => finish("ok"));
    socket.addEventListener("error", () => finish("error"));
    socket.addEventListener("close", (event) => {
      const reason = `${event.code} ${event.reason ?? ""}`;
      finish(isMinutesQuotaError(reason) || event.code === 429 ? "quota" : "error");
    });
    socket.addEventListener("message", () => finish("ok"));
  });
}

function livekitSignalUrl(livekitUrl: string, jwt: string): string | null {
  try {
    const url = new URL(livekitUrl);
    url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
    url.pathname = url.pathname.replace(/\/$/, "") + "/rtc";
    url.search = "";
    url.searchParams.set("access_token", jwt);
    url.searchParams.set("auto_subscribe", "0");
    url.searchParams.set("sdk", "js");
    url.searchParams.set("protocol", "15");
    return url.toString();
  } catch {
    return null;
  }
}
