// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import {
  radioPowerFcmPayload,
  readFcmServiceAccount,
  resetFcmPushForTests,
  sendRadioWakePushes,
  setFcmFetchForTests,
  signFcmJwt,
} from "@/lib/fcm-push.server";
import {
  listFcmTokens,
  resetFcmTokensForTests,
  saveFcmToken,
  tokensForWake,
} from "@/lib/fcm-tokens.server";
import { setRoomGatewayForTests } from "@/lib/radio-admin.server";
import { handleRadioAdmin, handleRadioToken } from "@/lib/radio-handlers.server";
import { createMemoryRepository, setRadioRepositoryForTests, setRequestPlatformContext } from "@/lib/radio-repository";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

function pemAccount() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const private_key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return {
    project_id: "takbai-radio-test",
    client_email: "fcm@takbai-radio-test.iam.gserviceaccount.com",
    private_key,
  };
}

function memoryKv() {
  const store = new Map<string, string>();
  return {
    async get(key: string, typeOrOptions?: "text" | "json" | { type?: string }) {
      const raw = store.get(key);
      if (raw == undefined) return null;
      const type = typeof typeOrOptions === "string" ? typeOrOptions : typeOrOptions?.type;
      if (type === "json") return JSON.parse(raw) as unknown;
      return raw;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(options?: { prefix?: string }) {
      const prefix = options?.prefix ?? "";
      return {
        keys: [...store.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true as const,
      };
    },
  };
}

const envKeys = [
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "RADIO_ACCESS_CODE",
  "RADIO_PRIORITY_CODE",
  "RADIO_ADMIN_PIN",
  "LIVEKIT_ROOM",
  "FCM_SERVICE_ACCOUNT_JSON",
] as const;

describe("FCM HTTP v1 helpers", () => {
  afterEach(() => {
    resetFcmPushForTests();
    resetFcmTokensForTests();
    delete process.env["FCM_SERVICE_ACCOUNT_JSON"];
  });

  it("no-ops when the service account secret is missing", async () => {
    expect(readFcmServiceAccount({})).toBeNull();
    const result = await sendRadioWakePushes({
      tokens: [{ token: "abc", callsign: "unit-1", allowRemoteWake: true, updatedAt: 1 }],
      id: "p-1",
      callsign: "unit-1",
      ts: 1,
      env: {},
    });
    expect(result).toEqual({ configured: false, sent: 0 });
  });

  it("signs an RS256 Google JWT and builds a high-priority data payload", async () => {
    const account = pemAccount();
    const jwt = await signFcmJwt(account, 1_700_000_000);
    const [header, payload] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString("utf8"))).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    expect(JSON.parse(Buffer.from(payload!, "base64url").toString("utf8"))).toMatchObject({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
    expect(radioPowerFcmPayload({ token: "tok", id: "p-9", callsign: "unit-1", ts: 42 })).toEqual({
      message: {
        token: "tok",
        android: { priority: "HIGH" },
        data: {
          type: "radio-power",
          enabled: "true",
          id: "p-9",
          callsign: "unit-1",
          ts: "42",
        },
      },
    });
  });

  it("filters opted-out tokens and skips a specific callsign when waking one device", async () => {
    const records = [
      { token: "a", callsign: "unit-1", allowRemoteWake: true, updatedAt: 1 },
      { token: "b", callsign: "unit-2", allowRemoteWake: false, updatedAt: 1 },
      { token: "c", callsign: "unit-3", allowRemoteWake: true, updatedAt: 1 },
    ];
    expect(tokensForWake(records, "*").map((item) => item.callsign)).toEqual(["unit-1", "unit-3"]);
    expect(tokensForWake(records, "unit-2")).toEqual([]);
    expect(tokensForWake(records, "unit-1").map((item) => item.token)).toEqual(["a"]);
  });
});

describe("FCM registration and radio-power wake", () => {
  const previous: Record<string, string | undefined> = {};

  afterEach(() => {
    setRadioRepositoryForTests(null);
    setRoomGatewayForTests(null);
    setRequestPlatformContext(null);
    resetRateLimitsForTests();
    resetFcmPushForTests();
    resetFcmTokensForTests();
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
    setRadioRepositoryForTests(createMemoryRepository());
    setRequestPlatformContext({ env: { RADIO_STATE: memoryKv() } });
    setRoomGatewayForTests({
      async list() {
        return [];
      },
      async remove() {
        return "removed";
      },
      async sendData() {
        return true;
      },
    });
  }

  async function login(callsign: string, accessCode: string, asAdmin = false) {
    const response = await handleRadioToken(
      new Request("http://radio.test/api/radio-token", {
        method: "POST",
        body: JSON.stringify({ callsign, accessCode, asAdmin }),
      }),
    );
    return (await response.json()) as { token: string; session: string };
  }

  const post = (body: unknown) =>
    handleRadioAdmin(
      new Request("http://radio.test/api/radio-admin", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );

  it("registers, updates, and removes an FCM token with the same auth as control", async () => {
    useEnv();
    const unit = await login("unit-1", "team-code");
    expect((await post({ action: "register-fcm", fcmToken: "tok-1" })).status).toBe(401);

    const saved = await post({
      action: "register-fcm",
      token: unit.token,
      fcmToken: "tok-1",
      allowRemoteWake: true,
    });
    expect(await saved.json()).toMatchObject({ ok: true, callsign: "unit-1", allowRemoteWake: true });

    const updated = await post({
      action: "register-fcm",
      session: unit.session,
      fcmToken: "tok-2",
      allowRemoteWake: false,
    });
    expect(await updated.json()).toMatchObject({ ok: true, allowRemoteWake: false });
    expect((await listFcmTokens())[0]).toMatchObject({ token: "tok-2", allowRemoteWake: false });

    const removed = await post({ action: "register-fcm", token: unit.token, remove: true });
    expect(await removed.json()).toMatchObject({ ok: true, removed: true });
    expect(await listFcmTokens()).toEqual([]);
  });

  it("lists known members from sessions, personal codes, and FCM tokens", async () => {
    useEnv();
    const admin = await login("boss", "admin-pin-10", true);
    await login("หน่วย 2", "team-code");
    const unit = await login("unit-1", "team-code");
    await post({
      action: "register-fcm",
      token: unit.token,
      fcmToken: "tok-1",
      allowRemoteWake: true,
    });
    await post({
      action: "set-code",
      token: admin.token,
      callsign: "คลัง",
      personalCode: "personal-99",
    });

    const listed = (await (await post({ action: "list", token: admin.token })).json()) as {
      knownMembers: Array<{ callsign: string; hasFcm: boolean }>;
    };
    const names = listed.knownMembers.map((item) => item.callsign);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "th")));
    expect(names).toEqual(expect.arrayContaining(["boss", "unit-1", "หน่วย 2", "คลัง"]));
    expect(listed.knownMembers.find((item) => item.callsign === "unit-1")?.hasFcm).toBe(true);
  });

  it("sends FCM wake pushes on radio-power enabled:true and skips opted-out devices", async () => {
    useEnv();
    const account = pemAccount();
    process.env["FCM_SERVICE_ACCOUNT_JSON"] = JSON.stringify(account);
    const admin = await login("boss", "admin-pin-10", true);
    const unit1 = await login("unit-1", "team-code");
    const unit2 = await login("unit-2", "team-code");
    await saveFcmToken({ callsign: "unit-1", token: "tok-1", allowRemoteWake: true });
    await saveFcmToken({ callsign: "unit-2", token: "tok-2", allowRemoteWake: false });
    void unit1;
    void unit2;

    const calls: Array<{ url: string; body: string }> = [];
    setFcmFetchForTests(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : String(init?.body ?? "");
      calls.push({ url, body });
      if (url.includes("oauth2.googleapis.com")) {
        return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ name: "projects/x/messages/1" }), { status: 200 });
    });

    const off = (await (
      await post({ action: "radio-power", token: admin.token, callsign: "*", enabled: false })
    ).json()) as { fcmSent: number };
    expect(off.fcmSent).toBe(0);
    expect(calls).toEqual([]);

    const on = (await (
      await post({ action: "radio-power", token: admin.token, callsign: "*", enabled: true })
    ).json()) as { ok: boolean; fcmSent: number; fcmConfigured: boolean };
    expect(on).toMatchObject({ ok: true, fcmConfigured: true, fcmSent: 1 });
    const fcmCall = calls.find((item) => item.url.includes("fcm.googleapis.com"));
    expect(fcmCall?.url).toBe(
      "https://fcm.googleapis.com/v1/projects/takbai-radio-test/messages:send",
    );
    expect(JSON.parse(fcmCall!.body)).toMatchObject({
      message: {
        token: "tok-1",
        android: { priority: "HIGH" },
        data: { type: "radio-power", enabled: "true" },
      },
    });
  });

  it("prunes unregistered FCM tokens after a 404", async () => {
    useEnv();
    process.env["FCM_SERVICE_ACCOUNT_JSON"] = JSON.stringify(pemAccount());
    await saveFcmToken({ callsign: "unit-1", token: "dead", allowRemoteWake: true });
    setFcmFetchForTests(async (input) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com")) {
        return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "UNREGISTERED" } }), {
        status: 404,
      });
    });
    const result = await sendRadioWakePushes({
      tokens: await listFcmTokens(),
      id: "p-x",
      callsign: "*",
      ts: 1,
    });
    expect(result.sent).toBe(0);
    expect(await listFcmTokens()).toEqual([]);
  });
});
