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
      {playing ? "หยุด" : "ฟังซ้ำ"}
    </button>
  );
}
