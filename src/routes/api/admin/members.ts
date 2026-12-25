import { createFileRoute } from "@tanstack/react-router";

import { handleAdminMembers } from "@/lib/member-auth-handlers.server";
import { rejectMethod } from "@/lib/radio-handlers.server";

export const Route = createFileRoute("/api/admin/members")({
  server: {
    handlers: {
      GET: ({ request }) => handleAdminMembers(request),
      POST: ({ request }) => handleAdminMembers(request),
      PUT: () => rejectMethod("GET, POST"),
    },
  },
});
