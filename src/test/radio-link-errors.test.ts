import { describe, expect, it } from "vitest";

import {
  CONNECT_FAILED,
  LINK_LOST,
  MINUTES_QUOTA_MESSAGE,
  QUOTA_BACKOFF_MS,
  connectErrorMessage,
  disconnectErrorMessage,
  isMinutesQuotaError,
  jwtSecondsLeft,
  reconnectDelayMs,
} from "@/lib/radio-link-errors";

describe("radio link errors", () => {
  it("detects the LiveKit monthly minutes cap", () => {
    expect(
      isMinutesQuotaError(
        new Error("engine: signal failure: client error: 429 Too Many Requests - connection minutes limit exceeded"),
      ),
    ).toBe(true);
    expect(isMinutesQuotaError(new Error("websocket failed"))).toBe(false);
    expect(connectErrorMessage(new Error("connection minutes limit exceeded"))).toBe(MINUTES_QUOTA_MESSAGE);
    expect(connectErrorMessage(new Error("timeout"))).toBe(CONNECT_FAILED);
    expect(disconnectErrorMessage(new Error("minutes limit exceeded"))).toBe(MINUTES_QUOTA_MESSAGE);
    expect(disconnectErrorMessage(undefined)).toBe(LINK_LOST);
  });

  it("backs off for 15 minutes after a quota refusal", () => {
    expect(reconnectDelayMs(0, new Error("429 Too Many Requests"))).toBe(QUOTA_BACKOFF_MS);
    expect(reconnectDelayMs(0)).toBe(1000);
    expect(reconnectDelayMs(8)).toBe(30_000);
  });

  it("reads JWT expiry without throwing on junk", () => {
    const exp = Math.floor(Date.now() / 1000) + 120;
    const payload = btoa(JSON.stringify({ exp })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    expect(jwtSecondsLeft(`aaa.${payload}.sig`)).toBeGreaterThan(100);
    expect(jwtSecondsLeft("not-a-jwt")).toBe(0);
  });
});
