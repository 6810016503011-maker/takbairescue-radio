import { createFileRoute } from "@tanstack/react-router";

import { handleRadioToken, rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/radio-token")({
  server: {
    handlers: {
      POST: ({ request }) => handleRadioToken(request),
      GET: () => rejectMethod("POST"),
      PUT: () => rejectMethod("POST"),
      PATCH: () => rejectMethod("POST"),
      DELETE: () => rejectMethod("POST"),
    },
  },
});
