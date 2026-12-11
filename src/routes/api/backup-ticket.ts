import { createFileRoute } from "@tanstack/react-router";

import { handleBackupTicket, rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/backup-ticket")({
  server: {
    handlers: {
      POST: ({ request }) => handleBackupTicket(request),
      GET: () => rejectMethod("POST"),
      PUT: () => rejectMethod("POST"),
      PATCH: () => rejectMethod("POST"),
      DELETE: () => rejectMethod("POST"),
    },
  },
});
