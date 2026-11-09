import { createFileRoute } from "@tanstack/react-router";

function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
    status: 405,
    headers: {
      allow: "POST",
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export const Route = createFileRoute("/api/radio-token")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleRadioTokenRequest } = await import("@/lib/livekit-token.server");
        return handleRadioTokenRequest(request);
      },
      GET: () => methodNotAllowed(),
    },
  },
});
