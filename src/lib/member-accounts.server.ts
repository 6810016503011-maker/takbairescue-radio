import { normalizeCallsign } from "@/lib/radio-access";
import { readKvJson, writeKvJson } from "@/lib/radio-repository";
import {
  hashMemberPassword,
  isMemberSessionToken,
  randomMemberToken,
  sha256Base64Url,
  verifyMemberPassword,
  type PasswordDigest,
} from "@/lib/member-password";

export const MEMBER_ACCOUNT_PREFIX = "account:";
export const MEMBER_INDEX_KEY = "account:index";
export const MEMBER_SESSION_PREFIX = "account-session:";
export const MEMBER_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const MEMBER_AVATAR_MAX = 80_000;

export type MemberStatus = "pending" | "approved" | "rejected" | "suspended";

export type MemberAccount = {
  username: string;
  passwordHash: string;
  salt: string;
  iterations: number;
  status: MemberStatus;
  fullName: string;
  radioId: string;
  phone: string;
  avatarDataUrl: string;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  rejectedReason: string | null;
  fcmTokens: string[];
};

export type PublicMember = {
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

export type MemberSessionRecord = {
  username: string;
  expiresAt: number;
};

export type MemberGateError =
  | "login_required"
  | "pending_approval"
  | "account_rejected"
  | "account_suspended"
  | "profile_incomplete";

const memoryAccounts = new Map<string, MemberAccount>();
const memorySessions = new Map<string, MemberSessionRecord>();
let memoryIndex: string[] = [];

export function resetMemberAccountsForTests(): void {
  memoryAccounts.clear();
  memorySessions.clear();
  memoryIndex = [];
}

export function normalizeUsername(input: string): string | null {
  const username = input.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) return null;
  return username;
}

export function normalizeRadioId(input: string): string | null {
  return normalizeCallsign(input);
}

export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const digits = trimmed.replace(/[^\d+]/g, "");
  if (digits.replace(/\D/g, "").length < 8 || digits.length > 20) return null;
  return trimmed.slice(0, 32);
}

export function normalizeFullName(input: string): string | null {
  const name = input.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return null;
  return name;
}

export function profileComplete(account: Pick<MemberAccount, "fullName" | "radioId" | "phone">): boolean {
  return Boolean(account.fullName && account.radioId && account.phone);
}

export function publicMember(account: MemberAccount): PublicMember {
  return {
    username: account.username,
    status: account.status,
    fullName: account.fullName,
    radioId: account.radioId,
    phone: account.phone,
    avatarDataUrl: account.avatarDataUrl,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    approvedAt: account.approvedAt,
    rejectedReason: account.rejectedReason,
    profileComplete: profileComplete(account),
  };
}

export function statusError(status: MemberStatus): MemberGateError | null {
  if (status === "pending") return "pending_approval";
  if (status === "rejected") return "account_rejected";
  if (status === "suspended") return "account_suspended";
  return null;
}

function accountKey(username: string): string {
  return `${MEMBER_ACCOUNT_PREFIX}${username}`;
}

function sessionKey(hash: string): string {
  return `${MEMBER_SESSION_PREFIX}${hash}`;
}

async function readIndex(): Promise<string[]> {
  const stored = await readKvJson(MEMBER_INDEX_KEY);
  const fromKv = Array.isArray(stored)
    ? stored.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  return [...new Set([...memoryIndex, ...fromKv, ...memoryAccounts.keys()])];
}

async function writeIndex(usernames: string[]): Promise<void> {
  memoryIndex = [...new Set(usernames)].sort();
  await writeKvJson(MEMBER_INDEX_KEY, memoryIndex);
}

function parseAccount(username: string, value: unknown): MemberAccount | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<MemberAccount>;
  if (typeof record.passwordHash !== "string" || typeof record.salt !== "string") return null;
  const status: MemberStatus =
    record.status === "approved" || record.status === "rejected" || record.status === "suspended"
      ? record.status
      : "pending";
  return {
    username,
    passwordHash: record.passwordHash,
    salt: record.salt,
    iterations: typeof record.iterations === "number" ? record.iterations : 100_000,
    status,
    fullName: typeof record.fullName === "string" ? record.fullName : "",
    radioId: typeof record.radioId === "string" ? record.radioId : "",
    phone: typeof record.phone === "string" ? record.phone : "",
    avatarDataUrl: typeof record.avatarDataUrl === "string" ? record.avatarDataUrl : "",
    createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
    approvedAt: typeof record.approvedAt === "string" ? record.approvedAt : null,
    approvedBy: typeof record.approvedBy === "string" ? record.approvedBy : null,
    rejectedReason: typeof record.rejectedReason === "string" ? record.rejectedReason : null,
    fcmTokens: Array.isArray(record.fcmTokens)
      ? record.fcmTokens.filter((item): item is string => typeof item === "string" && item.length > 0)
      : [],
  };
}

