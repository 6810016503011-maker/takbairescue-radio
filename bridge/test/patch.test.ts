import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { pcmIsSilent } from "../src/packets.js";
import { CrossPatch } from "../src/patch.js";
import { idleFloor, stepFloor } from "../src/floor.js";
import type { Floor } from "../src/floor.js";

function silentPcm(samples = 320): Int16Array {
  return new Int16Array(samples);
}

function loudPcm(samples = 320): Int16Array {
  const frame = new Int16Array(samples);
  for (let index = 0; index < samples; index += 1) frame[index] = 8000;
  return frame;
}

function makePatch(options?: { maxTalkMs?: number; livekitHangMs?: number; zelloHangMs?: number }) {
  const calls = {
    zelloStart: 0,
    zelloStop: 0,
    zelloSend: 0,
    livekitStart: 0,
    livekitStop: 0,
    livekitSend: 0,
  };
  const timers: { due: number; fn: () => void }[] = [];
  let now = 0;
  const floors: Floor[] = [];
  const patch = new CrossPatch(
    {
      frameSamples: 320,
      header: { sampleRate: 16000, framesPerPacket: 1, frameSizeMs: 20 },
      username: "takbai-link",
      zelloStart: async () => {
        calls.zelloStart += 1;
      },
      zelloSend: () => {
        calls.zelloSend += 1;
      },
      zelloStop: async () => {
        calls.zelloStop += 1;
      },
      livekitStart: async () => {
        calls.livekitStart += 1;
      },
      livekitSend: async () => {
        calls.livekitSend += 1;
      },
      livekitStop: async () => {
        calls.livekitStop += 1;
      },
      encode: () => Uint8Array.of(1),
      decode: () => silentPcm(),
      onFloor: (floor) => {
        floors.push(floor);
      },
    },
    {
      livekitHangMs: options?.livekitHangMs ?? 800,
      zelloHangMs: options?.zelloHangMs ?? 1000,
      maxTalkMs: options?.maxTalkMs ?? 5000,
      clock: {
        setTimeout: (fn, ms) => {
          const timer = { due: now + ms, fn };
          timers.push(timer);
          return timer;
        },
        clearTimeout: (id) => {
          const index = timers.indexOf(id as (typeof timers)[number]);
          if (index >= 0) timers.splice(index, 1);
        },
      },
    },
  );

  function advance(ms: number): void {
    now += ms;
    const due = timers.filter((timer) => timer.due <= now).sort((left, right) => left.due - right.due);
    for (const timer of due) {
      const index = timers.indexOf(timer);
      if (index >= 0) timers.splice(index, 1);
      timer.fn();
    }
  }

  return { patch, calls, advance, floors };
}

describe("pcm silence", () => {
  it("treats empty and zero frames as silent and speech as loud", () => {
    assert.equal(pcmIsSilent(new Int16Array(0)), true);
    assert.equal(pcmIsSilent(silentPcm()), true);
    assert.equal(pcmIsSilent(loudPcm()), false);
  });
});

describe("floor reset", () => {
  it("releases from either holder and is idle when already idle", () => {
    const livekit = stepFloor(idleFloor(), { type: "livekit-start", speaker: "อาสา", priority: false });
    const released = stepFloor(livekit.floor, { type: "reset" });
    assert.equal(released.effect, "release");
    assert.equal(released.floor.holder, "idle");
    const again = stepFloor(released.floor, { type: "reset" });
    assert.equal(again.effect, "ignore");
    const zello = stepFloor(idleFloor(), { type: "zello-start", speaker: "สมชาย" });
    const updated = stepFloor(zello.floor, { type: "zello-start", speaker: "สมหญิง" });
    assert.equal(updated.effect, "ignore");
    assert.equal(updated.floor.holder, "zello");
    if (updated.floor.holder === "zello") assert.equal(updated.floor.speaker, "สมหญิง");
    const stop = stepFloor(updated.floor, { type: "zello-stop", speaker: "สมหญิง" });
    assert.equal(stop.effect, "release");
    const idleStop = stepFloor(stop.floor, { type: "zello-stop", speaker: "สมหญิง" });
    assert.equal(idleStop.effect, "ignore");
  });
});

describe("cross patch hangups", () => {
  it("sends Zello stop_stream after silence, and does not restart on more silence", async () => {
    const { patch, calls, advance } = makePatch();
    patch.livekitStart("อาสา", false);
    await Promise.resolve();
    patch.livekitFrame("อาสา", loudPcm(320));
    assert.equal(patch.state.holder, "livekit");
    assert.equal(calls.zelloStart, 1);
    patch.livekitFrame("อาสา", silentPcm(320));
    advance(799);
    assert.equal(calls.zelloStop, 0);
    advance(2);
    assert.equal(calls.zelloStop, 1);
    assert.equal(patch.state.holder, "idle");
    patch.livekitFrame("อาสา", silentPcm(320));
    assert.equal(patch.state.holder, "idle");
    assert.equal(calls.zelloStart, 1);
  });

  it("ignores frames after mute/stop until a new talk start, even if they are loud leftover", async () => {
    const { patch, calls } = makePatch();
    patch.livekitStart("อาสา", false);
    await Promise.resolve();
    patch.livekitFrame("อาสา", loudPcm(320));
    patch.livekitStop("อาสา");
    await Promise.resolve();
    assert.equal(calls.zelloStop, 1);
    assert.equal(patch.state.holder, "idle");
    patch.livekitFrame("อาสา", loudPcm(320));
    assert.equal(patch.state.holder, "idle");
    assert.equal(calls.zelloStart, 1);
  });

  it("releases LiveKit when Zello packets stop arriving, even without on_stream_stop", async () => {
    const { patch, calls, advance } = makePatch();
    patch.zelloStart("สมชาย", 7);
    await Promise.resolve();
    assert.equal(calls.livekitStart, 1);
    patch.zelloAudio(7, Uint8Array.of(1, 2));
    assert.equal(calls.livekitSend, 1);
    advance(999);
    assert.equal(calls.livekitStop, 0);
    advance(2);
    assert.equal(calls.livekitStop, 1);
    assert.equal(patch.state.holder, "idle");
    patch.zelloStop(7);
    assert.equal(calls.livekitStop, 1);
  });

  it("accepts a new Zello stream id after a missed stop and still releases on the new stop", async () => {
    const { patch, calls } = makePatch();
    patch.zelloStart("สมชาย", 1);
    await Promise.resolve();
    patch.zelloAudio(1, Uint8Array.of(1));
    patch.zelloStart("สมชาย", 2);
    patch.zelloAudio(2, Uint8Array.of(1));
    patch.zelloStop(2);
    await Promise.resolve();
    assert.equal(calls.livekitStart, 1);
    assert.equal(calls.livekitStop, 1);
    assert.equal(patch.state.holder, "idle");
  });

  it("releases the floor when the max talk duration is reached", async () => {
    const { patch, calls, advance } = makePatch({ maxTalkMs: 1000 });
    patch.livekitStart("อาสา", false);
    await Promise.resolve();
    patch.livekitFrame("อาสา", loudPcm(320));
    advance(700);
    patch.livekitFrame("อาสา", loudPcm(320));
    assert.equal(calls.zelloStop, 0);
    assert.equal(patch.state.holder, "livekit");
    advance(301);
    assert.equal(calls.zelloStop, 1);
    assert.equal(patch.state.holder, "idle");
  });
});
