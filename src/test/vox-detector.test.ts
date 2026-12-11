import { describe, expect, it } from "vitest";
import { DEFAULT_VOX, idleVox } from "@/lib/vox";
import { timeDomainRms, voxTick } from "@/lib/vox-detector";

function run(levels: number[], opts: { canTransmit?: boolean; suspendedAt?: number } = {}) {
  let state = { moment: idleVox(), live: false };
  const changes: Array<[number, boolean]> = [];
  levels.forEach((level, i) => {
    const now = i * 50;
    const next = voxTick(state, {
      now,
      level,
      settings: DEFAULT_VOX,
      canTransmit: opts.canTransmit ?? true,
      suspended: opts.suspendedAt !== undefined && i >= opts.suspendedAt,
    });
    state = { moment: next.moment, live: next.live };
    if (next.changed) changes.push([now, next.live]);
  });
  return changes;
}

describe("transport-independent VOX", () => {
  it("opens after 200 ms of voice and closes after the 800 ms hang", () => {
    const levels = [...Array(10).fill(0.2), ...Array(30).fill(0)];
    expect(run(levels)).toEqual([
      [200, true],
      [1300, false],
    ]);
  });

  it("does not open on a busy channel but keeps an open transmission", () => {
    expect(run(Array(20).fill(0.2), { canTransmit: false })).toEqual([]);
  });

  it("gives way to a real PTT press without sending a release", () => {
    expect(run(Array(20).fill(0.2), { suspendedAt: 10 })).toEqual([[200, true]]);
  });

  it("measures byte time-domain RMS like the analyser", () => {
    expect(timeDomainRms(new Uint8Array(64).fill(128))).toBe(0);
    const loud = Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 128 + 64 : 128 - 64));
    expect(timeDomainRms(loud)).toBeCloseTo(0.5, 5);
  });
});
