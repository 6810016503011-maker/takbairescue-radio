import { useCallback, useEffect, useRef, useState } from "react";

import {
  keyMatches,
  mappingFromGamepad,
  mappingFromKey,
  readHardwarePtt,
  reservedLearningKey,
  writeHardwarePtt,
  type HardwarePttMapping,
} from "@/lib/hardware-ptt";

declare global {
  interface Window {
    /** Hook for the Android shell / other native code: press and release the same PTT as the on-screen button. */
    __radioHardwarePtt?: { press(): void; release(): void; held(): boolean };
  }
}

/**
 * Hardware PTT: a mapped key or gamepad button drives `onHeld(true/false)`,
 * which must be the exact same handler as the on-screen PTT button.
 * Safety: TX is released on window blur, page hide, gamepad disconnect,
 * Bluetooth/USB input device loss (detected as blur/disconnect), and when the
 * mapping is changed or cleared.
 */
export function useHardwarePtt(input: { onHeld: (held: boolean) => void; canPress: boolean }) {
  const [mapping, setMapping] = useState<HardwarePttMapping | null>(null);
  const [learning, setLearning] = useState(false);
  const [pressed, setPressed] = useState(false);
  const mappingRef = useRef<HardwarePttMapping | null>(null);
  const learningRef = useRef(false);
  const heldRef = useRef(false);
  const onHeldRef = useRef(input.onHeld);
  const canPressRef = useRef(input.canPress);
  onHeldRef.current = input.onHeld;
  canPressRef.current = input.canPress;

  const press = useCallback(() => {
    setPressed(true);
    if (heldRef.current || !canPressRef.current) return;
    heldRef.current = true;
    onHeldRef.current(true);
  }, []);

  const release = useCallback(() => {
    setPressed(false);
    if (!heldRef.current) return;
    heldRef.current = false;
    onHeldRef.current(false);
  }, []);

  useEffect(() => {
    const saved = readHardwarePtt();
    mappingRef.current = saved;
    setMapping(saved);
  }, []);

  const save = useCallback(
    (next: HardwarePttMapping | null) => {
      release();
      mappingRef.current = next;
      learningRef.current = false;
      setLearning(false);
      setMapping(next);
      writeHardwarePtt(next);
    },
    [release],
  );

  const startLearning = useCallback(() => {
    release();
    learningRef.current = true;
    setLearning(true);
  }, [release]);

  const cancelLearning = useCallback(() => {
    learningRef.current = false;
    setLearning(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (learningRef.current) {
        if (event.key === "Escape") {
          event.preventDefault();
          learningRef.current = false;
          setLearning(false);
          return;
        }
        if (reservedLearningKey(event)) return;
        const next = mappingFromKey(event);
        if (!next) return;
        event.preventDefault();
        event.stopPropagation();
        save(next);
        return;
      }
      if (!keyMatches(mappingRef.current, event)) return;
      if (typingTarget(event.target) && event.key.length === 1) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      press();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!keyMatches(mappingRef.current, event)) return;
      event.preventDefault();
      event.stopPropagation();
      release();
    };
    const onLost = () => release();
    const onVisibility = () => {
      if (document.visibilityState !== "visible") release();
    };
    const onGamepadGone = (event: GamepadEvent) => {
      const current = mappingRef.current;
      if (
        current?.type === "gamepad" &&
        (!current.gamepadId || event.gamepad.id === current.gamepadId)
      ) {
        release();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onLost);
    window.addEventListener("pagehide", onLost);
    window.addEventListener("gamepaddisconnected", onGamepadGone);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onLost);
      window.removeEventListener("pagehide", onLost);
      window.removeEventListener("gamepaddisconnected", onGamepadGone);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [press, release, save]);

  // Gamepad-type HID buttons have no key events: poll while mapped or learning.
  const pollGamepad = mapping?.type === "gamepad" || learning;
  useEffect(() => {
    if (!pollGamepad || typeof navigator === "undefined" || !navigator.getGamepads) return;
    const baseline = new Map<string, boolean[]>();
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const pads = Array.from(navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad =>
        Boolean(pad && pad.connected),
      );
      const current = mappingRef.current;
      if (learningRef.current) {
        for (const pad of pads) {
          const states = pad.buttons.map((button) => button.pressed);
          const before = baseline.get(pad.id);
          baseline.set(pad.id, states);
          if (!before) continue;
          const index = states.findIndex((down, at) => down && !before[at]);
          if (index >= 0) {
            save(mappingFromGamepad(index, pad.id));
            return;
          }
        }
        return;
      }
      if (current?.type !== "gamepad") return;
      const pad = pads.find(
        (candidate) => !current.gamepadId || candidate.id === current.gamepadId,
      );
      const down = Boolean(pad?.buttons[current.button]?.pressed);
      if (down && !heldRef.current) press();
      else if (!down && heldRef.current) release();
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [pollGamepad, press, release, save]);

  useEffect(() => {
    window.__radioHardwarePtt = { press, release, held: () => heldRef.current };
    return () => {
      release();
      delete window.__radioHardwarePtt;
    };
  }, [press, release]);

  return {
    mapping,
    learning,
    pressed,
    startLearning,
    cancelLearning,
    clear: () => save(null),
  };
}

function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}
