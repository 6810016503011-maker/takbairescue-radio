import { createFileRoute } from "@tanstack/react-router";

import { rejectMethod } from "@/lib/radio-handlers.server";
import { handleRadioChatPhoto } from "@/lib/radio-chat.server";

export const Route = createFileRoute("/api/radio-chat-photo")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioChatPhoto(request),
      POST: ({ request }) => handleRadioChatPhoto(request),
      PUT: () => rejectMethod("GET, POST"),
      PATCH: () => rejectMethod("GET, POST"),
      DELETE: () => rejectMethod("GET, POST"),
    },
  },
});
