import { useEffect, useRef, useState } from "react";

import { rmsToDisplay, smoothLevel, TrackLevelReader } from "@/lib/audio-meter";

export type MeterTracks = { rx: MediaStreamTrack[]; tx: MediaStreamTrack[] };

/**
 * Real-time RX/TX levels (0..1 display scale) taken from real audio.
 * - `getTracks`: the live LiveKit tracks currently being played (rx) and sent (tx).
 * - `external`: raw RMS levels from a path that already measures its own frames
 *   (the backup WebSocket channel); when given, tracks are not read.
 * TX is forced to 0 whenever `txActive` is false (PTT released).
 */
export function useAudioLevels(input: {
  enabled: boolean;
  txActive: boolean;
  getTracks: () => MeterTracks;
  external: { rx: number; tx: number } | null;
}) {
  const [levels, setLevels] = useState({ rx: 0, tx: 0 });
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    if (!input.enabled) {
      setLevels({ rx: 0, tx: 0 });
      return;
    }
    const rxReader = new TrackLevelReader();
    const txReader = new TrackLevelReader();
    const resume = () => {
      rxReader.resume();
      txReader.resume();
    };
    document.addEventListener("pointerdown", resume, true);
    document.addEventListener("keydown", resume, true);
    let shown = { rx: 0, tx: 0 };
    const timer = window.setInterval(() => {
      const current = latest.current;
      let rawRx = 0;
      let rawTx = 0;
      if (current.external) {
        rawRx = current.external.rx;
        rawTx = current.external.tx;
        rxReader.read([]);
        txReader.read([]);
      } else {
        const tracks = current.getTracks();
        rawRx = rxReader.read(tracks.rx);
        rawTx = current.txActive ? txReader.read(tracks.tx) : txReader.read([]);
      }
      const next = {
        rx: smoothLevel(shown.rx, rmsToDisplay(rawRx)),
        tx: current.txActive ? smoothLevel(shown.tx, rmsToDisplay(rawTx)) : 0,
      };
      if (Math.abs(next.rx - shown.rx) > 0.004 || Math.abs(next.tx - shown.tx) > 0.004) {
        shown = next;
        setLevels(next);
      } else if (next.rx === 0 && next.tx === 0 && (shown.rx !== 0 || shown.tx !== 0)) {
        shown = next;
        setLevels(next);
      }
    }, 50);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("pointerdown", resume, true);
      document.removeEventListener("keydown", resume, true);
      rxReader.close();
      txReader.close();
      setLevels({ rx: 0, tx: 0 });
    };
  }, [input.enabled]);

  return input.txActive ? levels : { rx: levels.rx, tx: 0 };
}
