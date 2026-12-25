import { createFileRoute } from "@tanstack/react-router";

import { handleAuthRegister } from "@/lib/member-auth-handlers.server";
import { rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/auth/register")({
  server: {
    handlers: {
      POST: ({ request }) => handleAuthRegister(request),
      GET: () => rejectMethod("POST"),
    },
  },
});
