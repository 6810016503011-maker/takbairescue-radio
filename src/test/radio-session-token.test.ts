import { describe, expect, it } from "vitest";

import { signOperatorSession, verifyOperatorSession } from "@/lib/radio-session-token";

describe("signed operator sessions", () => {
  it("round-trips a valid session and rejects a tampered one", () => {
    const secret = "test-secret";
    const token = signOperatorSession(
      { identity: "สมชาย", role: "priority", admin: false, expiresAt: Date.now() + 60_000 },
      secret,
    );
    const parsed = verifyOperatorSession(token, secret);
    expect(parsed?.identity).toBe("สมชาย");
    expect(parsed?.role).toBe("priority");
    expect(verifyOperatorSession(token.slice(0, -1) + "x", secret)).toBeNull();
    expect(verifyOperatorSession(token, "other-secret")).toBeNull();
  });

  it("rejects an expired session", () => {
    const token = signOperatorSession(
      { identity: "a", role: "regular", admin: true, expiresAt: Date.now() - 1 },
      "secret",
    );
    expect(verifyOperatorSession(token, "secret")).toBeNull();
  });
});
