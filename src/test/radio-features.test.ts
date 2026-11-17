import { describe, expect, it } from "vitest";

import { litSegments, rmsToDisplay, segmentColor, smoothLevel } from "@/lib/audio-meter";
import {
  keyMatches,
  mappingFromGamepad,
  mappingFromKey,
  parseHardwarePtt,
} from "@/lib/hardware-ptt";
import { memberRoleOf } from "@/hooks/use-livekit-radio";

describe("audio meter", () => {
  it("maps silence to 0 and full scale to 1", () => {
    expect(rmsToDisplay(0)).toBe(0);
    expect(rmsToDisplay(1)).toBe(1);
    expect(rmsToDisplay(0.1)).toBeCloseTo(2 / 3, 2);
  });
  it("colours segments green → yellow → orange → red", () => {
    expect([0, 4, 5, 6, 7, 8, 9].map((i) => segmentColor(i))).toEqual([
      "green",
      "green",
      "yellow",
      "yellow",
      "orange",
      "orange",
      "red",
    ]);
    expect(litSegments(0)).toBe(0);
    expect(litSegments(1)).toBe(10);
  });
  it("rises instantly and decays to 0", () => {
    expect(smoothLevel(0.2, 0.9)).toBe(0.9);
    let level = 0.9;
    for (let i = 0; i < 40; i += 1) level = smoothLevel(level, 0);
    expect(level).toBe(0);
  });
});

describe("hardware PTT mapping", () => {
  it("matches by code, then key, then keyCode", () => {
    const mapping = mappingFromKey({ code: "F9", key: "F9", keyCode: 120 });
    expect(keyMatches(mapping, { code: "F9", key: "F9", keyCode: 120 })).toBe(true);
    expect(keyMatches(mapping, { code: "F8", key: "F8", keyCode: 119 })).toBe(false);
    const legacy = mappingFromKey({ code: "", key: "Unidentified", keyCode: 286 });
    expect(keyMatches(legacy, { code: "", key: "Unidentified", keyCode: 286 })).toBe(true);
    expect(keyMatches(legacy, { code: "", key: "Unidentified", keyCode: 287 })).toBe(false);
  });
  it("round-trips through storage", () => {
    const key = mappingFromKey({ code: "MediaPlayPause", key: "MediaPlayPause", keyCode: 179 });
    expect(parseHardwarePtt(JSON.stringify(key))).toEqual(key);
    const pad = mappingFromGamepad(3, "PTT Button (Vendor: 1234)");
    expect(parseHardwarePtt(JSON.stringify(pad))).toEqual(pad);
    expect(parseHardwarePtt("{bad")).toBeNull();
  });
});

describe("member role", () => {
  it("uses the server-set admin attribute", () => {
    expect(
      memberRoleOf({ identity: "A", attributes: { radioAdmin: "1", radioRole: "priority" } }),
    ).toBe("admin");
    expect(
      memberRoleOf({ identity: "B", attributes: { radioAdmin: "0", radioRole: "regular" } }),
    ).toBe("user");
    expect(memberRoleOf({ identity: "Zello", name: "Zello", attributes: {} })).toBe("zello");
    expect(
      memberRoleOf({ identity: "Zello", attributes: { radioAdmin: "0", radioRole: "regular" } }),
    ).toBe("user");
  });
});
