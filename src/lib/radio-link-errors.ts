export const CONNECT_FAILED = "เชื่อมต่อระบบวิทยุไม่สำเร็จ";
export const LINK_LOST = "การเชื่อมต่อวิทยุขาด";
export const MINUTES_QUOTA_MESSAGE =
  "โควตาเสียงหลักของเดือนนี้เต็มแล้ว ระบบจะใช้ได้อีกครั้งวันที่ 1 ของเดือนหน้า";
export const RECONNECTING_MESSAGE = "กำลังเชื่อมต่อวิทยุใหม่...";

export const QUOTA_BACKOFF_MS = 15 * 60 * 1000;
export const NORMAL_MAX_BACKOFF_MS = 30_000;

export function errorText(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return error;
  if (error instanceof Error) {
    const cause = "cause" in error ? errorText((error as Error & { cause?: unknown }).cause) : "";
    return `${error.name} ${error.message} ${cause}`.trim();
  }
  if (typeof error === "object") {
    const record = error as Record<string, unknown>;
    return [record["message"], record["reason"], record["code"], record["status"], record["error"]]
      .map((value) => (value == null ? "" : String(value)))
      .join(" ");
  }
  return String(error);
}

export function isMinutesQuotaError(error: unknown): boolean {
  return /429|too many requests|minutes limit exceeded|connection minutes/i.test(errorText(error));
}

export function connectErrorMessage(error?: unknown): string {
  return isMinutesQuotaError(error) ? MINUTES_QUOTA_MESSAGE : CONNECT_FAILED;
}

export function disconnectErrorMessage(error?: unknown): string {
  return isMinutesQuotaError(error) ? MINUTES_QUOTA_MESSAGE : LINK_LOST;
}

export function reconnectDelayMs(attempt: number, error?: unknown): number {
  if (isMinutesQuotaError(error)) return QUOTA_BACKOFF_MS;
  const exp = Math.min(5, Math.max(0, attempt));
  return Math.min(NORMAL_MAX_BACKOFF_MS, 1000 * 2 ** exp);
}

/** Seconds until a LiveKit JWT expires; 0 if the token cannot be read. */
export function jwtSecondsLeft(token: string, nowSeconds = Math.floor(Date.now() / 1000)): number {
  try {
    const part = token.split(".")[1];
    if (!part) return 0;
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    return Math.max(0, Math.floor((payload.exp ?? 0) - nowSeconds));
  } catch {
    return 0;
  }
}

export const RADIO_UNUSABLE_MESSAGE = "ยังเชื่อมต่อวิทยุไม่ได้ กำลังลองใหม่...";

export function isQuotaStatusMessage(message: string | null | undefined): boolean {
  return Boolean(message && message.includes("โควตา"));
}

/** Normal users should not see quota / transport diagnostics while any path works. */
export function userFacingStatusMessage(input: {
  isAdmin: boolean;
  linkUp: boolean;
  statusMessage: string | null | undefined;
}): string | null {
  const message = input.statusMessage ?? null;
  if (input.linkUp) return input.isAdmin ? message : null;
  if (input.isAdmin) return message ?? RADIO_UNUSABLE_MESSAGE;
  if (message && !isQuotaStatusMessage(message)) return message;
  return RADIO_UNUSABLE_MESSAGE;
}

export function isFatalAuthError(error: string | undefined): boolean {
  return (
    error === "banned" ||
    error === "unauthorized" ||
    error === "invalid_request" ||
    error === "login_required" ||
    error === "pending_approval" ||
    error === "account_rejected" ||
    error === "account_suspended"
  );
}
