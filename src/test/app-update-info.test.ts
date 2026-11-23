// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { serveAppDownload } from "@/lib/app-download";
import {
  parseAppUpdateInfo,
  publicAppUpdateFields,
  resetAppUpdateInfoForTests,
  setAppUpdateInfoForTests,
} from "@/lib/app-update-info.server";
import { handleRadioDispatch, resetDispatchStateForTests } from "@/lib/radio-dispatch.server";
import { handleRadioToken } from "@/lib/radio-handlers.server";
import { createMemoryRepository, setRadioRepositoryForTests } from "@/lib/radio-repository";
import { resetLinkStatusForTests } from "@/lib/radio-link-status.server";

const manifest = {
  latest: "TAKBAIRESCUEPOC-1.0.16.apk",
  latestVersionCode: 17,
  mandatory: false,
  files: {
    "TAKBAIRESCUEPOC-1.0.16.apk": { size: 10, sha256: "abc", chunks: 1 },
  },
};

describe("app update info", () => {
  it("parses latestVersionCode and a version name from the APK filename", () => {
    const info = parseAppUpdateInfo(manifest);
    expect(info.latestApk).toBe("TAKBAIRESCUEPOC-1.0.16.apk");
    expect(info.latestVersion).toBe("1.0.16");
    expect(info.latestVersionCode).toBe(17);
    expect(info.mandatory).toBe(false);
    expect(info.etag).toBe('W/"TAKBAIRESCUEPOC-1.0.16.apk-17-0"');
    expect(publicAppUpdateFields(info)).toEqual({
      latestApk: "TAKBAIRESCUEPOC-1.0.16.apk",
      latestVersion: "1.0.16",
      latestVersionCode: 17,
      mandatory: false,
    });
  });

  it("serves /app/manifest.json with an ETag and answers 304 on If-None-Match", async () => {
    const env = { RADIO_STATE: { get: async (key: string, type: string) => (key === "app:manifest" && type === "json" ? manifest : null) } };
    const first = await serveAppDownload(new Request("https://radio.test/app/manifest.json"), env);
    expect(first.status).toBe(200);
    expect(first.headers.get("etag")).toBe('W/"TAKBAIRESCUEPOC-1.0.16.apk-17-0"');
    expect(first.headers.get("cache-control")).toBe("no-cache");
    const body = (await first.json()) as { latest: string; latestVersionCode: number; mandatory: boolean };
    expect(body.latest).toBe("TAKBAIRESCUEPOC-1.0.16.apk");
    expect(body.latestVersionCode).toBe(17);
    expect(body.mandatory).toBe(false);

    const again = await serveAppDownload(
      new Request("https://radio.test/app/manifest.json", {
        headers: { "If-None-Match": 'W/"TAKBAIRESCUEPOC-1.0.16.apk-17-0"' },
      }),
      env,
    );
    expect(again.status).toBe(304);
  });
});

describe("dispatch poll carries the cached latest version", () => {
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
    resetDispatchStateForTests();
    resetLinkStatusForTests();
    resetAppUpdateInfoForTests();
  }

  afterEach(() => {
    setRadioRepositoryForTests(null);
    resetDispatchStateForTests();
    resetLinkStatusForTests();
    resetAppUpdateInfoForTests();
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

  it("adds latestVersionCode to the existing 3 s inbox payload without a KV list", async () => {
    useEnv();
    setAppUpdateInfoForTests({
      latestApk: "TAKBAIRESCUEPOC-1.0.16.apk",
      latestVersion: "1.0.16",
      latestVersionCode: 17,
      mandatory: true,
      etag: 'W/"x"',
    });
    const user = await token("A-01");
    const inbox = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch?token=" + encodeURIComponent(user)),
    );
    expect(inbox.status).toBe(200);
    const body = (await inbox.json()) as {
      inbox?: boolean;
      latestVersionCode?: number;
      latestVersion?: string;
      latestApk?: string;
      mandatory?: boolean;
    };
    expect(body.inbox).toBe(true);
    expect(body.latestVersionCode).toBe(17);
    expect(body.latestVersion).toBe("1.0.16");
    expect(body.latestApk).toBe("TAKBAIRESCUEPOC-1.0.16.apk");
    expect(body.mandatory).toBe(true);
  });
});
