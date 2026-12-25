import { canTransmitOverRadio, type RadioConnectionState } from "@/lib/radio-console-state";

export type RadioAccessDenial = "not_configured" | "invalid_callsign" | "invalid_code";

export type RadioAccessDecision =
  { ok: true; identity: string } | { ok: false; error: RadioAccessDenial };

export type RadioTokenError =
  | RadioAccessDenial
  | "invalid_request"
  | "unavailable"
  | "invalid_priority"
  | "banned"
  | "wrong_pin"
  | "rate_limited"
  | "login_required"
  | "pending_approval"
  | "account_rejected"
  | "account_suspended"
  | "profile_incomplete";

// Thai tone marks and vowels are marks (\p{M}), not letters, so they have to be allowed explicitly.
const CALLSIGN_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._-]{0,31}$/u;
const ROOM_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function normalizeCallsign(input: string): string | null {
  const trimmed = input.trim().replace(/\s+/g, " ");
  if (!CALLSIGN_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function normalizeLiveKitUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") return null;
  return url.toString().replace(/\/$/, "");
}

export function normalizeRoomName(input: string | undefined, fallback: string): string | null {
  const room = input?.trim() ? input.trim() : fallback;
  if (!ROOM_PATTERN.test(room)) return null;
  return room;
}

/** Constant-time string compare. Empty strings do not match. */
export function accessCodesMatch(provided: string, expected: string): boolean {
  if (provided.length === 0 || expected.length === 0) return false;
  const encoder = new TextEncoder();
  const left = encoder.encode(provided);
  const right = encoder.encode(expected);
  const length = Math.max(left.length, right.length);
  let mismatch = left.length === right.length ? 0 : 1;
  for (let index = 0; index < length; index += 1) {
    mismatch |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return mismatch === 0;
}

export function evaluateRadioAccess(
  input: { callsign: string; accessCode: string },
  expectedAccessCode: string | undefined,
): RadioAccessDecision {
  if (!expectedAccessCode || expectedAccessCode.trim().length === 0) {
    return { ok: false, error: "not_configured" };
  }
  const identity = normalizeCallsign(input.callsign);
  if (!identity) {
    return { ok: false, error: "invalid_callsign" };
  }
  if (!accessCodesMatch(input.accessCode, expectedAccessCode)) {
    return { ok: false, error: "invalid_code" };
  }
  return { ok: true, identity };
}

export function mapLiveKitConnection(liveKitState: string, powered: boolean): RadioConnectionState {
  if (!powered) return "offline";
  switch (liveKitState) {
    case "connected":
      return "connected";
    case "connecting":
      return "connecting";
    case "reconnecting":
    case "signalReconnecting":
      return "reconnecting";
    default:
      return "offline";
  }
}

/** Mic opens only while PTT is held and the existing radio safety rule allows transmit. */
export function micEnabledForPtt(input: {
  pttHeld: boolean;
  connection: RadioConnectionState;
  powered: boolean;
}): boolean {
  return input.pttHeld && canTransmitOverRadio(input.connection, input.powered);
}

export function radioLoginErrorMessage(error: RadioTokenError): string {
  switch (error) {
    case "invalid_callsign":
      return "ชื่อเรียกใช้ตัวอักษร ตัวเลข ช่องว่าง . _ - ได้ และยาวไม่เกิน 32 ตัว";
    case "invalid_code":
      return "รหัสเข้าเครื่องไม่ถูกต้อง";
    case "invalid_priority":
      return "รหัสสิทธิ์พิเศษไม่ถูกต้อง";
    case "banned":
      return "ชื่อเรียกนี้ถูกระงับ ไม่สามารถเข้าห้องวิทยุได้";
    case "wrong_pin":
      return "รหัสผู้ดูแลไม่ถูกต้อง";
    case "not_configured":
      return "ระบบวิทยุยังไม่ได้ตั้งค่า ผู้ดูแลเปิดหน้าตั้งค่า /setup";
    case "invalid_request":
      return "ข้อมูลเข้าสู่ระบบไม่ถูกต้อง";
    case "unavailable":
      return "เชื่อมต่อเซิร์ฟเวอร์วิทยุไม่สำเร็จ";
    case "rate_limited":
      return "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่";
    case "login_required":
      return "กรุณาเข้าสู่ระบบหรือสมัครสมาชิกใหม่";
    case "pending_approval":
      return "บัญชียังรอผู้ดูแลอนุมัติ";
    case "account_rejected":
      return "บัญชีนี้ถูกปฏิเสธ กรุณาติดต่อผู้ดูแล";
    case "account_suspended":
      return "บัญชีนี้ถูกระงับการใช้งาน";
    case "profile_incomplete":
      return "กรุณากรอกโปรไฟล์ของฉันให้ครบก่อน";
  }
}
