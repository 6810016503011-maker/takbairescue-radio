import { describe, expect, it } from "vitest";

import {
  credentialsFromNetlifyContext,
  lambdaBlobsEvent,
  persistentStatePath,
  readAmbientBlobsSignal,
} from "@/lib/netlify-blobs";
import { applyWorkerEnvBindings, kvNamespaceFromContext } from "@/lib/radio-kv";
import { emptyZelloStatus, parseZelloStatus, zelloStatusText } from "@/lib/radio-labels";
import { clientIp } from "@/lib/rate-limit";
import { applySecurityHeaders } from "@/lib/security-headers";

describe("netlify blobs detection", () => {
  it("sees the blobs context even when NETLIFY is unset", () => {
    expect(readAmbientBlobsSignal({ NETLIFY_BLOBS_CONTEXT: "eyJzaXRlSUQiOiJhIn0=" })).toBe(true);
    expect(readAmbientBlobsSignal({})).toBe(false);
    expect(
      readAmbientBlobsSignal({}, {
        Netlify: {
          env: { get: (key: string) => (key === "NETLIFY_BLOBS_CONTEXT" ? "abc" : undefined) },
        },
      } as unknown as typeof globalThis),
    ).toBe(true);
  });

  it("reads site credentials from the function context", () => {
    expect(
      credentialsFromNetlifyContext({
        site: { id: "site-1" },
        blobs: { token: "token-1", url: "https://blobs.example" },
        deploy: { id: "deploy-1" },
      }),
    ).toEqual({
      siteID: "site-1",
      token: "token-1",
      edgeURL: "https://blobs.example",
      deployID: "deploy-1",
    });
    expect(
      lambdaBlobsEvent({
        blobs: "eyJ0b2tlbiI6InQifQ==",
        headers: { "X-Nf-Site-Id": "site-1", "x-nf-deploy-id": "deploy-1" },
      })?.headers["x-nf-site-id"],
    ).toBe("site-1");
  });

  it("uses /tmp only for a serverless filesystem", () => {
    expect(persistentStatePath({})).toBe(".data/radio-state.json");
    expect(persistentStatePath({ RADIO_STATE_FILE: "/var/state.json" })).toBe("/var/state.json");
    expect(persistentStatePath({ NETLIFY: "true" })).toBe("/tmp/rescue-radio-state.json");
    expect(persistentStatePath({ AWS_LAMBDA_FUNCTION_NAME: "server" })).toBe(
      "/tmp/rescue-radio-state.json",
    );
  });
});

describe("zello bridge status", () => {
  it("shows which side of the cross-patch is down, busy, or sending", () => {
    expect(zelloStatusText(emptyZelloStatus(), false)).toBe("ยังไม่ได้ตั้งค่า");
    expect(zelloStatusText({ ...emptyZelloStatus(), livekit: "disconnected" }, true)).toBe(
      "สะพานยังไม่ต่อห้อง LiveKit",
    );
    expect(
      zelloStatusText(
        {
          ...emptyZelloStatus(),
          connected: true,
          floor: "zello",
          busy: true,
          speaker: "สมชาย",
          channel: "ตากใบ",
        },
        true,
      ),
    ).toBe("ช่องไม่ว่าง · สมชาย กำลังพูด");
    expect(
      zelloStatusText(
        {
          ...emptyZelloStatus(),
          connected: true,
          floor: "livekit",
          livekitSpeaker: "หน่วย 1",
          channel: "ตากใบ",
        },
        true,
      ),
    ).toBe("กำลังส่งเข้า Zello · หน่วย 1");
    expect(parseZelloStatus({ connected: true, channel: "ตากใบ" }).channel).toBe("ตากใบ");
  });
});

describe("cloudflare kv and worker env", () => {
  it("reads the RADIO_STATE binding from the Worker env or a nested env object", () => {
    const store = {
      async get() {
        return { sharedCodeEnabled: true };
      },
      async put() {
        return undefined;
      },
    };
    expect(kvNamespaceFromContext({ RADIO_STATE: store })).toBe(store);
    expect(kvNamespaceFromContext({ env: { RADIO_STATE: store } })).toBe(store);
    expect(kvNamespaceFromContext({ RADIO_STATE: "not-a-namespace" })).toBeNull();
    expect(kvNamespaceFromContext(null)).toBeNull();
  });

  it("copies only radio bindings onto process.env so LiveKit signing can read them", () => {
    const env: Record<string, string | undefined> = { LIVEKIT_URL: "old" };
    applyWorkerEnvBindings(
      {
        LIVEKIT_URL: "wss://radio-wce0ada4.livekit.cloud",
        RADIO_ACCESS_CODE: "team-code",
        RADIO_STATE: { get() {}, put() {} },
        OTHER: "ignore",
      },
      env,
    );
    expect(env["LIVEKIT_URL"]).toBe("wss://radio-wce0ada4.livekit.cloud");
    expect(env["RADIO_ACCESS_CODE"]).toBe("team-code");
    expect(env["OTHER"]).toBeUndefined();
  });
});

describe("client ip and setup robots header", () => {
  it("prefers the Cloudflare connecting IP, then Netlify, then forwarded-for", () => {
    expect(clientIp(new Request("http://radio.test", { headers: { "cf-connecting-ip": "1.1.1.1" } }))).toBe(
      "1.1.1.1",
    );
    expect(
      clientIp(
        new Request("http://radio.test", { headers: { "x-nf-client-connection-ip": "2.2.2.2" } }),
      ),
    ).toBe("2.2.2.2");
    expect(
      clientIp(new Request("http://radio.test", { headers: { "x-forwarded-for": "3.3.3.3, 4.4.4.4" } })),
    ).toBe("3.3.3.3");
  });

  it("adds X-Robots-Tag on /setup without dropping existing security headers", () => {
    const setup = applySecurityHeaders(
      new Response("ok"),
      new Request("https://radio.test/setup"),
    );
    expect(setup.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(setup.headers.get("X-Frame-Options")).toBe("DENY");
    const home = applySecurityHeaders(new Response("ok"), new Request("https://radio.test/"));
    expect(home.headers.get("X-Robots-Tag")).toBeNull();
  });
});
