import { describe, expect, it } from "vitest";

import {
  credentialsFromNetlifyContext,
  lambdaBlobsEvent,
  persistentStatePath,
  readAmbientBlobsSignal,
} from "@/lib/netlify-blobs";
import { emptyZelloStatus, parseZelloStatus, zelloStatusText } from "@/lib/radio-labels";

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
