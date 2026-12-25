import { asRecord, isResponse, jsonResponse, methodNotAllowed, readJsonBody } from "@/lib/api-response";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { authorizeAdmin } from "@/lib/radio-admin.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import { getRadioRepository } from "@/lib/radio-repository";
import { sendMemberNoticePushes } from "@/lib/fcm-push.server";
import { listFcmTokens } from "@/lib/fcm-tokens.server";
import {
  addAccountFcmToken,
  adminResetPassword,
  approveAccount,
  authenticateMember,
  createAccount,
  dropMemberSession,
  issueMemberSession,
  listAccounts,
  profileComplete,
  publicMember,
  readMemberSession,
  sessionRevoked,
  setAccountStatus,
  updateAccountProfile,
  type MemberAccount,
} from "@/lib/member-accounts.server";

const AUTH_LIMIT = 20;
const WINDOW_MS = 15 * 60 * 1000;

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return "";
}

export function memberSessionFrom(request: Request, record?: Record<string, unknown> | null): string {
  return (
    (record ? stringField(record, "session") : "") ||
    bearer(request) ||
    (() => {
      try {
        return new URL(request.url).searchParams.get("session") ?? "";
      } catch {
        return "";
      }
    })()
  );
}

export async function currentMemberFromRequest(
  request: Request,
  record?: Record<string, unknown> | null,
): Promise<MemberAccount | null> {
  const session = memberSessionFrom(request, record);
  if (!session) return null;
  const account = await readMemberSession(session);
  if (!account) return null;
  if (await sessionRevoked(account, session)) return null;
  return account;
}

async function notifyAdminsNewMember(account: MemberAccount): Promise<void> {
  const tokens = (await listFcmTokens())
    .filter((row) => row.allowRemoteWake !== false)
    .map((row) => row.token);
  const title = "มีผู้สมัครสมาชิกใหม่รออนุมัติ";
  const body = `${account.fullName || account.username} (${account.radioId || "-"})`;
  await sendMemberNoticePushes({
    tokens,
    type: "member-pending",
    title,
    body,
    username: account.username,
  });
}

async function notifyMemberApproved(account: MemberAccount): Promise<void> {
  await sendMemberNoticePushes({
    tokens: account.fcmTokens,
    type: "member-approved",
    title: "บัญชีได้รับการอนุมัติแล้ว",
    body: "บัญชีของคุณได้รับการอนุมัติแล้ว เข้าใช้งานวิทยุสื่อสารได้ทันที!",
    username: account.username,
  });
}

export async function handleAuthRegister(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const limit = consumeRateLimit(`register:${clientIp(request)}`, AUTH_LIMIT, WINDOW_MS);
  if (!limit.allowed) return jsonResponse({ ok: false, error: "rate_limited" }, 429);
  const payload = await readJsonBody(request, 120_000);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const created = await createAccount({
    username: stringField(record, "username"),
    password: stringField(record, "password"),
    fullName: stringField(record, "fullName"),
    radioId: stringField(record, "radioId"),
    phone: stringField(record, "phone"),
    avatarDataUrl: stringField(record, "avatar") || stringField(record, "avatarDataUrl"),
  });
  if (!created.ok) return jsonResponse({ ok: false, error: created.error }, created.status);
  const fcm = stringField(record, "fcmToken");
  if (fcm) await addAccountFcmToken(created.account.username, fcm);
  const session = await issueMemberSession(created.account.username);
  if (profileComplete(created.account)) {
    try {
      await notifyAdminsNewMember(created.account);
    } catch (error) {
      console.error("admin register push failed", error);
    }
  }
  return jsonResponse({ ok: true, session, user: publicMember(created.account) }, 200);
}

export async function handleAuthLogin(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 8_192);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const account = await authenticateMember(stringField(record, "username"), stringField(record, "password"));
  if (!account) {
    const limit = consumeRateLimit(`login:${clientIp(request)}`, AUTH_LIMIT, WINDOW_MS);
    if (!limit.allowed) return jsonResponse({ ok: false, error: "rate_limited" }, 429);
    return jsonResponse({ ok: false, error: "invalid_credentials" }, 401);
  }
  const fcm = stringField(record, "fcmToken");
  if (fcm) await addAccountFcmToken(account.username, fcm);
  const session = await issueMemberSession(account.username);
  return jsonResponse({ ok: true, session, user: publicMember(account) }, 200);
}

export async function handleAuthMe(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed("GET, POST");
  let record: Record<string, unknown> | null = null;
  if (request.method === "POST") {
    const payload = await readJsonBody(request, 8_192);
    if (isResponse(payload)) return payload;
    record = asRecord(payload);
  }
  const account = await currentMemberFromRequest(request, record);
  if (!account) return jsonResponse({ ok: false, error: "login_required" }, 401);
  return jsonResponse({ ok: true, user: publicMember(account) }, 200);
}