export async function loadAccount(username: string): Promise<MemberAccount | null> {
  const stored = await readKvJson(accountKey(username));
  if (stored) {
    const parsed = parseAccount(username, stored);
    if (parsed) {
      memoryAccounts.set(username, parsed);
      return parsed;
    }
  }
  return memoryAccounts.get(username) ?? null;
}

export async function saveAccount(account: MemberAccount): Promise<void> {
  memoryAccounts.set(account.username, account);
  await writeKvJson(accountKey(account.username), account);
  const index = await readIndex();
  if (!index.includes(account.username)) await writeIndex([...index, account.username]);
}

export async function listAccounts(): Promise<MemberAccount[]> {
  const ids = await readIndex();
  const rows: MemberAccount[] = [];
  for (const username of ids) {
    const account = await loadAccount(username);
    if (account) rows.push(account);
  }
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function findAccountByRadioId(
  radioId: string,
  exceptUsername?: string,
): Promise<MemberAccount | null> {
  const needle = radioId.trim().toLowerCase();
  if (!needle) return null;
  for (const account of await listAccounts()) {
    if (exceptUsername && account.username === exceptUsername) continue;
    if (account.status === "rejected") continue;
    if (account.radioId.trim().toLowerCase() === needle) return account;
  }
  return null;
}

export async function findAccountByRadioIdAny(radioId: string): Promise<MemberAccount | null> {
  const needle = radioId.trim().toLowerCase();
  if (!needle) return null;
  for (const account of await listAccounts()) {
    if (account.radioId.trim().toLowerCase() === needle) return account;
  }
  return null;
}

export function parseAvatarDataUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(trimmed);
  if (!match) return null;
  const bytes = Uint8Array.from(Buffer.from(match[2] ?? "", "base64"));
  if (bytes.length < 32 || bytes.length > MEMBER_AVATAR_MAX) return null;
  const mime = match[1];
  if (mime === "image/jpeg" && !(bytes[0] === 0xff && bytes[1] === 0xd8)) return null;
  if (mime === "image/webp" && !(bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)) {
    return null;
  }
  return trimmed;
}

export async function createAccount(input: {
  username: string;
  password: string;
  fullName?: string;
  radioId?: string;
  phone?: string;
  avatarDataUrl?: string;
}): Promise<{ ok: true; account: MemberAccount } | { ok: false; error: string; status: number }> {
  const username = normalizeUsername(input.username);
  if (!username) return { ok: false, error: "invalid_username", status: 400 };
  if (input.password.length < 6 || input.password.length > 128) {
    return { ok: false, error: "invalid_password", status: 400 };
  }
  if (await loadAccount(username)) return { ok: false, error: "username_taken", status: 409 };

  let fullName = "";
  let radioId = "";
  let phone = "";
  if (input.fullName || input.radioId || input.phone) {
    const name = normalizeFullName(input.fullName ?? "");
    const radio = normalizeRadioId(input.radioId ?? "");
    const tel = normalizePhone(input.phone ?? "");
    if (!name) return { ok: false, error: "invalid_full_name", status: 400 };
    if (!radio) return { ok: false, error: "invalid_radio_id", status: 400 };
    if (!tel) return { ok: false, error: "invalid_phone", status: 400 };
    if (await findAccountByRadioId(radio)) return { ok: false, error: "radio_id_taken", status: 409 };
    fullName = name;
    radioId = radio;
    phone = tel;
  }

  let avatarDataUrl = "";
  if (input.avatarDataUrl) {
    const parsed = parseAvatarDataUrl(input.avatarDataUrl);
    if (parsed === null) return { ok: false, error: "invalid_avatar", status: 400 };
    avatarDataUrl = parsed;
  }

  const digest = await hashMemberPassword(input.password);
  const now = new Date().toISOString();
  const account: MemberAccount = {
    username,
    passwordHash: digest.hash,
    salt: digest.salt,
    iterations: digest.iterations,
    status: "pending",
    fullName,
    radioId,
    phone,
    avatarDataUrl,
    createdAt: now,
    updatedAt: now,
    approvedAt: null,
    approvedBy: null,
    rejectedReason: null,
    fcmTokens: [],
  };
  await saveAccount(account);
  return { ok: true, account };
}

