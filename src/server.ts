import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { resolveEffectiveConfig } from "./lib/radio-auth.server";
import { applyWorkerEnvBindings } from "./lib/radio-kv";
import { getRadioRepository, setRequestPlatformContext } from "./lib/radio-repository";
import { probeLiveKitFromServer } from "./lib/radio-link-status.server";
import { applySecurityHeaders } from "./lib/security-headers";
import { isAppDownloadPath, serveAppDownload } from "./lib/app-download";
import { RadioRoom } from "./lib/radio-room.do";
import { handleChatWebSocket } from "./lib/radio-chat.server";
import { setAiRuntime } from "./lib/ai-bindings.server";
import { runAutoHealer } from "./lib/ai-healer.server";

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
    // Android APK download (/app/TAKBAIRESCUEPOC*.apk) from KV chunks; never touches the radio app.
    if (isAppDownloadPath(new URL(request.url).pathname)) {
      const waitUntil = (
        ctx as { waitUntil?: (p: Promise<unknown>) => void } | null
      )?.waitUntil?.bind(ctx);
      return serveAppDownload(request, env, waitUntil);
    }
    applyWorkerEnvBindings(env);
    setRequestPlatformContext(env ?? ctx);
    setAiRuntime({
      ai: env,
      waitUntil: (ctx as { waitUntil?: (p: Promise<unknown>) => void } | null)?.waitUntil?.bind(ctx) ?? null,
    });
    if (new URL(request.url).pathname === "/api/radio-chat-ws") {
      try {
        return applySecurityHeaders(await handleChatWebSocket(request), request);
      } catch (error) {
        console.error("chat websocket failed", error);
        return applySecurityHeaders(
          new Response(JSON.stringify({ ok: false, error: "unavailable" }), {
            status: 503,
            headers: { "content-type": "application/json; charset=utf-8" },
          }),
          request,
        );
      }
    }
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
  async scheduled(_event: unknown, env: unknown, ctx: { waitUntil: (p: Promise<unknown>) => void }) {
    applyWorkerEnvBindings(env);
    setRequestPlatformContext(env);
    setAiRuntime({ ai: env, waitUntil: ctx.waitUntil.bind(ctx) });
    ctx.waitUntil(
      (async () => {
        const state = await getRadioRepository().read();
        const config = resolveEffectiveConfig(state);
        await probeLiveKitFromServer(config);
        await runAutoHealer();
      })().catch((error) => console.error("scheduled livekit probe failed", error)),
    );
  },
};
