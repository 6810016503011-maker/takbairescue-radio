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

function quietSpeech(samples = 320, offset = 0, amplitude = 400): Int16Array {
  // Speech-like level well under the old -36 dBFS (RMS 512) cut-off: RMS ~ amplitude / sqrt(2).
  const frame = new Int16Array(samples);
  for (let index = 0; index < samples; index += 1) {
    frame[index] = Math.round(amplitude * Math.sin((2 * Math.PI * 220 * (offset + index)) / 16000));
  }
  return frame;
}

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function makePatch(options?: { maxTalkMs?: number; releaseHangMs?: number; silenceSafetyMs?: number; zelloHangMs?: number }) {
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
      releaseHangMs: options?.releaseHangMs ?? 400,
      silenceSafetyMs: options?.silenceSafetyMs ?? 60_000,
      zelloHangMs: options?.zelloHangMs ?? 1000,
      maxTalkMs: options?.maxTalkMs ?? 90_000,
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
        now: () => now,
      },
    },
  );

  function advance(ms: number): void {
    const target = now + ms;
    // Fire timers in order, including ones scheduled by other timers (the pacer reschedules itself).
    for (;;) {
      const next = timers.filter((timer) => timer.due <= target).sort((left, right) => left.due - right.due)[0];
      if (!next) break;
      timers.splice(timers.indexOf(next), 1);
      now = Math.max(now, next.due);
      next.fn();
    }
    now = target;
  }

  /** Feed the patch like LiveKit's AudioStream does: one 10 ms chunk (160 samples) at a time, in real time. */
  function talk(speaker: string, ms: number, chunk: (offset: number) => Int16Array): void {
    for (let elapsed = 0; elapsed < ms; elapsed += 10) {
      patch.livekitFrame(speaker, chunk(elapsed * 16));
      advance(10);
    }
  }

  /** Simulate a blocked event loop: time passes without timers firing, then they all fire late. */
  function stall(ms: number): void {
    now += ms;
    advance(0);
  }

  return { patch, calls, advance, floors, talk, stall };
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
  it("keeps the Zello stream open for a 15 s quiet transmission until PTT is released", async () => {
    const { patch, calls, advance, talk } = makePatch();
    patch.livekitStart("อาสา", false);
    await flush();
    assert.equal(calls.zelloStart, 1);
    talk("อาสา", 15_000, (offset) => quietSpeech(160, offset));
    assert.equal(calls.zelloStop, 0);
    assert.equal(patch.state.holder, "livekit");
    // Real-time pacing: one 20 ms frame per tick, ~750 frames for 15 s.
    assert.ok(calls.zelloSend >= 745 && calls.zelloSend <= 752, `sent ${calls.zelloSend}`);
    patch.livekitStop("อาสา", "mute");
    advance(399);
    assert.equal(calls.zelloStop, 0);
    advance(2);
    await flush();
    assert.equal(calls.zelloStop, 1);
    assert.equal(patch.state.holder, "idle");
  });

  it("does not cut on long pauses or digital silence while PTT is held", async () => {
    const { patch, calls, advance, talk } = makePatch();
    patch.livekitStart("อาสา", false);
    await flush();
    talk("อาสา", 1000, (offset) => quietSpeech(160, offset));
    talk("อาสา", 5000, () => silentPcm(160));
    advance(3000); // DTX: no frames at all for 3 s
    talk("อาสา", 1000, (offset) => quietSpeech(160, offset));
    assert.equal(calls.zelloStop, 0);
    assert.equal(patch.state.holder, "livekit");
    // Filler keeps the Zello stream ticking in real time during the 3 s gap.
    assert.ok(calls.zelloSend >= 490, `sent ${calls.zelloSend}`);
  });

  it("re-pressing PTT inside the release hang keeps the same Zello stream", async () => {
    const { patch, calls, advance, talk } = makePatch();
    patch.livekitStart("อาสา", false);
    await flush();
    talk("อาสา", 500, (offset) => quietSpeech(160, offset));
    patch.livekitStop("อาสา", "mute");
    advance(200);
    patch.livekitStart("อาสา", false);
    advance(1000);
    await flush();
    assert.equal(calls.zelloStart, 1);
    assert.equal(calls.zelloStop, 0);
    assert.equal(patch.state.holder, "livekit");
  });

  it("releases a stuck PTT after the long silence safety timeout", async () => {
    const { patch, calls, advance } = makePatch({ silenceSafetyMs: 60_000, maxTalkMs: 90_000 });
    patch.livekitStart("อาสา", false);
    await flush();
    advance(59_000);
    assert.equal(calls.zelloStop, 0);
    advance(1_001);
    await flush();
    assert.equal(calls.zelloStop, 1);
    assert.equal(patch.state.holder, "idle");
    patch.livekitFrame("อาสา", loudPcm(160));
    assert.equal(patch.state.holder, "idle");
  });

  it("catches up after an event-loop stall instead of dropping the backlog", async () => {
    const { patch, calls, stall } = makePatch();
    patch.livekitStart("อาสา", false);
    await flush();
    const before = calls.zelloSend;
    for (let index = 0; index < 20; index += 1) patch.livekitFrame("อาสา", loudPcm(320));
    stall(400); // one late tick covering 400 ms
    assert.ok(calls.zelloSend - before >= 20, `sent ${calls.zelloSend - before}`);
  });

  it("paces a burst of queued frames to Zello in real time", async () => {
    const { patch, calls, advance } = makePatch();
    patch.livekitStart("อาสา", false);
    for (let index = 0; index < 10; index += 1) patch.livekitFrame("อาสา", loudPcm(320));
    await flush();
    const afterStart = calls.zelloSend;
    assert.equal(afterStart, 1);
    advance(100);
    assert.equal(calls.zelloSend, 6);
  });

  it("ignores frames after mute/stop until a new talk start, even if they are loud leftover", async () => {
    const { patch, calls, advance } = makePatch();
    patch.livekitStart("อาสา", false);
    await Promise.resolve();
    patch.livekitFrame("อาสา", loudPcm(320));
    patch.livekitStop("อาสา");
    advance(401);
    await flush();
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
    await flush();
    patch.livekitFrame("อาสา", loudPcm(320));
    advance(700);
    patch.livekitFrame("อาสา", loudPcm(320));
    assert.equal(calls.zelloStop, 0);
    assert.equal(patch.state.holder, "livekit");
    advance(301);
    await flush();
    assert.equal(calls.zelloStop, 1);
    assert.equal(patch.state.holder, "idle");
  });
});
