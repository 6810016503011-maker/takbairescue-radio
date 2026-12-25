// @vitest-environment node
import { TokenVerifier } from "livekit-server-sdk";
import { describe, expect, it } from "vitest";

import {
  createLiveKitParticipantToken,
  handleRadioTokenRequest,
  issueRadioToken,
  readRadioServerConfig,
  type RadioServerConfig,
} from "@/lib/livekit-token.server";

const config: RadioServerConfig = {
  livekitUrl: "ws://127.0.0.1:7880",
  apiKey: "devkey",
  apiSecret: "unit-test-secret-value",
  accessCode: "team-code",
  room: "rescue-takbai",
};

describe("livekit participant token", () => {
  it("names the token identity after the callsign and limits publish to the microphone", async () => {
    const token = await createLiveKitParticipantToken(config, "หน่วย 1");
    expect(token).not.toContain(config.apiSecret);
    expect(token).not.toContain(config.accessCode);

    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
    expect(claims.sub).toBe("หน่วย 1");
    expect(claims.name).toBe("หน่วย 1");
    expect(claims.video?.room).toBe("rescue-takbai");
    expect(claims.video?.roomJoin).toBe(true);
    expect(claims.video?.canPublish).toBe(true);
    expect(claims.video?.canSubscribe).toBe(true);
    expect(claims.video?.canPublishData).toBe(true);
    expect(claims.video?.canPublishSources).toEqual(["microphone"]);
    expect(claims.attributes).toMatchObject({ radioRole: "regular", radioAdmin: "0" });
  });

  it("refuses a token when the access code is wrong or the server is not configured", async () => {
    const denied = await issueRadioToken(config, { callsign: "unit-1", accessCode: "nope" });
    expect(denied).toEqual({ ok: false, status: 401, error: "invalid_code" });

    const offline = await issueRadioToken(null, { callsign: "unit-1", accessCode: "team-code" });
    expect(offline).toEqual({ ok: false, status: 503, error: "not_configured" });
  });

  it("returns a token only after the code matches, with the normalized callsign", async () => {
    const issued = await issueRadioToken(config, { callsign: " unit-1 ", accessCode: "team-code" });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.identity).toBe("unit-1");
    expect(issued.url).toBe(config.livekitUrl);
    expect(issued.room).toBe(config.room);
    expect(issued.token).not.toContain(config.apiSecret);
  });
});

describe("radio token endpoint", () => {
  it("reads a complete server config and ignores a blank secret", () => {
    expect(
      readRadioServerConfig({
        LIVEKIT_URL: "https://rescue.livekit.cloud",
        LIVEKIT_API_KEY: "key",
        LIVEKIT_API_SECRET: "secret",
        RADIO_ACCESS_CODE: "team-code",
        LIVEKIT_ROOM: "",
      }),
    ).toMatchObject({
      livekitUrl: "wss://rescue.livekit.cloud",
      room: "rescue-takbai",
    });
    expect(
      readRadioServerConfig({
        LIVEKIT_URL: "ws://127.0.0.1:7880",
        LIVEKIT_API_KEY: "devkey",
        LIVEKIT_API_SECRET: "",
        RADIO_ACCESS_CODE: "team-code",
      }),
    ).toBeNull();
  });

  it("answers POST with a token and does not echo the secret", async () => {
    const previous = {
      LIVEKIT_URL: process.env["LIVEKIT_URL"],
      LIVEKIT_API_KEY: process.env["LIVEKIT_API_KEY"],
      LIVEKIT_API_SECRET: process.env["LIVEKIT_API_SECRET"],
      RADIO_ACCESS_CODE: process.env["RADIO_ACCESS_CODE"],
      LIVEKIT_ROOM: process.env["LIVEKIT_ROOM"],
    };
    process.env["LIVEKIT_URL"] = config.livekitUrl;
    process.env["LIVEKIT_API_KEY"] = config.apiKey;
    process.env["LIVEKIT_API_SECRET"] = config.apiSecret;
    process.env["RADIO_ACCESS_CODE"] = config.accessCode;
    process.env["RADIO_ADMIN_PIN"] = "admin-pin-10";
    process.env["LIVEKIT_ROOM"] = config.room;
    try {
      const denied = await handleRadioTokenRequest(
        new Request("http://radio.test/api/radio-token", {
          method: "POST",
          body: JSON.stringify({ callsign: "unit-1", accessCode: "nope" }),
        }),
      );
      expect(denied.status).toBe(401);
      expect(denied.headers.get("cache-control")).toBe("no-store");
      const deniedBody = (await denied.json()) as { ok: boolean; token?: string };
      expect(deniedBody.ok).toBe(false);
      expect(deniedBody.token).toBeUndefined();

      const { loginApprovedMember } = await import("./member-login-helper");
      const member = await loginApprovedMember("unit-1");
      const allowed = await handleRadioTokenRequest(
        new Request("http://radio.test/api/radio-token", {
          method: "POST",
          body: JSON.stringify({ session: member.session }),
        }),
      );
      expect(allowed.status).toBe(200);
      const body = (await allowed.json()) as {
        ok: boolean;
        token: string;
        identity: string;
        url: string;
      };
      expect(body.identity).toBe("unit-1");
      expect(body.url).toBe(config.livekitUrl);
      expect(JSON.stringify(body)).not.toContain(config.apiSecret);
      expect(body).not.toHaveProperty("apiSecret");
      expect(body).not.toHaveProperty("accessCode");
    } finally {
      restoreEnv(previous);
    }
  });

  it("rejects a body that is not json", async () => {
    const response = await handleRadioTokenRequest(
      new Request("http://radio.test/api/radio-token", { method: "POST", body: "nope" }),
    );
    expect(response.status).toBe(400);
  });
});

function restoreEnv(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
