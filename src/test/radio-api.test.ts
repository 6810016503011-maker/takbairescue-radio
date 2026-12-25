// @vitest-environment node
import { TokenVerifier } from "livekit-server-sdk";
import { afterEach, describe, expect, it } from "vitest";

import { signBackupTicket, verifyBackupTicket } from "@/lib/backup-ticket.server";
import { decideServerFloor, chooseFloorHolder, localMayTransmit } from "@/lib/floor-control";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { setRoomGatewayForTests } from "@/lib/radio-admin.server";
import { MIN_ADMIN_PIN_LENGTH } from "@/lib/radio-types";
import {
  handleBackupTicket,
  handleRadioAdmin,
  handleRadioFloor,
  handleRadioSession,
  handleRadioSetup,
  handleRadioToken,
  rejectMethod,
} from "@/lib/radio-handlers.server";
import { createMemoryRepository, setRadioRepositoryForTests } from "@/lib/radio-repository";
import { hashSecret, verifySecret } from "@/lib/secret-hash";
import { stepVox, idleVox } from "@/lib/vox";
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "@/lib/security-headers";

const envKeys = [
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "RADIO_ACCESS_CODE",
  "RADIO_PRIORITY_CODE",
  "RADIO_ADMIN_PIN",
  "LIVEKIT_ROOM",
  "BACKUP_WS_SECRET",
  "BACKUP_WS_URL",
  "ZELLO_BRIDGE_URL",
] as const;

describe("secret hashing", () => {
  it("stores a hash that is not the original code", () => {
    const stored = hashSecret("team-code-2569");
    expect(stored.hash).not.toContain("team-code-2569");
    expect(stored.salt).not.toContain("team-code-2569");
    expect(verifySecret("team-code-2569", stored.hash, stored.salt)).toBe(true);
    expect(verifySecret("team-code-2568", stored.hash, stored.salt)).toBe(false);
    expect(verifySecret("", stored.hash, stored.salt)).toBe(false);
  });
});

describe("floor control", () => {
  it("lets one regular talker hold the floor and lets priority break in", () => {
    expect(
      chooseFloorHolder([
        { identity: "b", role: "regular" },
        { identity: "a", role: "regular" },
      ]),
    ).toBe("a");
    expect(
      chooseFloorHolder([
        { identity: "a", role: "regular" },
        { identity: "z", role: "priority" },
      ]),
    ).toBe("z");
    expect(
      localMayTransmit({
        pttHeld: true,
        connection: "connected",
        powered: true,
        localIdentity: "unit-2",
        localRole: "regular",
        localMicLive: false,
        remoteTransmitters: [{ identity: "unit-1", role: "regular" }],
      }),
    ).toBe(false);
    expect(
      localMayTransmit({
        pttHeld: true,
        connection: "connected",
        powered: true,
        localIdentity: "lead",
        localRole: "priority",
        localMicLive: false,
        remoteTransmitters: [{ identity: "unit-1", role: "regular" }],
      }),
    ).toBe(true);
  });

  it("refuses a regular floor grab while someone else is holding it", () => {
    const denied = decideServerFloor({
      identity: "unit-2",
      role: "regular",
      current: { identity: "unit-1", at: 1_000 },
      now: 2_000,
    });
    expect(denied).toEqual({ ok: false, error: "busy", holder: "unit-1" });
    const taken = decideServerFloor({
      identity: "lead",
      role: "priority",
      current: { identity: "unit-1", at: 1_000 },
      now: 2_000,
    });
    expect(taken).toEqual({ ok: true, holder: "lead" });
  });
});

describe("vox gate", () => {
  it("opens only after the voice stays above the threshold", () => {
    const waiting = stepVox(idleVox(), {
      now: 0,
      level: 0.2,
      threshold: 0.06,
      activationMs: 200,
      deactivationMs: 800,
      canTransmit: true,
    });
    expect(waiting.transmitting).toBe(false);
    const open = stepVox(waiting, {
      now: 200,
      level: 0.2,
      threshold: 0.06,
      activationMs: 200,
      deactivationMs: 800,
      canTransmit: true,
    });
    expect(open.transmitting).toBe(true);
  });
});

