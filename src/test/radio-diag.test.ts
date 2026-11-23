import { describe, expect, it } from "vitest";

import { sanitizeReport } from "@/lib/radio-diag.server";
import { nextQuotaResetMs, probeIntervalMs, publicLinkView } from "@/lib/radio-link-status.server";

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
  it("keeps WebSocket as the public primary while LiveKit is disabled", () => {
    const now = Date.parse("2026-11-23T08:30:00.000Z");
    const view = publicLinkView(
      { preferBackup: false, minutesQuotaUntil: null, lastProbeAt: now - 60_000 },
      now,
    );
    expect(view.preferBackup).toBe(true);
    expect(view.minutesQuota).toBe(false);
    expect(view.quotaUntil).toBeNull();
    expect(view.transport).toBe("websocket");
    expect(view.liveKitEnabled).toBe(false);
  });

  it("keeps preferBackup sticky when LiveKit is explicitly enabled", () => {
    const previous = process.env["LIVEKIT_ENABLED"];
    process.env["LIVEKIT_ENABLED"] = "1";
    try {
      const now = Date.parse("2026-11-23T08:30:00.000Z");
      const view = publicLinkView(
        { preferBackup: true, minutesQuotaUntil: now - 60_000, lastProbeAt: now - 60_000 },
        now,
      );
      expect(view.preferBackup).toBe(true);
      expect(view.minutesQuota).toBe(true);
      expect(view.quotaUntil).toBe(nextQuotaResetMs(now));
    } finally {
      if (previous === undefined) delete process.env["LIVEKIT_ENABLED"];
      else process.env["LIVEKIT_ENABLED"] = previous;
    }
  });

  it("uses 1 Dec 2026 00:00 ICT as the reset while that date is still ahead", () => {
    const now = Date.parse("2026-11-23T08:30:00.000Z");
    expect(nextQuotaResetMs(now)).toBe(Date.parse("2026-11-30T17:00:00.000Z"));
  });
});

describe("LiveKit probe backoff", () => {
  it("waits 6 hours after a failed probe so a flaky link cannot burn minutes every 10 minutes", () => {
    expect(probeIntervalMs({ lastProbeReason: "error" })).toBe(6 * 60 * 60 * 1000);
    expect(probeIntervalMs({ lastProbeReason: "not_configured" })).toBe(6 * 60 * 60 * 1000);
    expect(probeIntervalMs({ lastProbeReason: "quota" })).toBe(8 * 60 * 1000);
    expect(probeIntervalMs({ lastProbeReason: "ok" })).toBe(8 * 60 * 1000);
    expect(probeIntervalMs({ lastProbeReason: null })).toBe(8 * 60 * 1000);
  });
});
