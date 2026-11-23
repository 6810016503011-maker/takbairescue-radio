import { createFileRoute } from "@tanstack/react-router";

import { handleRadioHealth, rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioHealth(request),
      POST: ({ request }) => handleRadioHealth(request),
      PUT: () => rejectMethod("GET"),
      PATCH: () => rejectMethod("GET"),
      DELETE: () => rejectMethod("GET"),
    },
  },
});
