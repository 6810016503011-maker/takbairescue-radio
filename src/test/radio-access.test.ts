import { describe, expect, it } from "vitest";

import { canTransmitOverRadio, type RadioConnectionState } from "@/lib/radio-console-state";
import {
  accessCodesMatch,
  evaluateRadioAccess,
  mapLiveKitConnection,
  micEnabledForPtt,
  normalizeCallsign,
  normalizeLiveKitUrl,
  normalizeRoomName,
  radioLoginErrorMessage,
} from "@/lib/radio-access";

describe("radio access", () => {
  it("accepts a Thai callsign and the shared code", () => {
    const decision = evaluateRadioAccess(
      { callsign: "  หน่วย 1  ", accessCode: "team-code" },
      "team-code",
    );
    expect(decision).toEqual({ ok: true, identity: "หน่วย 1" });
  });

  it("rejects a bad callsign before trusting the code", () => {
    expect(evaluateRadioAccess({ callsign: "  ", accessCode: "team-code" }, "team-code")).toEqual({
      ok: false,
      error: "invalid_callsign",
    });
    expect(normalizeCallsign("a".repeat(33))).toBeNull();
  });

  it("rejects a wrong code and a missing server code", () => {
    expect(evaluateRadioAccess({ callsign: "unit-1", accessCode: "nope" }, "team-code")).toEqual({
      ok: false,
      error: "invalid_code",
    });
    expect(evaluateRadioAccess({ callsign: "unit-1", accessCode: "team-code" }, undefined)).toEqual(
      { ok: false, error: "not_configured" },
    );
    expect(evaluateRadioAccess({ callsign: "unit-1", accessCode: "team-code" }, "   ")).toEqual({
      ok: false,
      error: "not_configured",
    });
  });

  it("does not treat an empty code as a match", () => {
    expect(accessCodesMatch("", "")).toBe(false);
    expect(accessCodesMatch("team-code", "team-code")).toBe(true);
    expect(accessCodesMatch("team-code", "team-codf")).toBe(false);
  });
});

describe("livekit url and room", () => {
  it("turns an https project url into a websocket url", () => {
    expect(normalizeLiveKitUrl("https://rescue.livekit.cloud")).toBe("wss://rescue.livekit.cloud");
    expect(normalizeLiveKitUrl("ws://127.0.0.1:7880")).toBe("ws://127.0.0.1:7880");
    expect(normalizeLiveKitUrl("ftp://example.com")).toBeNull();
  });

  it("falls back to the default room and rejects unsafe names", () => {
    expect(normalizeRoomName(undefined, "rescue-takbai")).toBe("rescue-takbai");
    expect(normalizeRoomName("  team_1 ", "rescue-takbai")).toBe("team_1");
    expect(normalizeRoomName("ห้องหลัก", "rescue-takbai")).toBeNull();
  });
});

describe("livekit connection mapping", () => {
  it("stays offline until the radio is powered", () => {
    expect(mapLiveKitConnection("connected", false)).toBe("offline");
  });

  it("follows the livekit state while powered", () => {
    expect(mapLiveKitConnection("connecting", true)).toBe("connecting");
    expect(mapLiveKitConnection("connected", true)).toBe("connected");
    expect(mapLiveKitConnection("reconnecting", true)).toBe("reconnecting");
    expect(mapLiveKitConnection("signalReconnecting", true)).toBe("reconnecting");
    expect(mapLiveKitConnection("disconnected", true)).toBe("offline");
  });
});

describe("ptt microphone gate", () => {
  const states: RadioConnectionState[] = ["connected", "connecting", "reconnecting", "offline"];

  it("opens the mic only while PTT is held and the existing safety rule allows it", () => {
    for (const connection of states) {
      for (const powered of [true, false]) {
        for (const pttHeld of [true, false]) {
          expect(micEnabledForPtt({ pttHeld, connection, powered })).toBe(
            pttHeld && canTransmitOverRadio(connection, powered),
          );
        }
      }
    }
  });
});

describe("login error copy", () => {
  it("does not reveal the expected access code", () => {
    expect(radioLoginErrorMessage("invalid_code")).not.toContain("team-code");
    expect(radioLoginErrorMessage("invalid_code").length).toBeGreaterThan(0);
  });
});
