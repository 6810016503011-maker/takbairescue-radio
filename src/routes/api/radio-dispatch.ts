import { createFileRoute } from "@tanstack/react-router";

import { rejectMethod } from "@/lib/radio-handlers.server";
import { handleRadioDispatch } from "@/lib/radio-dispatch.server";

export const Route = createFileRoute("/api/radio-dispatch")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioDispatch(request),
      POST: ({ request }) => handleRadioDispatch(request),
      PUT: () => rejectMethod("GET, POST"),
      PATCH: () => rejectMethod("GET, POST"),
      DELETE: () => rejectMethod("GET, POST"),
    },
  },
});
