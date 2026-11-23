// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { handleRadioHealth, handleRadioToken } from "@/lib/radio-handlers.server";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import {
  publicLinkView,
  readLinkStatus,
  resetLinkStatusForTests,
} from "@/lib/radio-link-status.server";
import { createMemoryRepository, setRadioRepositoryForTests, setRequestPlatformContext } from "@/lib/radio-repository";

const envKeys = [
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "RADIO_ACCESS_CODE",
  "RADIO_PRIORITY_CODE",
  "RADIO_ADMIN_PIN",
  "LIVEKIT_ROOM",
  "ZELLO_BRIDGE_URL",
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
  delete process.env["ZELLO_BRIDGE_URL"];
  setRadioRepositoryForTests(createMemoryRepository());
  resetRateLimitsForTests();
  resetLinkStatusForTests();
}

afterEach(() => {
  setRequestPlatformContext(null);
  setRadioRepositoryForTests(null);
  resetRateLimitsForTests();
  resetLinkStatusForTests();
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

async function token(callsign: string): Promise<string> {
  const response = await handleRadioToken(
    new Request("http://radio.test/api/radio-token", {
      method: "POST",
      body: JSON.stringify({ callsign, accessCode: "team-code" }),
    }),
  );
  const body = (await response.json()) as { ok?: boolean; token?: string };
  expect(body.token).toBeTruthy();
  return body.token!;
}

describe("POST /api/health mutations", () => {
  it("rejects unauthenticated minutes_quota and does not flip preferBackup", async () => {
    useEnv();
    const response = await handleRadioHealth(
      new Request("http://radio.test/api/health", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "minutes_quota" }),
      }),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toBe("unauthorized");
    const stored = await readLinkStatus();
    expect(stored.preferBackup).toBe(false);
    expect(publicLinkView(stored).preferBackup).toBe(true);
  });

  it("lets an authenticated member report minutes_quota", async () => {
    useEnv();
    const member = await token("unit-health");
    const response = await handleRadioHealth(
      new Request("http://radio.test/api/health", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "minutes_quota", token: member }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok?: boolean; preferBackup?: boolean };
    expect(body.ok).toBe(true);
    expect(body.preferBackup).toBe(true);
    expect(publicLinkView(await readLinkStatus()).preferBackup).toBe(true);
  });

  it("never lets HTTP clients trigger a LiveKit probe, even with a valid token", async () => {
    useEnv();
    const member = await token("unit-health");
    const response = await handleRadioHealth(
      new Request("http://radio.test/api/health", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: "probe_livekit", token: member }),
      }),
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toBe("forbidden");
    const stored = await readLinkStatus();
    expect(stored.preferBackup).toBe(false);
    expect(publicLinkView(stored).preferBackup).toBe(true);
  });

  it("keeps GET /api/health public", async () => {
    useEnv();
    const response = await handleRadioHealth(new Request("http://radio.test/api/health"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok?: boolean; service?: string };
    expect(body.ok).toBe(true);
  });
});
