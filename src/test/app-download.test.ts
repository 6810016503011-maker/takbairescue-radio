// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isAppDownloadPath, serveAppDownload } from "@/lib/app-download";

function kvWith(entries: Record<string, Uint8Array | object>) {
  return {
    async get(key: string, type: string) {
      const v = entries[key];
      if (v === undefined) return null;
      if (type === "json") return v;
      const bytes = v as Uint8Array;
      return new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes);
          c.close();
        },
      });
    },
  };
}

describe("app download", () => {
  const manifest = {
    latest: "TAKBAIRESCUEPOC-1.0.1.apk",
    files: { "TAKBAIRESCUEPOC-1.0.1.apk": { size: 5, sha256: "abc", chunks: 2 } },
  };
  const env = {
    RADIO_STATE: kvWith({
      "app:manifest": manifest,
      "app:file:TAKBAIRESCUEPOC-1.0.1.apk:0": new Uint8Array([1, 2, 3]),
      "app:file:TAKBAIRESCUEPOC-1.0.1.apk:1": new Uint8Array([4, 5]),
    }),
  };

  it("matches only APK paths", () => {
    expect(isAppDownloadPath("/app/TAKBAIRESCUEPOC.apk")).toBe(true);
    expect(isAppDownloadPath("/app/TAKBAIRESCUEPOC-1.0.1.apk")).toBe(true);
    expect(isAppDownloadPath("/app/../x.apk")).toBe(false);
    expect(isAppDownloadPath("/api/radio-setup")).toBe(false);
    expect(isAppDownloadPath("/")).toBe(false);
    expect(isAppDownloadPath("/app")).toBe(true);
    expect(isAppDownloadPath("/app/")).toBe(true);
    expect(isAppDownloadPath("/app/manifest.json")).toBe(true);
  });

  it("lists APKs on /app and exposes a public manifest", async () => {
    const index = await serveAppDownload(new Request("https://x.test/app"), env);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toContain("text/html");
    const html = await index.text();
    expect(html).toContain("/app/TAKBAIRESCUEPOC-1.0.1.apk");
    expect(html).toContain("sha256 abc");
    const slash = await serveAppDownload(new Request("https://x.test/app/"), env);
    expect(slash.status).toBe(200);
    const json = await serveAppDownload(new Request("https://x.test/app/manifest.json"), env);
    expect(json.status).toBe(200);
    const body = (await json.json()) as { latest: string; files: Record<string, { size: number; sha256: string }> };
    expect(body.latest).toBe("TAKBAIRESCUEPOC-1.0.1.apk");
    expect(body.files["TAKBAIRESCUEPOC-1.0.1.apk"]).toEqual({ size: 5, sha256: "abc" });
  });

  it("streams the latest APK from its chunks with download headers", async () => {
    const res = await serveAppDownload(new Request("https://x.test/app/TAKBAIRESCUEPOC.apk"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.android.package-archive");
    expect(res.headers.get("content-disposition")).toContain(
      'attachment; filename="TAKBAIRESCUEPOC-1.0.1.apk"',
    );
    expect(res.headers.get("content-length")).toBe("5");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3, 4, 5]);
  });

  it("404s an unknown version and rejects writes", async () => {
    expect(
      (await serveAppDownload(new Request("https://x.test/app/TAKBAIRESCUEPOC-9.apk"), env)).status,
    ).toBe(404);
    expect(
      (
        await serveAppDownload(
          new Request("https://x.test/app/TAKBAIRESCUEPOC.apk", { method: "POST" }),
          env,
        )
      ).status,
    ).toBe(405);
  });
});
