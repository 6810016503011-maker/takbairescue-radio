import { describe, expect, it } from "vitest";
import { canTransmitOverRadio, radioConnectionLabel } from "@/lib/radio-console-state";

describe("radio transmission safety", () => {
  it("does not allow transmission while offline even when powered", () => {
    expect(canTransmitOverRadio("offline", true)).toBe(false);
  });

  it("does not allow transmission before the radio is powered on", () => {
    expect(canTransmitOverRadio("connected", false)).toBe(false);
  });

  it("allows transmission only when the radio is connected and powered", () => {
    expect(canTransmitOverRadio("connected", true)).toBe(true);
  });
});

describe("radio connection labels", () => {
  it("shows a clear reconnecting status", () => {
    expect(radioConnectionLabel("reconnecting")).toBe("กำลังลองเชื่อมต่อใหม่");
  });
});
