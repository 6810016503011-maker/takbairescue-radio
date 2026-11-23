import { afterEach, describe, expect, it, vi } from "vitest";

import { createPttGate } from "@/lib/ptt-gate";
import { parseToneSettings, startToneWaitMs, toneFileError, TONE_MAX_BYTES } from "@/lib/ptt-tones";

describe("tone settings", () => {
  it("defaults to on with the system tone", () => {
    expect(parseToneSettings(null)).toEqual({ enabled: true, custom: false, fileName: null });
    expect(parseToneSettings("not json")).toEqual({ enabled: true, custom: false, fileName: null });
  });

  it("migrates the old end-tone format", () => {
    expect(parseToneSettings(JSON.stringify({ enabled: true, choice: "off" })).enabled).toBe(false);
    expect(parseToneSettings(JSON.stringify({ enabled: true, choice: "custom" }))).toEqual({
      enabled: true,
      custom: true,
      fileName: "เสียงของฉัน",
    });
    expect(parseToneSettings(JSON.stringify({ enabled: false, choice: "default" }))).toEqual({
      enabled: false,
      custom: false,
      fileName: null,
    });
  });

  it("round-trips custom file and restore default", () => {
    const custom = { enabled: true, custom: true, fileName: "beep.mp3" };
    expect(parseToneSettings(JSON.stringify(custom))).toEqual(custom);
    expect(parseToneSettings(JSON.stringify({ ...custom, custom: false, fileName: null }))).toEqual(
      {
        enabled: true,
        custom: false,
        fileName: null,
      },
    );
  });
});

describe("tone file validation", () => {
  const file = (name: string, type: string, size = 4000) => ({ name, type, size });
  it("accepts short audio files", () => {
    expect(toneFileError(file("a.mp3", "audio/mpeg"), 0.4)).toBeNull();
    expect(toneFileError(file("a.m4a", ""), 2.9)).toBeNull();
  });
  it("rejects non-audio, big, long or undecodable files", () => {
    expect(toneFileError(file("a.pdf", "application/pdf"), 1)).not.toBeNull();
    expect(toneFileError(file("a.mp3", "audio/mpeg", TONE_MAX_BYTES + 1), 1)).not.toBeNull();
    expect(toneFileError(file("a.mp3", "audio/mpeg"), 3.5)).not.toBeNull();
    expect(toneFileError(file("a.mp3", "audio/mpeg"), null)).not.toBeNull();
    expect(toneFileError(file("a.mp3", "audio/mpeg", 0), 1)).not.toBeNull();
  });
  it("never holds TX back more than 1 s", () => {
    expect(startToneWaitMs(0.235)).toBe(235);
    expect(startToneWaitMs(2.8)).toBe(1000);
    expect(startToneWaitMs(null)).toBe(0);
  });
});

describe("PTT gate", () => {
  afterEach(() => vi.useRealTimers());

  it("opens TX only after the start tone", async () => {
    vi.useFakeTimers();
    const route = vi.fn();
    let finish = () => undefined as void;
    const gate = createPttGate({
      playStart: () => new Promise<void>((resolve) => (finish = resolve)),
      route,
    });
    gate.setHeld(true);
    expect(route).not.toHaveBeenCalled();
    finish();
    await vi.runAllTimersAsync();
    expect(route).toHaveBeenCalledWith(true);
  });

  it("opens TX after 1 s even if the tone hangs", async () => {
    vi.useFakeTimers();
    const route = vi.fn();
    const gate = createPttGate({ playStart: () => new Promise<void>(() => undefined), route });
    gate.setHeld(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(route).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(route).toHaveBeenCalledWith(true);
  });

  it("a failing tone still lets TX open", async () => {
    const route = vi.fn();
    const gate = createPttGate({ playStart: () => Promise.reject(new Error("decode")), route });
    gate.setHeld(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(route).toHaveBeenCalledWith(true);
    const throwing = createPttGate({
      playStart: () => {
        throw new Error("sync");
      },
      route,
    });
    route.mockClear();
    throwing.setHeld(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(route).toHaveBeenCalledWith(true);
  });

  it("release during the tone cancels the press", async () => {
    vi.useFakeTimers();
    const route = vi.fn();
    const gate = createPttGate({
      playStart: () => new Promise<void>((resolve) => setTimeout(resolve, 200)),
      route,
    });
    gate.setHeld(true);
    gate.setHeld(false);
    await vi.runAllTimersAsync();
    expect(route.mock.calls).toEqual([[false]]);
  });

  it("a new press always works after a lost release", async () => {
    vi.useFakeTimers();
    const route = vi.fn();
    const gate = createPttGate({ playStart: () => Promise.resolve(), route });
    gate.setHeld(true);
    await vi.runAllTimersAsync();
    gate.reset();
    gate.setHeld(true);
    await vi.runAllTimersAsync();
    expect(route.mock.calls).toEqual([[true], [true]]);
  });
});
