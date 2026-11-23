import { useEffect, useState } from "react";

import { formatBangkokTime } from "@/lib/dispatch-protocol";
import {
  formatReplayDuration,
  getPlayingReplayId,
  listReplayClips,
  playLatestReplay,
  playReplayClip,
  stopReplayPlayback,
  subscribeReplay,
  type ReplayClip,
} from "@/lib/replay-buffer";
import "@/styles/dispatch-hud.css";

export function ReplayDock() {
  const [clips, setClips] = useState<ReplayClip[]>(() => listReplayClips());
  const [playing, setPlaying] = useState<string | null>(() => getPlayingReplayId());

  useEffect(() => {
    return subscribeReplay(() => {
      setClips(listReplayClips());
      setPlaying(getPlayingReplayId());
    });
  }, []);

  return (
    <section className="replay-dock" aria-label="ฟังซ้ำรายการล่าสุด">
      <div className="replay-dock__head">
        <h3>ฟังซ้ำ</h3>
        <button
          type="button"
          className="replay-dock__latest"
          disabled={clips.length === 0}
          onClick={() => {
            if (playing) stopReplayPlayback();
            else playLatestReplay();
          }}
        >
          {playing ? "หยุด" : "ฟังซ้ำ"}
        </button>
      </div>
      {clips.length === 0 ? (
        <p style={{ margin: "0.6rem 0 0", fontSize: "0.9rem", opacity: 0.8 }}>
          ยังไม่มีรายการที่รับได้ในเครื่องนี้
        </p>
      ) : (
        <ul className="replay-dock__list">
          {clips.map((clip) => {
            const active = playing === clip.id;
            return (
              <li key={clip.id}>
                <button
                  type="button"
                  className={active ? "is-playing" : undefined}
                  onClick={() => (active ? stopReplayPlayback() : playReplayClip(clip.id))}
                  aria-label={`${active ? "หยุด" : "เล่น"} ${clip.speaker}`}
                >
                  <span>
                    {formatBangkokTime(new Date(clip.startedAt).toISOString())} — {clip.speaker}
                  </span>
                  <span>
                    {formatReplayDuration(clip.durationMs)} · {active ? "กำลังเล่น" : "เล่น"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
