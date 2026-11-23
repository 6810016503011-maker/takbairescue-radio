import { parseAppUpdateInfo } from "@/lib/app-update-info.server";
// Native Android APK download, served from Workers KV in <=20 MiB chunks (KV values cap at 25 MiB,
// Worker assets cap at 25 MiB and R2 is not enabled on the account). Uploaded out of band with
// `wrangler kv key put`; the web console never calls this.
//
//   app:manifest                      {"latest":"TAKBAIRESCUEPOC-1.0.1.apk","files":{name:{size,sha256,chunks}}}
//   app:file:<name>:<index>           raw bytes of chunk <index>

export const APP_PATH_PREFIX = "/app/";
export const APP_LATEST_NAME = "TAKBAIRESCUEPOC.apk";
const APK_TYPE = "application/vnd.android.package-archive";
const NAME_PATTERN = /^TAKBAIRESCUEPOC(?:-[0-9A-Za-z.]+)?\.apk$/;

type KvStreamLike = {
  get(key: string, type: "json"): Promise<unknown>;
  get(key: string, type: "stream"): Promise<ReadableStream<Uint8Array> | null>;
};

type AppFile = { size: number; sha256: string; chunks: number };
type AppManifest = { latest: string; files: Record<string, AppFile>; latestVersionCode?: number; latestVersion?: string; mandatory?: boolean };

export function isAppDownloadPath(pathname: string): boolean {
  const trimmed = pathname.replace(/\/+$/, "") || "/";
  if (trimmed === "/app" || trimmed === "/app/manifest.json") return true;
  return (
    pathname.startsWith(APP_PATH_PREFIX) &&
    NAME_PATTERN.test(pathname.slice(APP_PATH_PREFIX.length))
  );
}

export async function serveAppDownload(
  request: Request,
  env: unknown,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const kv = (env as Record<string, unknown> | null)?.["RADIO_STATE"] as KvStreamLike | undefined;
  if (!kv || typeof kv.get !== "function") return new Response("not available", { status: 503 });
  const manifest = parseManifest(await kv.get("app:manifest", "json"));
  const pathname = new URL(request.url).pathname;
  const trimmed = pathname.replace(/\/+$/, "") || "/";
  if (trimmed === "/app/manifest.json") return serveManifestJson(manifest, request);
  if (trimmed === "/app") return serveAppIndex(manifest);
  const requested = pathname.slice(APP_PATH_PREFIX.length);
  const name = requested === APP_LATEST_NAME ? manifest?.latest : requested;
  const file = name ? manifest?.files[name] : undefined;
  if (!name || !file) return new Response("not found", { status: 404 });

  const headers = new Headers({
    "content-type": APK_TYPE,
    "content-disposition": `attachment; filename="${name}"`,
    "content-length": String(file.size),
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    "x-apk-sha256": file.sha256,
  });
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });

  const FixedLength = (globalThis as { FixedLengthStream?: new (n: number) => TransformStream })
    .FixedLengthStream;
  const { readable, writable } = FixedLength
    ? new FixedLength(file.size)
    : new TransformStream<Uint8Array>();
  const pump = (async () => {
    try {
      for (let i = 0; i < file.chunks; i++) {
        const part = await kv.get(`app:file:${name}:${i}`, "stream");
        if (!part) throw new Error(`missing chunk ${i}`);
        await part.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch (error) {
      await writable.abort(error).catch(() => undefined);
    }
  })();
  waitUntil?.(pump);
  return new Response(readable, { status: 200, headers });
}


function serveManifestJson(manifest: AppManifest | null, request?: Request): Response {
  if (!manifest) return new Response("not found", { status: 404 });
  const files: Record<string, { size: number; sha256: string }> = {};
  for (const [name, file] of Object.entries(manifest.files)) {
    files[name] = { size: file.size, sha256: file.sha256 };
  }
  const update = parseAppUpdateInfo(manifest);
  const body = JSON.stringify({
    latest: manifest.latest,
    files,
    latestVersion: update.latestVersion,
    latestVersionCode: update.latestVersionCode,
    mandatory: update.mandatory,
  });
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-cache",
    etag: update.etag,
  });
  const inm = request?.headers.get("If-None-Match");
  if (inm && inm.split(",").map((part) => part.trim()).includes(update.etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { status: 200, headers });
}

function serveAppIndex(manifest: AppManifest | null): Response {
  const latest = manifest?.latest ?? "";
  const files = manifest?.files ?? {};
  const names = Object.keys(files).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  const rows = names
    .map((name) => {
      const file = files[name];
      const current = name === latest ? ' <span class="latest">ล่าสุด</span>' : "";
      const mb = (file.size / (1024 * 1024)).toFixed(2);
      return `<li><a href="/app/${escapeHtml(name)}">${escapeHtml(name)}</a>${current}<div class="meta">${mb} MiB · sha256 ${escapeHtml(file.sha256)}</div></li>`;
    })
    .join("");
  const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>ดาวน์โหลดแอป TAKBAIRESCUEPOC</title>
  <style>
    body{font-family:system-ui,sans-serif;margin:0;padding:1.25rem;background:#091121;color:#f4f7fb;line-height:1.5}
    a{color:#93c5fd}
    h1{font-size:1.25rem;margin:0 0 .5rem}
    .latest{display:inline-block;margin-left:.4rem;padding:.05rem .4rem;border-radius:999px;background:#166534;color:#fff;font-size:.75rem}
    ul{list-style:none;padding:0;margin:1rem 0}
    li{padding:.7rem 0;border-bottom:1px solid #1e293b}
    .meta{font-size:.8rem;color:#94a3b8;word-break:break-all}
  </style>
</head>
<body>
  <h1>ดาวน์โหลดแอป TAKBAIRESCUEPOC</h1>
  <p>ไฟล์ล่าสุด: <a href="/app/TAKBAIRESCUEPOC.apk">${escapeHtml(latest || "TAKBAIRESCUEPOC.apk")}</a></p>
  <ul>${rows || "<li>ยังไม่มีไฟล์ในระบบ</li>"}</ul>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function parseManifest(value: unknown): AppManifest | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<AppManifest>;
  if (typeof record.latest !== "string" || !record.files || typeof record.files !== "object")
    return null;
  return record as AppManifest;
}