export async function authenticateMember(
  usernameInput: string,
  password: string,
): Promise<MemberAccount | null> {
  const username = normalizeUsername(usernameInput);
  if (!username || !password) return null;
  const account = await loadAccount(username);
  if (!account) return null;
  const ok = await verifyMemberPassword(password, account.passwordHash, account.salt, account.iterations);
  return ok ? account : null;
}

export async function issueMemberSession(username: string): Promise<string> {
  const token = randomMemberToken();
  const hash = await sha256Base64Url(token);
  const record: MemberSessionRecord = { username, expiresAt: Date.now() + MEMBER_SESSION_TTL_MS };
  memorySessions.set(hash, record);
  await writeKvJson(sessionKey(hash), record, {
    expirationTtl: Math.floor(MEMBER_SESSION_TTL_MS / 1000),
  });
  return token;
}

export async function readMemberSession(token: string): Promise<MemberAccount | null> {
  if (!isMemberSessionToken(token)) return null;
  const hash = await sha256Base64Url(token);
  const stored = (await readKvJson(sessionKey(hash))) as MemberSessionRecord | null;
  const record =
    stored && typeof stored.username === "string" && typeof stored.expiresAt === "number"
      ? stored
      : (memorySessions.get(hash) ?? null);
  if (!record || record.expiresAt <= Date.now()) return null;
  memorySessions.set(hash, record);
  return loadAccount(record.username);
}

export async function dropMemberSession(token: string): Promise<void> {
  if (!token) return;
  const hash = await sha256Base64Url(token);
  memorySessions.delete(hash);
  await writeKvJson(sessionKey(hash), { username: "", expiresAt: 0 });
}

export async function revokeMemberSessions(username: string): Promise<void> {
  for (const [hash, record] of [...memorySessions.entries()]) {
    if (record.username === username) memorySessions.delete(hash);
  }
  // KV sessions expire on their own; in-memory revoke covers the current isolate.
  // Also write a per-user revoke stamp so other isolates reject leftover tokens.
  await writeKvJson(`account-revoke:${username}`, { at: Date.now() });
}

export async function sessionRevoked(account: MemberAccount, token: string): Promise<boolean> {
  const stamp = (await readKvJson(`account-revoke:${account.username}`)) as { at?: number } | null;
  if (!stamp || typeof stamp.at !== "number") return false;
  const hash = await sha256Base64Url(token);
  const stored = (await readKvJson(sessionKey(hash))) as MemberSessionRecord | null;
  const record = stored ?? memorySessions.get(hash) ?? null;
  if (!record) return true;
  // Tokens issued after the revoke stamp remain valid.
  return record.expiresAt - MEMBER_SESSION_TTL_MS < stamp.at;
}

export async function updateAccountProfile(
  account: MemberAccount,
  patch: {
    fullName?: string;
    radioId?: string;
    phone?: string;
    avatarDataUrl?: string | null;
    password?: string;
    currentPassword?: string;
  },
): Promise<{ ok: true; account: MemberAccount } | { ok: false; error: string; status: number }> {
  const next: MemberAccount = { ...account, updatedAt: new Date().toISOString() };
  if (patch.fullName !== undefined) {
    const name = normalizeFullName(patch.fullName);
    if (!name) return { ok: false, error: "invalid_full_name", status: 400 };
    next.fullName = name;
  }
  if (patch.phone !== undefined) {
    const tel = normalizePhone(patch.phone);
    if (!tel) return { ok: false, error: "invalid_phone", status: 400 };
    next.phone = tel;
  }
  if (patch.radioId !== undefined) {
    const radio = normalizeRadioId(patch.radioId);
    if (!radio) return { ok: false, error: "invalid_radio_id", status: 400 };
    if (await findAccountByRadioId(radio, account.username)) {
      return { ok: false, error: "radio_id_taken", status: 409 };
    }
    next.radioId = radio;
  }
  if (patch.avatarDataUrl !== undefined) {
    if (patch.avatarDataUrl === null || patch.avatarDataUrl === "") next.avatarDataUrl = "";
    else {
      const parsed = parseAvatarDataUrl(patch.avatarDataUrl);
      if (parsed === null) return { ok: false, error: "invalid_avatar", status: 400 };
      next.avatarDataUrl = parsed;
    }
  }
  if (patch.password) {
    if (patch.password.length < 6 || patch.password.length > 128) {
      return { ok: false, error: "invalid_password", status: 400 };
    }
    if (patch.currentPassword) {
      const ok = await verifyMemberPassword(
        patch.currentPassword,
        account.passwordHash,
        account.salt,
        account.iterations,
      );
      if (!ok) return { ok: false, error: "wrong_password", status: 401 };
    }
    const digest: PasswordDigest = await hashMemberPassword(patch.password);
    next.passwordHash = digest.hash;
    next.salt = digest.salt;
    next.iterations = digest.iterations;
  }
  await saveAccount(next);
  return { ok: true, account: next };
}

