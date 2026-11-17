import { createFileRoute } from "@tanstack/react-router";

import { handleRadioSession, rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/radio-session")({
  server: {
    handlers: {
      POST: ({ request }) => handleRadioSession(request),
      GET: () => rejectMethod("POST"),
      PUT: () => rejectMethod("POST"),
      PATCH: () => rejectMethod("POST"),
      DELETE: () => rejectMethod("POST"),
    },
  },
});
