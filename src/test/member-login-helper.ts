import { expect } from "vitest";

import { handleAdminMembers, handleAuthLogin, handleAuthRegister } from "@/lib/member-auth-handlers.server";
import { handleRadioToken } from "@/lib/radio-handlers.server";

export function usernameFromCallsign(callsign: string): string {
  const ascii = callsign
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 32);
  let hash = 0;
  for (const char of callsign) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `u${hash.toString(16).padStart(6, "0")}`.slice(0, 32);
}

export async function registerAndApprove(input: {
  callsign: string;
  username?: string;
  password?: string;
  pin?: string;
}): Promise<{ session: string; username: string; radioId: string }> {
  const username = input.username ?? usernameFromCallsign(input.callsign);
  const password = input.password ?? "member-pass";
  const registered = await handleAuthRegister(
    new Request("http://radio.test/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username,
        password,
        fullName: `สมาชิก ${input.callsign}`,
        radioId: input.callsign,
        phone: "0812345678",
      }),
    }),
  );
  if (registered.status === 409) {
    const login = await handleAuthLogin(
      new Request("http://radio.test/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      }),
    );
    const body = (await login.json()) as { session?: string };
    expect(body.session).toBeTruthy();
    return { session: body.session!, username, radioId: input.callsign };
  }
  expect(registered.status).toBe(200);
  const created = (await registered.json()) as { session: string };
  const approved = await handleAdminMembers(
    new Request("http://radio.test/api/admin/members", {
      method: "POST",
      body: JSON.stringify({
        action: "approve",
        username,
        pin: input.pin ?? "admin-pin-10",
      }),
    }),
  );
  expect(approved.status).toBe(200);
  return { session: created.session, username, radioId: input.callsign };
}

export async function loginApprovedMember(callsign: string, asAdmin = false): Promise<{
  token: string;
  session: string;
  identity: string;
}> {
  if (asAdmin) {
    const response = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign, accessCode: "admin-pin-10", asAdmin: true }),
      }),
    );
    const body = (await response.json()) as { token?: string; session?: string; identity?: string };
    expect(body.token).toBeTruthy();
    return { token: body.token!, session: body.session ?? "", identity: body.identity ?? callsign };
  }
  const member = await registerAndApprove({ callsign });
  const response = await handleRadioToken(
    new Request("http://radio.test/api/radio-token", {
      method: "POST",
      body: JSON.stringify({ session: member.session }),
    }),
  );
  const body = (await response.json()) as { token?: string; session?: string; identity?: string };
  expect(body.token).toBeTruthy();
  return { token: body.token!, session: body.session ?? member.session, identity: body.identity ?? callsign };
}
