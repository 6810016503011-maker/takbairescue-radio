// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import {
  handleAdminMembers,
  handleAuthLogin,
  handleAuthMe,
  handleAuthProfile,
  handleAuthRegister,
} from "@/lib/member-auth-handlers.server";
import { resetMemberAccountsForTests } from "@/lib/member-accounts.server";
import { hashMemberPassword, verifyMemberPassword } from "@/lib/member-password";
import { handleRadioSession, handleRadioToken } from "@/lib/radio-handlers.server";
import { createMemoryRepository, setRadioRepositoryForTests } from "@/lib/radio-repository";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

const envKeys = [
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "RADIO_ACCESS_CODE",
  "RADIO_PRIORITY_CODE",
  "RADIO_ADMIN_PIN",
  "LIVEKIT_ROOM",
] as const;

const previous: Record<string, string | undefined> = {};

function useEnv() {
  for (const key of envKeys) previous[key] = process.env[key];
  process.env["LIVEKIT_URL"] = "ws://127.0.0.1:7880";
  process.env["LIVEKIT_API_KEY"] = "devkey";
  process.env["LIVEKIT_API_SECRET"] = "unit-test-secret-value";
  process.env["RADIO_ACCESS_CODE"] = "team-code";
  process.env["RADIO_PRIORITY_CODE"] = "priority-code";
  process.env["RADIO_ADMIN_PIN"] = "admin-pin-10";
  process.env["LIVEKIT_ROOM"] = "rescue-takbai";
  setRadioRepositoryForTests(createMemoryRepository());
  resetMemberAccountsForTests();
  resetRateLimitsForTests();
}

