import { useEffect, useState } from "react";

import {
  getPlayingReplayId,
  listReplayClips,
  playLatestReplay,
  stopReplayPlayback,
  subscribeReplay,
} from "@/lib/replay-buffer";
import "@/styles/dispatch-hud.css";

export function ReplayDock() {
  const [hasClip, setHasClip] = useState(() => listReplayClips().length > 0);
  const [playing, setPlaying] = useState(() => Boolean(getPlayingReplayId()));

  useEffect(() => {
    return subscribeReplay(() => {
      setHasClip(listReplayClips().length > 0);
      setPlaying(Boolean(getPlayingReplayId()));
    });
  }, []);

  return (
    <button
      type="button"
      className={`replay-pill${playing ? " is-playing" : ""}`}
      disabled={!hasClip && !playing}
      aria-label={playing ? "หยุดฟังซ้ำ" : "ฟังซ้ำรายการล่าสุด"}
      onClick={() => {
        if (playing) stopReplayPlayback();
        else playLatestReplay();
      }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 12a9 9 0 1 0 3-6.7" />
        <path d="M3 4v5h5" />
      </svg>
      {playing ? "หยุด" : "ฟังซ้ำ"}
    </button>
  );
}
