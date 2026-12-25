import { createFileRoute } from "@tanstack/react-router";

import { handleAuthLogin } from "@/lib/member-auth-handlers.server";
import { rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/auth/login")({
  server: {
    handlers: {
      POST: ({ request }) => handleAuthLogin(request),
      GET: () => rejectMethod("POST"),
    },
  },
});
