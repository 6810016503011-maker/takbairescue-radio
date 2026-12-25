import { createFileRoute } from "@tanstack/react-router";

import { handleAuthLogout } from "@/lib/member-auth-handlers.server";
import { rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/auth/logout")({
  server: {
    handlers: {
      POST: ({ request }) => handleAuthLogout(request),
      GET: () => rejectMethod("POST"),
    },
  },
});