afterEach(() => {
  setRadioRepositoryForTests(null);
  resetMemberAccountsForTests();
  resetRateLimitsForTests();
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

describe("member password hashing", () => {
  it("hashes with PBKDF2 and never stores the plaintext password", async () => {
    const digest = await hashMemberPassword("secret-pass");
    expect(digest.hash).not.toContain("secret-pass");
    expect(digest.salt).not.toContain("secret-pass");
    expect(digest.iterations).toBeGreaterThanOrEqual(100_000);
    expect(await verifyMemberPassword("secret-pass", digest.hash, digest.salt, digest.iterations)).toBe(true);
    expect(await verifyMemberPassword("other-pass", digest.hash, digest.salt, digest.iterations)).toBe(false);
  });
});

describe("registration, approval gate, and admin actions", () => {
  it("registers a pending member, blocks radio until approved, then issues a token with radioId", async () => {
    useEnv();
    const registered = await handleAuthRegister(
      new Request("http://radio.test/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          username: "Somchai",
          password: "pass-123",
          fullName: "สมชาย ใจดี",
          radioId: "ตากใบ 01",
          phone: "0811111111",
        }),
      }),
    );
    expect(registered.status).toBe(200);
    const created = (await registered.json()) as {
      session: string;
      user: { username: string; status: string; radioId: string };
    };
    expect(created.user).toMatchObject({ username: "somchai", status: "pending", radioId: "ตากใบ 01" });

    const pendingToken = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: created.session }),
      }),
    );
    expect(pendingToken.status).toBe(403);
    expect(await pendingToken.json()).toEqual({ ok: false, error: "pending_approval" });

    const listed = await handleAdminMembers(
      new Request("http://radio.test/api/admin/members?pin=admin-pin-10"),
    );
    expect(await listed.json()).toMatchObject({ ok: true, pendingCount: 1 });

    const approved = await handleAdminMembers(
      new Request("http://radio.test/api/admin/members", {
        method: "POST",
        body: JSON.stringify({
          action: "approve",
          username: "somchai",
          pin: "admin-pin-10",
          radioId: "ตากใบ 01",
        }),
      }),
    );
    expect(approved.status).toBe(200);

    const token = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: created.session }),
      }),
    );
    expect(token.status).toBe(200);
    expect(await token.json()).toMatchObject({ ok: true, identity: "ตากใบ 01", admin: false });
  });

  it("rejects duplicate username and radioId, and lets admin PIN still open the radio", async () => {
    useEnv();
    const first = {
      username: "niran",
      password: "pass-123",
      fullName: "นิรันดร์",
      radioId: "ตากใบ 02",
      phone: "0822222222",
    };
    expect(
      (
        await handleAuthRegister(
          new Request("http://radio.test/api/auth/register", {
            method: "POST",
            body: JSON.stringify(first),
          }),
        )
      ).status,
    ).toBe(200);
    const dupUser = await handleAuthRegister(
      new Request("http://radio.test/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ ...first, radioId: "ตากใบ 03" }),
      }),
    );
    expect(dupUser.status).toBe(409);
    expect(await dupUser.json()).toMatchObject({ error: "username_taken" });
    const dupRadio = await handleAuthRegister(
      new Request("http://radio.test/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ ...first, username: "niran2" }),
      }),
    );
    expect(dupRadio.status).toBe(409);
    expect(await dupRadio.json()).toMatchObject({ error: "radio_id_taken" });

    const oldLogin = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign: "unit-1", accessCode: "team-code" }),
      }),
    );
    expect(oldLogin.status).toBe(401);
    expect(await oldLogin.json()).toEqual({ ok: false, error: "login_required" });

    const admin = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign: "boss", accessCode: "admin-pin-10", asAdmin: true }),
      }),
    );
    expect(admin.status).toBe(200);
    expect(await admin.json()).toMatchObject({ admin: true, identity: "boss" });

    const priorityAsAdmin = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign: "boss", accessCode: "priority-code", asAdmin: true }),
      }),
    );
    expect(priorityAsAdmin.status).toBe(200);
  });

  it("lets a pending member finish โปรไฟล์ของฉัน, then admin reject/reset/suspend", async () => {
    useEnv();
    const registered = await handleAuthRegister(
      new Request("http://radio.test/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ username: "malee", password: "pass-123" }),
      }),
    );
    const created = (await registered.json()) as { session: string; user: { profileComplete: boolean } };
    expect(created.user.profileComplete).toBe(false);

    const profile = await handleAuthProfile(
      new Request("http://radio.test/api/auth/profile", {
        method: "POST",
        body: JSON.stringify({
          session: created.session,
          fullName: "มาลี รักษ์ดี",
          radioId: "ตากใบ 07",
          phone: "0833333333",
        }),
      }),
    );
    expect(profile.status).toBe(200);
    expect(await profile.json()).toMatchObject({
      user: { fullName: "มาลี รักษ์ดี", radioId: "ตากใบ 07", status: "pending", profileComplete: true },
    });

    const me = await handleAuthMe(
      new Request("http://radio.test/api/auth/me", {
        headers: { authorization: `Bearer ${created.session}` },
      }),
    );
    expect(await me.json()).toMatchObject({ user: { username: "malee" } });

    const rejected = await handleAdminMembers(
      new Request("http://radio.test/api/admin/members", {
        method: "POST",
        body: JSON.stringify({ action: "reject", username: "malee", pin: "priority-code", reason: "ไม่ครบ" }),
      }),
    );
    expect(rejected.status).toBe(200);
    const afterReject = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: created.session }),
      }),
    );
    expect(afterReject.status).toBe(401);

    const loginRejected = await handleAuthLogin(
      new Request("http://radio.test/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "malee", password: "pass-123" }),
      }),
    );
    expect(await loginRejected.json()).toMatchObject({ user: { status: "rejected" } });

    await handleAdminMembers(
      new Request("http://radio.test/api/admin/members", {
        method: "POST",
        body: JSON.stringify({ action: "approve", username: "malee", pin: "admin-pin-10" }),
      }),
    );
    const reset = await handleAdminMembers(
      new Request("http://radio.test/api/admin/members", {
        method: "POST",
        body: JSON.stringify({
          action: "reset-password",
          username: "malee",
          pin: "admin-pin-10",
          password: "temp-999",
        }),
      }),
    );
    expect(await reset.json()).toMatchObject({ ok: true, temporaryPassword: "temp-999" });
    const oldPass = await handleAuthLogin(
      new Request("http://radio.test/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "malee", password: "pass-123" }),
      }),
    );
    expect(oldPass.status).toBe(401);
    const newPass = await handleAuthLogin(
      new Request("http://radio.test/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "malee", password: "temp-999" }),
      }),
    );
    const logged = (await newPass.json()) as { session: string };
    const radio = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: logged.session }),
      }),
    );
    expect(radio.status).toBe(200);

    await handleAdminMembers(
      new Request("http://radio.test/api/admin/members", {
        method: "POST",
        body: JSON.stringify({ action: "suspend", username: "malee", pin: "admin-pin-10" }),
      }),
    );
    const suspended = await handleRadioSession(
      new Request("http://radio.test/api/radio-session", {
        method: "POST",
        body: JSON.stringify({ session: logged.session }),
      }),
    );
    expect(suspended.status).toBe(401);
  });
});
