import { createFileRoute } from "@tanstack/react-router";

import { handleRadioAdmin, rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/radio-admin")({
  server: {
    handlers: {
      POST: ({ request }) => handleRadioAdmin(request),
      GET: () => rejectMethod("POST"),
      PUT: () => rejectMethod("POST"),
      PATCH: () => rejectMethod("POST"),
      DELETE: () => rejectMethod("POST"),
    },
  },
});
