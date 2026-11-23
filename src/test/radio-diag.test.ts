import { describe, expect, it } from "vitest";

import { sanitizeReport } from "@/lib/radio-diag.server";
import { nextQuotaResetMs, publicLinkView } from "@/lib/radio-link-status.server";

describe("sanitizeReport", () => {
  it("strips secrets and keeps device facts", () => {
    const clean = sanitizeReport({
      brand: "vivo",
      session: "do-not-store",
      token: "nope",
      accessCode: "1234",
      exits: [{ reason: "CRASH" }],
    }) as Record<string, unknown>;
    expect(clean["brand"]).toBe("vivo");
    expect(clean["session"]).toBeUndefined();
    expect(clean["token"]).toBeUndefined();
    expect(clean["accessCode"]).toBeUndefined();
    expect(clean["exits"]).toEqual([{ reason: "CRASH" }]);
  });
});

describe("link status view", () => {
  it("keeps preferBackup sticky until the server clears it, even after the 15 minute mark", () => {
    const now = Date.parse("2026-11-23T08:30:00.000Z");
    const view = publicLinkView(
      { preferBackup: true, minutesQuotaUntil: now - 60_000, lastProbeAt: now - 60_000 },
      now,
    );
    expect(view.preferBackup).toBe(true);
    expect(view.minutesQuota).toBe(true);
    expect(view.quotaUntil).toBe(nextQuotaResetMs(now));
  });

  it("uses 1 Dec 2026 00:00 ICT as the reset while that date is still ahead", () => {
    const now = Date.parse("2026-11-23T08:30:00.000Z");
    expect(nextQuotaResetMs(now)).toBe(Date.parse("2026-11-30T17:00:00.000Z"));
  });
});
