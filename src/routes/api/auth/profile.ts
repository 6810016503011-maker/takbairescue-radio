import { createFileRoute } from "@tanstack/react-router";

import { handleAuthProfile } from "@/lib/member-auth-handlers.server";
import { rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/auth/profile")({
  server: {
    handlers: {
      POST: ({ request }) => handleAuthProfile(request),
      GET: () => rejectMethod("POST"),
    },
  },
});
