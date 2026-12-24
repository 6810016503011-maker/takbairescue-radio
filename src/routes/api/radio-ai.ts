import { createFileRoute } from "@tanstack/react-router";

import { rejectMethod } from "@/lib/radio-handlers.server";
import { handleRadioAi } from "@/lib/radio-ai.server";

export const Route = createFileRoute("/api/radio-ai")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioAi(request),
      POST: ({ request }) => handleRadioAi(request),
      PUT: () => rejectMethod("GET, POST"),
      PATCH: () => rejectMethod("GET, POST"),
      DELETE: () => rejectMethod("GET, POST"),
    },
  },
});
