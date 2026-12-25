import { createFileRoute } from "@tanstack/react-router";

import { rejectMethod } from "@/lib/radio-handlers.server";
import { handleRadioChatVoice } from "@/lib/radio-chat.server";

export const Route = createFileRoute("/api/radio-chat-voice")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioChatVoice(request),
      POST: ({ request }) => handleRadioChatVoice(request),
      PUT: () => rejectMethod("GET, POST"),
    },
  },
});
