import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { applyWorkerEnvBindings } from "./lib/radio-kv";
import { setRequestPlatformContext } from "./lib/radio-repository";
import { RadioRoom } from "./lib/radio-room.do";
import { applySecurityHeaders } from "./lib/security-headers";
import { isAppDownloadPath, serveAppDownload } from "./lib/app-download";
import { RadioRoom } from "./lib/radio-room.do";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export { RadioRoom };

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const pathname = new URL(request.url).pathname;
    const roomMatch = /^\/room\/([^/]+)$/.exec(pathname);
    if (roomMatch && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const namespace = (env as { RADIO_ROOM?: DurableObjectNamespace })?.RADIO_ROOM;
      if (!namespace) return new Response("relay unavailable", { status: 503 });
      const id = namespace.idFromName(decodeURIComponent(roomMatch[1] ?? ""));
      return namespace.get(id).fetch(request);
    }
    // Android APK download (/app/TAKBAIRESCUEPOC*.apk) from KV chunks; never touches the radio app.
    if (isAppDownloadPath(pathname)) {
      const waitUntil = (
        ctx as { waitUntil?: (p: Promise<unknown>) => void } | null
      )?.waitUntil?.bind(ctx);
      return serveAppDownload(request, env, waitUntil);
    }
    applyWorkerEnvBindings(env);
    setRequestPlatformContext(env ?? ctx);
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return applySecurityHeaders(await normalizeCatastrophicSsrResponse(response), request);
    } catch (error) {
      console.error(error);
      return applySecurityHeaders(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        request,
      );
    }
  },
  // Cron trigger kept so wrangler config is unchanged. LiveKit is no longer
  // probed automatically; WebSocket is the permanent primary transport.
  async scheduled(_event: unknown, _env: unknown, _ctx: { waitUntil: (p: Promise<unknown>) => void }) {
    return;
  },
};
