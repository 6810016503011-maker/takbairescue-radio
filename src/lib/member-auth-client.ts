export type MemberStatus = "pending" | "approved" | "rejected" | "suspended";

export type MemberUser = {
  username: string;
  status: MemberStatus;
  fullName: string;
  radioId: string;
  phone: string;
  avatarDataUrl: string;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  rejectedReason: string | null;
  profileComplete: boolean;
};

const MEMBER_SESSION_KEY = "rescue-radio-member-session";
const ADMIN_PIN_KEY = "rescue-radio-admin-pin";

export function rememberMemberSession(session: string): void {
  if (typeof localStorage !== "undefined") localStorage.setItem(MEMBER_SESSION_KEY, session);
}

export function readMemberSession(): string {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(MEMBER_SESSION_KEY) ?? "";
}

export function forgetMemberSession(): void {
  if (typeof localStorage !== "undefined") localStorage.removeItem(MEMBER_SESSION_KEY);
}

export function rememberAdminPin(pin: string): void {
  if (typeof sessionStorage !== "undefined") sessionStorage.setItem(ADMIN_PIN_KEY, pin);
}

export function readAdminPin(): string {
  if (typeof sessionStorage === "undefined") return "";
  return sessionStorage.getItem(ADMIN_PIN_KEY) ?? "";
}

export function forgetAdminPin(): void {
  if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(ADMIN_PIN_KEY);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

export async function registerMember(input: {
  username: string;
  password: string;
}): Promise<{ ok: true; session: string; user: MemberUser } | { ok: false; error: string }> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await readJson(response);
  if (!response.ok || body["ok"] !== true || typeof body["session"] !== "string") {
    return { ok: false, error: String(body["error"] ?? "unavailable") };
  }
  rememberMemberSession(body["session"]);
  return { ok: true, session: body["session"], user: body["user"] as MemberUser };
}

export async function loginMember(input: {
  username: string;
  password: string;
}): Promise<{ ok: true; session: string; user: MemberUser } | { ok: false; error: string }> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await readJson(response);
  if (!response.ok || body["ok"] !== true || typeof body["session"] !== "string") {
    return { ok: false, error: String(body["error"] ?? "unavailable") };
  }
  rememberMemberSession(body["session"]);
  return { ok: true, session: body["session"], user: body["user"] as MemberUser };
}

export async function fetchMemberMe(session = readMemberSession()): Promise<MemberUser | null> {
  if (!session) return null;
  const response = await fetch("/api/auth/me", {
    headers: { accept: "application/json", authorization: `Bearer ${session}` },
  });
  const body = await readJson(response);
  if (!response.ok || body["ok"] !== true) return null;
  return body["user"] as MemberUser;
}

export async function saveMemberProfile(
  patch: Record<string, unknown>,
  session = readMemberSession(),
): Promise<{ ok: true; user: MemberUser } | { ok: false; error: string }> {
  const response = await fetch("/api/auth/profile", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${session}`,
    },
    body: JSON.stringify({ session, ...patch }),
  });
  const body = await readJson(response);
  if (!response.ok || body["ok"] !== true) return { ok: false, error: String(body["error"] ?? "unavailable") };
  return { ok: true, user: body["user"] as MemberUser };
}

export async function logoutMember(session = readMemberSession()): Promise<void> {
  if (session) {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session}` },
      body: JSON.stringify({ session }),
    }).catch(() => undefined);
  }
  forgetMemberSession();
}

export async function requestMemberRadioToken(
  session = readMemberSession(),
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string; status: number }> {
  const response = await fetch("/api/radio-token", {
    method: "POST",
    credentials: "include",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ session }),
  });
  const body = await readJson(response);
  if (!response.ok || body["ok"] !== true) {
    return { ok: false, error: String(body["error"] ?? "unavailable"), status: response.status };
  }
  return { ok: true, body };
}

export function memberErrorMessage(error: string): string {
  switch (error) {
    case "invalid_username":
      return "ชื่อผู้ใช้ใช้ a-z 0-9 . _ - ได้ ยาว 3–32 ตัว";
    case "invalid_password":
      return "รหัสผ่านต้องยาวอย่างน้อย 6 ตัว";
    case "username_taken":
      return "ชื่อผู้ใช้นี้มีผู้ใช้แล้ว";
    case "radio_id_taken":
      return "รหัสวิทยุนี้มีผู้ใช้แล้ว";
    case "invalid_full_name":
      return "กรุณากรอกชื่อ-นามสกุล";
    case "invalid_radio_id":
      return "รหัสวิทยุไม่ถูกต้อง";
    case "invalid_phone":
      return "กรุณากรอกเบอร์โทรศัพท์";
    case "invalid_credentials":
      return "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง";
    case "pending_approval":
      return "บัญชียังรอผู้ดูแลอนุมัติ";
    case "account_rejected":
      return "บัญชีนี้ถูกปฏิเสธ กรุณาติดต่อผู้ดูแล";
    case "account_suspended":
      return "บัญชีนี้ถูกระงับการใช้งาน";
    case "profile_incomplete":
      return "กรุณากรอกโปรไฟล์ของฉันให้ครบก่อน";
    case "login_required":
      return "กรุณาเข้าสู่ระบบหรือสมัครสมาชิกใหม่";
    case "wrong_pin":
      return "รหัสผู้ดูแลไม่ถูกต้อง";
    default:
      return "ดำเนินการไม่สำเร็จ กรุณาลองใหม่";
  }
}