export async function handleAuthProfile(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 120_000);
  if (isResponse(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  const account = await currentMemberFromRequest(request, record);
  if (!account) return jsonResponse({ ok: false, error: "login_required" }, 401);
  const wasComplete = profileComplete(account);
  const updated = await updateAccountProfile(account, {
    ...(typeof record["fullName"] === "string" ? { fullName: record["fullName"] } : {}),
    ...(typeof record["radioId"] === "string" ? { radioId: record["radioId"] } : {}),
    ...(typeof record["phone"] === "string" ? { phone: record["phone"] } : {}),
    ...(record["avatar"] === null || record["avatarDataUrl"] === null
      ? { avatarDataUrl: null }
      : typeof record["avatar"] === "string"
        ? { avatarDataUrl: record["avatar"] }
        : typeof record["avatarDataUrl"] === "string"
          ? { avatarDataUrl: record["avatarDataUrl"] }
          : {}),
    ...(typeof record["password"] === "string" && record["password"]
      ? {
          password: record["password"],
          currentPassword: stringField(record, "currentPassword"),
        }
      : {}),
  });
  if (!updated.ok) return jsonResponse({ ok: false, error: updated.error }, updated.status);
  const fcm = stringField(record, "fcmToken");
  if (fcm) await addAccountFcmToken(updated.account.username, fcm);
  if (!wasComplete && profileComplete(updated.account) && updated.account.status === "pending") {
    try {
      await notifyAdminsNewMember(updated.account);
    } catch (error) {
      console.error("admin register push failed", error);
    }
  }
  return jsonResponse({ ok: true, user: publicMember(updated.account) }, 200);
}

export async function handleAuthLogout(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const payload = await readJsonBody(request, 8_192);
  const record = isResponse(payload) ? null : asRecord(payload);
  const session = memberSessionFrom(request, record);
  await dropMemberSession(session);
  return jsonResponse({ ok: true }, 200);
}

async function requireAdmin(request: Request, record: Record<string, unknown>): Promise<boolean> {
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  return authorizeAdmin({
    pin: stringField(record, "pin") || stringField(record, "adminPin"),
    token: stringField(record, "token") || bearer(request),
    config,
  });
}

export async function handleAdminMembers(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed("GET, POST");
  let record: Record<string, unknown> = {};
  if (request.method === "POST") {
    const payload = await readJsonBody(request, 16_384);
    if (isResponse(payload)) return payload;
    record = asRecord(payload) ?? {};
  } else {
    const url = new URL(request.url);
    record = {
      pin: url.searchParams.get("pin") ?? "",
      token: url.searchParams.get("token") ?? "",
      status: url.searchParams.get("status") ?? "",
    };
  }
  if (!(await requireAdmin(request, record))) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const action = stringField(record, "action") || (request.method === "GET" ? "list" : "");
  if (action === "list" || action === "") {
    const accounts = await listAccounts();
    const filter = stringField(record, "status");
    const rows = accounts
      .filter((account) => {
        if (!filter) return true;
        if (filter === "rejected") return account.status === "rejected" || account.status === "suspended";
        return account.status === filter;
      })
      .map((account) => publicMember(account));
    return jsonResponse(
      {
        ok: true,
        members: rows,
        pendingCount: accounts.filter((account) => account.status === "pending").length,
      },
      200,
    );
  }

  const username = stringField(record, "username");
  if (action === "approve") {
    const radioId = stringField(record, "radioId");
    const fullName = stringField(record, "fullName");
    const approved = await approveAccount({
      username,
      approvedBy: "admin",
      ...(radioId ? { radioId } : {}),
      ...(fullName ? { fullName } : {}),
    });
    if (!approved.ok) return jsonResponse({ ok: false, error: approved.error }, approved.status);
    try {
      await notifyMemberApproved(approved.account);
    } catch (error) {
      console.error("member approve push failed", error);
    }
    return jsonResponse({ ok: true, user: publicMember(approved.account) }, 200);
  }
  if (action === "reject") {
    const rejected = await setAccountStatus({
      username,
      status: "rejected",
      reason: stringField(record, "reason") || stringField(record, "note"),
    });
    if (!rejected.ok) return jsonResponse({ ok: false, error: rejected.error }, rejected.status);
    return jsonResponse({ ok: true, user: publicMember(rejected.account) }, 200);
  }
  if (action === "suspend") {
    const suspended = await setAccountStatus({
      username,
      status: "suspended",
      reason: stringField(record, "reason") || stringField(record, "note"),
    });
    if (!suspended.ok) return jsonResponse({ ok: false, error: suspended.error }, suspended.status);
    return jsonResponse({ ok: true, user: publicMember(suspended.account) }, 200);
  }
  if (action === "unsuspend" || action === "restore") {
    const restored = await setAccountStatus({ username, status: "approved" });
    if (!restored.ok) return jsonResponse({ ok: false, error: restored.error }, restored.status);
    return jsonResponse({ ok: true, user: publicMember(restored.account) }, 200);
  }
  if (action === "reset-password") {
    const password =
      stringField(record, "password") ||
      `Tmp${Math.random().toString(36).slice(2, 8)}${Math.floor(Math.random() * 90 + 10)}`;
    const reset = await adminResetPassword(username, password);
    if (!reset.ok) return jsonResponse({ ok: false, error: reset.error }, reset.status);
    return jsonResponse({ ok: true, user: publicMember(reset.account), temporaryPassword: password }, 200);
  }
  if (action === "update") {
    const { loadAccount } = await import("@/lib/member-accounts.server");
    const account = await loadAccount(username.trim().toLowerCase());
    if (!account) return jsonResponse({ ok: false, error: "not_found" }, 404);
    const updated = await updateAccountProfile(account, {
      ...(typeof record["fullName"] === "string" ? { fullName: record["fullName"] } : {}),
      ...(typeof record["radioId"] === "string" ? { radioId: record["radioId"] } : {}),
      ...(typeof record["phone"] === "string" ? { phone: record["phone"] } : {}),
    });
    if (!updated.ok) return jsonResponse({ ok: false, error: updated.error }, updated.status);
    return jsonResponse({ ok: true, user: publicMember(updated.account) }, 200);
  }
  return jsonResponse({ ok: false, error: "invalid_request" }, 400);
}
