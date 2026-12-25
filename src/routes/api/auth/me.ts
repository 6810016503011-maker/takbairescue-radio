import { createFileRoute } from "@tanstack/react-router";

import { handleAuthMe } from "@/lib/member-auth-handlers.server";
import { rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/auth/me")({
  server: {
    handlers: {
      GET: ({ request }) => handleAuthMe(request),
      POST: ({ request }) => handleAuthMe(request),
      PUT: () => rejectMethod("GET, POST"),
    },
  },
});
