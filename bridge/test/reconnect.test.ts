import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  QUOTA_BACKOFF_MS,
  httpUrlFromLiveKitUrl,
  isMinutesQuotaError,
  otherIdentities,
  shouldStayConnected,
  superviseDelayMs,
} from "../src/reconnect.js";

describe("bridge reconnect / demand", () => {
  it("treats the minutes cap as a long backoff", () => {
    assert.equal(isMinutesQuotaError(new Error("429 Too Many Requests - connection minutes limit exceeded")), true);
    assert.equal(superviseDelayMs(new Error("connection minutes limit exceeded"), 0), QUOTA_BACKOFF_MS);
    assert.equal(superviseDelayMs(new Error("socket hang up"), 0), 1000);
    assert.equal(superviseDelayMs(new Error("socket hang up"), 8), 30_000);
  });

  it("stays out of the LiveKit room until a radio user is present, then idles out", () => {
    const now = 1_000_000;
    const empty = shouldStayConnected({ otherIdentities: [], lastNeededAt: 0, now });
    assert.equal(empty.needed, false);
    assert.equal(empty.stay, false);

    const active = shouldStayConnected({ otherIdentities: ["สมชาย"], lastNeededAt: now, now });
    assert.equal(active.needed, true);
    assert.equal(active.stay, true);

    const cooling = shouldStayConnected({
      otherIdentities: [],
      lastNeededAt: now - 10_000,
      now,
      idleMs: 90_000,
    });
    assert.equal(cooling.stay, true);

    const idle = shouldStayConnected({
      otherIdentities: [],
      lastNeededAt: now - 90_000,
      now,
      idleMs: 90_000,
    });
    assert.equal(idle.stay, false);
  });

  it("converts the websocket LiveKit URL and ignores the bot identity", () => {
    assert.equal(httpUrlFromLiveKitUrl("wss://takbai-radio-qr5kbnff.livekit.cloud"), "https://takbai-radio-qr5kbnff.livekit.cloud");
    assert.deepEqual(otherIdentities(["Zello", "สมชาย", "zello"], "Zello"), ["สมชาย"]);
  });
});
