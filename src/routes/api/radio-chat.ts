import { createFileRoute } from "@tanstack/react-router";

import { rejectMethod } from "@/lib/radio-handlers.server";
import { handleRadioChat } from "@/lib/radio-chat.server";

export const Route = createFileRoute("/api/radio-chat")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioChat(request),
      POST: ({ request }) => handleRadioChat(request),
      PUT: () => rejectMethod("GET, POST"),
      PATCH: () => rejectMethod("GET, POST"),
      DELETE: () => rejectMethod("GET, POST"),
    },
  },
});
