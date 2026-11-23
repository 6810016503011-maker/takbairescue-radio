import { createFileRoute } from "@tanstack/react-router";

import { rejectMethod } from "@/lib/radio-handlers.server";
import { handleRadioProfile } from "@/lib/radio-profile.server";

export const Route = createFileRoute("/api/radio-profile")({
  server: {
    handlers: {
      GET: ({ request }) => handleRadioProfile(request),
      POST: ({ request }) => handleRadioProfile(request),
      PUT: () => rejectMethod("GET, POST"),
      PATCH: () => rejectMethod("GET, POST"),
      DELETE: () => rejectMethod("GET, POST"),
    },
  },
});
