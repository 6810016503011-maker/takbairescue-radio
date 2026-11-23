/**
 * Sits between every PTT source (screen button, hardware key, Android shell) and the
 * channel: press -> start tone -> open TX; release -> close TX at once -> end tone.
 *
 * - A release during the start tone cancels the press (nothing is sent).
 * - The start tone can hold TX back for at most `maxWaitMs`; after that TX opens anyway.
 * - A stale press (e.g. the button became disabled and never saw its release) never
 *   locks PTT: the next press always works.
 */
export type PttGate = {
  setHeld(held: boolean): void;
  /** Forget any press without sending anything (channel switch, power off). */
  reset(): void;
};

export function createPttGate(input: {
  playStart: () => Promise<void>;
  route: (held: boolean) => void;
  onPress?: () => void;
  onLocalEnd?: () => void;
  maxWaitMs?: number;
}): PttGate {
  const maxWaitMs = input.maxWaitMs ?? 1000;
  let seq = 0;
  let pending = false;
  let live = false;

  function open(mySeq: number) {
    if (mySeq !== seq || !pending) return;
    pending = false;
    live = true;
    input.route(true);
  }

  return {
    setHeld(held) {
      if (held) {
        if (pending) return;
        const mySeq = ++seq;
        pending = true;
        live = false;
        input.onPress?.();
        let tone: Promise<void>;
        try {
          tone = input.playStart();
        } catch {
          tone = Promise.resolve();
        }
        const guard = setTimeout(() => open(mySeq), maxWaitMs);
        void tone
          .catch(() => undefined)
          .then(() => {
            clearTimeout(guard);
            open(mySeq);
          });
        return;
      }
      seq++;
      const wasLive = live;
      pending = false;
      live = false;
      input.route(false);
      if (wasLive) input.onLocalEnd?.();
    },
    reset() {
      seq++;
      pending = false;
      live = false;
    },
  };
}