export async function addAccountFcmToken(username: string, token: string): Promise<void> {
  const account = await loadAccount(username);
  const trimmed = token.trim();
  if (!account || !trimmed) return;
  if (account.fcmTokens.includes(trimmed)) return;
  account.fcmTokens = [...account.fcmTokens, trimmed].slice(-8);
  account.updatedAt = new Date().toISOString();
  await saveAccount(account);
}

export async function approveAccount(input: {
  username: string;
  approvedBy: string;
  radioId?: string;
  fullName?: string;
}): Promise<{ ok: true; account: MemberAccount } | { ok: false; error: string; status: number }> {
  const username = normalizeUsername(input.username);
  if (!username) return { ok: false, error: "invalid_username", status: 400 };
  const account = await loadAccount(username);
  if (!account) return { ok: false, error: "not_found", status: 404 };
  if (input.fullName) {
    const name = normalizeFullName(input.fullName);
    if (!name) return { ok: false, error: "invalid_full_name", status: 400 };
    account.fullName = name;
  }
  if (input.radioId) {
    const radio = normalizeRadioId(input.radioId);
    if (!radio) return { ok: false, error: "invalid_radio_id", status: 400 };
    if (await findAccountByRadioId(radio, account.username)) {
      return { ok: false, error: "radio_id_taken", status: 409 };
    }
    account.radioId = radio;
  }
  if (!profileComplete(account)) return { ok: false, error: "profile_incomplete", status: 400 };
  const now = new Date().toISOString();
  account.status = "approved";
  account.approvedAt = now;
  account.approvedBy = input.approvedBy;
  account.rejectedReason = null;
  account.updatedAt = now;
  await saveAccount(account);
  return { ok: true, account };
}

export async function setAccountStatus(input: {
  username: string;
  status: "rejected" | "suspended" | "approved" | "pending";
  reason?: string;
}): Promise<{ ok: true; account: MemberAccount } | { ok: false; error: string; status: number }> {
  const username = normalizeUsername(input.username);
  if (!username) return { ok: false, error: "invalid_username", status: 400 };
  const account = await loadAccount(username);
  if (!account) return { ok: false, error: "not_found", status: 404 };
  account.status = input.status;
  account.rejectedReason = input.reason?.trim() ? input.reason.trim().slice(0, 240) : null;
  account.updatedAt = new Date().toISOString();
  if (input.status !== "approved") {
    await revokeMemberSessions(account.username);
  }
  await saveAccount(account);
  return { ok: true, account };
}

export async function adminResetPassword(
  usernameInput: string,
  password: string,
): Promise<{ ok: true; account: MemberAccount } | { ok: false; error: string; status: number }> {
  const username = normalizeUsername(usernameInput);
  if (!username) return { ok: false, error: "invalid_username", status: 400 };
  if (password.length < 6 || password.length > 128) return { ok: false, error: "invalid_password", status: 400 };
  const account = await loadAccount(username);
  if (!account) return { ok: false, error: "not_found", status: 404 };
  const digest = await hashMemberPassword(password);
  account.passwordHash = digest.hash;
  account.salt = digest.salt;
  account.iterations = digest.iterations;
  account.updatedAt = new Date().toISOString();
  await saveAccount(account);
  await revokeMemberSessions(username);
  return { ok: true, account };
}

export async function gateRadioIdentity(input: {
  identity: string;
  admin: boolean;
}): Promise<{ ok: true } | { ok: false; error: MemberGateError; status: number }> {
  if (input.admin) return { ok: true };
  const lower = input.identity.trim().toLowerCase();
  if (lower === "zello" || lower.startsWith("zello:")) return { ok: true };
  const account = await findAccountByRadioIdAny(input.identity);
  if (!account) return { ok: false, error: "login_required", status: 401 };
  const blocked = statusError(account.status);
  if (blocked) return { ok: false, error: blocked, status: 403 };
  if (!profileComplete(account)) return { ok: false, error: "profile_incomplete", status: 403 };
  return { ok: true };
}

export function memberAuthMessage(error: string): string {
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
      return "รหัสวิทยุใช้ตัวอักษร ตัวเลข ช่องว่าง . _ - ได้ และยาวไม่เกิน 32 ตัว";
    case "invalid_phone":
      return "กรุณากรอกเบอร์โทรศัพท์";
    case "invalid_avatar":
      return "รูปโปรไฟล์ไม่ถูกต้อง";
    case "wrong_password":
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
    default:
      return "ดำเนินการไม่สำเร็จ";
  }
}