describe("api methods and radio session", () => {
  const previous: Record<string, string | undefined> = {};

  afterEach(() => {
    setRadioRepositoryForTests(null);
    setRoomGatewayForTests(null);
    resetRateLimitsForTests();
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  function useEnv() {
    for (const key of envKeys) previous[key] = process.env[key];
    process.env["LIVEKIT_URL"] = "ws://127.0.0.1:7880";
    process.env["LIVEKIT_API_KEY"] = "devkey";
    process.env["LIVEKIT_API_SECRET"] = "unit-test-secret-value";
    process.env["RADIO_ACCESS_CODE"] = "team-code";
    process.env["RADIO_PRIORITY_CODE"] = "priority-code";
    process.env["RADIO_ADMIN_PIN"] = "admin-pin-10";
    process.env["LIVEKIT_ROOM"] = "rescue-takbai";
    process.env["BACKUP_WS_SECRET"] = "backup-secret";
    process.env["BACKUP_WS_URL"] = "wss://backup.example.test";
    process.env["ZELLO_BRIDGE_URL"] = "https://zello.example.test";
    setRadioRepositoryForTests(createMemoryRepository());
  }

  it("returns JSON 405 for GET on write-only radio routes", async () => {
    for (const handler of [
      handleRadioToken,
      handleRadioSession,
      handleRadioAdmin,
      handleRadioFloor,
      handleBackupTicket,
    ]) {
      const response = await handler(new Request("http://radio.test/api", { method: "GET" }));
      expect(response.status).toBe(405);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.json()).toEqual({ ok: false, error: "method_not_allowed" });
    }
    const generic = rejectMethod("POST");
    expect(generic.status).toBe(405);
  });

  it("locks setup when LiveKit env vars exist and still answers GET without secrets", async () => {
    useEnv();
    const status = await handleRadioSetup(new Request("http://radio.test/api/radio-setup"));
    const body = (await status.json()) as {
      fromEnv: boolean;
      configured: boolean;
      backupUrl: string;
    };
    expect(body.fromEnv).toBe(true);
    expect(body.configured).toBe(true);
    expect(body.backupUrl).toBe("wss://backup.example.test");
    expect(JSON.stringify(body)).not.toContain("unit-test-secret-value");
    expect(JSON.stringify(body)).not.toContain("team-code");

    const saved = await handleRadioSetup(
      new Request("http://radio.test/api/radio-setup", {
        method: "POST",
        body: JSON.stringify({
          livekitUrl: "wss://other.livekit.cloud",
          apiKey: "newkey",
          apiSecret: "new-secret-value",
          accessCode: "another-code",
          adminPin: "long-admin-pin",
        }),
      }),
    );
    expect(saved.status).toBe(403);
    expect(await saved.json()).toEqual({ ok: false, error: "env_locked" });
  });

  it("requires a 10 character admin code when setup is not env-locked", async () => {
    for (const key of envKeys) previous[key] = process.env[key];
    for (const key of envKeys) delete process.env[key];
    setRadioRepositoryForTests(createMemoryRepository());
    expect(MIN_ADMIN_PIN_LENGTH).toBeGreaterThanOrEqual(10);
    const weak = await handleRadioSetup(
      new Request("http://radio.test/api/radio-setup", {
        method: "POST",
        body: JSON.stringify({
          livekitUrl: "https://rescue.livekit.cloud",
          apiKey: "api_key",
          apiSecret: "long-secret",
          accessCode: "team-code",
          adminPin: "short",
        }),
      }),
    );
    expect(weak.status).toBe(400);
    expect(await weak.json()).toEqual({ ok: false, error: "invalid_pin" });

    const saved = await handleRadioSetup(
      new Request("http://radio.test/api/radio-setup", {
        method: "POST",
        body: JSON.stringify({
          livekitUrl: "https://rescue.livekit.cloud",
          apiKey: "api_key",
          apiSecret: "long-secret",
          accessCode: "team-code",
          priorityCode: "priority-code",
          room: "rescue-takbai",
          adminPin: "long-admin-pin",
        }),
      }),
    );
    expect(saved.status).toBe(200);
    const again = await handleRadioSetup(new Request("http://radio.test/api/radio-setup"));
    const view = (await again.json()) as {
      fromEnv: boolean;
      configured: boolean;
      needsPin: boolean;
      livekitHost: string;
    };
    expect(view).toMatchObject({
      fromEnv: false,
      configured: true,
      needsPin: true,
      livekitHost: "rescue.livekit.cloud",
    });
    expect(JSON.stringify(view)).not.toContain("long-secret");
    expect(JSON.stringify(view)).not.toContain("long-admin-pin");
  });

  it("issues a session cookie, accepts a personal code, and records priority break-in", async () => {
    useEnv();
    const repository = createMemoryRepository();
    setRadioRepositoryForTests(repository);
    await repository.update((state) => {
      state.personal["หน่วย 1"] = hashSecret("personal-code");
    });

    const { loginApprovedMember } = await import("./member-login-helper");
    const member = await loginApprovedMember("หน่วย 1");
    const personal = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: member.session }),
      }),
    );
    expect(personal.status).toBe(200);
    const personalBody = (await personal.json()) as {
      role: string;
      admin: boolean;
      token: string;
      session: string;
    };
    expect(personalBody.role).toBe("regular");
    expect(personalBody.admin).toBe(false);
    expect(personal.headers.get("set-cookie")).toContain("HttpOnly");
    expect(personal.headers.get("set-cookie")).not.toContain("personal-code");
    const claims = await new TokenVerifier("devkey", "unit-test-secret-value").verify(
      personalBody.token,
    );
    expect(claims.attributes?.["radioRole"]).toBe("regular");

    const priority = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({
          callsign: "lead",
          accessCode: "priority-code",
          asAdmin: true,
        }),
      }),
    );
    const priorityBody = (await priority.json()) as {
      ok: boolean;
      role: string;
      token: string;
      identity: string;
      session: string;
    };
    expect(priorityBody.role).toBe("priority");
    const floor = await handleRadioFloor(
      new Request("http://radio.test/api/radio-floor", {
        method: "POST",
        body: JSON.stringify({ token: priorityBody.token, identity: priorityBody.identity }),
      }),
    );
    expect(await floor.json()).toMatchObject({ ok: true, holder: "lead" });

    const restored = await handleRadioSession(
      new Request("http://radio.test/api/radio-session", {
        method: "POST",
        headers: { cookie: personal.headers.get("set-cookie")?.split(";")[0] ?? "" },
        body: JSON.stringify({}),
      }),
    );
    expect(restored.status).toBe(200);
    expect((await restored.json()) as { identity: string }).toMatchObject({ identity: "หน่วย 1" });

    const ticket = await handleBackupTicket(
      new Request("http://radio.test/api/backup-ticket", {
        method: "POST",
        body: JSON.stringify({ token: priorityBody.token }),
      }),
    );
    const ticketBody = (await ticket.json()) as { ticket: string };
    const parsed = verifyBackupTicket("backup-secret", ticketBody.ticket);
    expect(parsed?.sub).toBe("lead");
    expect(parsed?.room).toBe("rescue-takbai-backup");
    expect(signBackupTicket("backup-secret", parsed!)).toBe(ticketBody.ticket);
  });

  it("lets an admin suspend a callsign and refuses that callsign next login", async () => {
    useEnv();
    setRoomGatewayForTests({
      async list() {
        return [{ identity: "unit-1", speaking: true }];
      },
      async remove() {
        return "removed";
      },
    });
    const { registerAndApprove } = await import("./member-login-helper");
    const unitMember = await registerAndApprove({ callsign: "unit-1" });
    const login = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign: "boss", accessCode: "admin-pin-10", asAdmin: true }),
      }),
    );
    const admin = (await login.json()) as { token: string; admin: boolean; role: string };
    expect(admin.admin).toBe(true);
    expect(admin.role).toBe("priority");

    const banned = await handleRadioAdmin(
      new Request("http://radio.test/api/radio-admin", {
        method: "POST",
        body: JSON.stringify({ action: "ban", token: admin.token, callsign: "unit-1" }),
      }),
    );
    expect(await banned.json()).toMatchObject({ ok: true, banned: ["unit-1"] });

    const kicked = await handleRadioAdmin(
      new Request("http://radio.test/api/radio-admin", {
        method: "POST",
        body: JSON.stringify({ action: "kick", token: admin.token, callsign: "unit-1" }),
      }),
    );
    expect(kicked.status).toBe(200);

    const roster = await handleRadioAdmin(
      new Request("http://radio.test/api/radio-admin", {
        method: "POST",
        body: JSON.stringify({ action: "roster", token: admin.token }),
      }),
    );
    expect(await roster.json()).toMatchObject({
      ok: true,
      roster: [{ identity: "unit-1", speaking: true }],
    });

    const denied = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: unitMember.session }),
      }),
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ ok: false, error: "banned" });
  });

  it("lets an admin send a radio power command that devices can read back (native app only)", async () => {
    useEnv();
    const sent: Array<{ topic: string; identities: string[]; payload: string }> = [];
    setRoomGatewayForTests({
      async list() {
        return [];
      },
      async remove() {
        return "removed";
      },
      async sendData(_room, payload, topic, identities) {
        sent.push({ topic, identities, payload: new TextDecoder().decode(payload) });
        return true;
      },
    });
    const post = (body: unknown) =>
      handleRadioAdmin(
        new Request("http://radio.test/api/radio-admin", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
    const adminLogin = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign: "boss", accessCode: "admin-pin-10", asAdmin: true }),
      }),
    );
    const admin = (await adminLogin.json()) as { token: string };
    const { loginApprovedMember } = await import("./member-login-helper");
    const unitMember = await loginApprovedMember("unit-1");
    const unitLogin = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: unitMember.session }),
      }),
    );
    const unit = (await unitLogin.json()) as { token: string; session: string; control: unknown };
    expect(unit.control).toBeNull();

    expect(await (await post({ action: "control", token: unit.token })).json()).toEqual({
      ok: true,
      control: null,
    });
    const refused = await post({
      action: "radio-power",
      token: unit.token,
      callsign: "unit-1",
      enabled: false,
    });
    expect(refused.status).toBe(401);

    const off = await post({
      action: "radio-power",
      token: admin.token,
      callsign: "unit-1",
      enabled: false,
    });
    const offBody = (await off.json()) as { ok: boolean; id: string; delivered: boolean };
    expect(offBody).toMatchObject({ ok: true, power: "off", target: "unit-1", delivered: true });
    expect(sent[0]).toMatchObject({ topic: "control", identities: ["unit-1"] });
    expect(JSON.parse(sent[0]!.payload)).toMatchObject({ t: "power", on: false, id: offBody.id });

    const read = (await (await post({ action: "control", token: unit.token })).json()) as {
      control: { power: string; id: string };
    };
    expect(read.control).toMatchObject({ power: "off", id: offBody.id });

    const restored = await handleRadioSession(
      new Request("http://radio.test/api/radio-session", {
        method: "POST",
        body: JSON.stringify({ session: unit.session }),
      }),
    );
    expect(((await restored.json()) as { control: { id: string } }).control.id).toBe(offBody.id);

    const otherMember = await loginApprovedMember("unit-2");
    const otherLogin = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ session: otherMember.session }),
      }),
    );
    const other = (await otherLogin.json()) as { token: string };
    expect(await (await post({ action: "control", token: other.token })).json()).toEqual({
      ok: true,
      control: null,
    });

    await post({ action: "radio-power", token: admin.token, callsign: "*", enabled: true });
    expect(sent[1]).toMatchObject({ topic: "control", identities: [] });
    const after = (await (await post({ action: "control", token: unit.token })).json()) as {
      control: { power: string };
    };
    expect(after.control.power).toBe("on");
    const otherAfter = (await (await post({ action: "control", token: other.token })).json()) as {
      control: { power: string };
    };
    expect(otherAfter.control.power).toBe("on");
    expect((await post({ action: "control", token: "bad" })).status).toBe(401);
    expect(
      (await post({ action: "radio-power", token: admin.token, callsign: "unit-1" })).status,
    ).toBe(400);
    expect(
      (await post({ action: "radio-power", token: admin.token, callsign: "??", enabled: false }))
        .status,
    ).toBe(400);
  });
});

describe("security headers", () => {
  it("allows the microphone, blocks frames, and keeps LiveKit and Google Fonts reachable", () => {
    expect(SECURITY_HEADERS["X-Frame-Options"]).toBe("DENY");
    expect(SECURITY_HEADERS["Referrer-Policy"]).toContain("strict-origin");
    expect(SECURITY_HEADERS["Permissions-Policy"]).toContain("microphone=(self)");
    expect(CONTENT_SECURITY_POLICY).toContain("https://fonts.googleapis.com");
    expect(CONTENT_SECURITY_POLICY).toContain("wss:");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
  });
});
