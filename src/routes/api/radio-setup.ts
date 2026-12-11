import { createFileRoute } from "@tanstack/react-router";

import { handleRadioSetup, rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/radio-setup")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioSetup(request),
      POST: ({ request }) => handleRadioSetup(request),
      PUT: () => rejectMethod("GET, POST"),
      PATCH: () => rejectMethod("GET, POST"),
      DELETE: () => rejectMethod("GET, POST"),
    },
  },
});
