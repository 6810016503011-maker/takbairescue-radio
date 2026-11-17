// Native Android APK download, served from Workers KV in <=20 MiB chunks (KV values cap at 25 MiB,
// static assets cap at 25 MiB and R2 is not enabled on the account). Uploaded out of band with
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
type AppManifest = { latest: string; files: Record<string, AppFile> };

export function isAppDownloadPath(pathname: string): boolean {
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
  const requested = new URL(request.url).pathname.slice(APP_PATH_PREFIX.length);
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

function parseManifest(value: unknown): AppManifest | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<AppManifest>;
  if (typeof record.latest !== "string" || !record.files || typeof record.files !== "object")
    return null;
  return record as AppManifest;
}
