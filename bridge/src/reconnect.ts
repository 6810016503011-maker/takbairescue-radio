export const QUOTA_BACKOFF_MS = 15 * 60 * 1000;
export const NORMAL_MAX_BACKOFF_MS = 30_000;
export const LIVEKIT_IDLE_MS = 90_000;
export const LIVEKIT_POLL_MS = 5_000;

export function errorText(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return error;
  if (error instanceof Error) {
    const cause = "cause" in error ? errorText((error as Error & { cause?: unknown }).cause) : "";
    return `${error.name} ${error.message} ${cause}`.trim();
  }
  return String(error);
}

export function isMinutesQuotaError(error: unknown): boolean {
  return /429|too many requests|minutes limit exceeded|connection minutes/i.test(errorText(error));
}

export function superviseDelayMs(error: unknown, attempt: number): number {
  if (isMinutesQuotaError(error)) return QUOTA_BACKOFF_MS;
  return Math.min(NORMAL_MAX_BACKOFF_MS, 1000 * 2 ** Math.max(0, attempt));
}

export function shouldStayConnected(input: {
  otherIdentities: string[];
  lastNeededAt: number;
  now: number;
  idleMs?: number;
}): { needed: boolean; idle: boolean; stay: boolean } {
  const needed = input.otherIdentities.length > 0;
  const last = input.lastNeededAt || 0;
  const idle = !needed && last > 0 && input.now - last >= (input.idleMs ?? LIVEKIT_IDLE_MS);
  const neverNeeded = !needed && last === 0;
  return { needed, idle: idle || neverNeeded, stay: needed || (!neverNeeded && !idle) };
}

export function httpUrlFromLiveKitUrl(url: string): string {
  return url.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
}

export function otherIdentities(identities: string[], botIdentity: string): string[] {
  const bot = botIdentity.trim().toLowerCase();
  return identities.filter((identity) => identity.trim().toLowerCase() !== bot);
}
