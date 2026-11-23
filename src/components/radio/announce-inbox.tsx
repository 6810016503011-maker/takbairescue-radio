import { useEffect, useMemo, useState } from "react";

import { ackAnnouncement, fetchDispatchState } from "@/lib/dispatch-client";
import type { DispatchAnnouncement } from "@/lib/dispatch-protocol";
import { displayLabel, formatBangkokTime } from "@/lib/dispatch-protocol";
import { getProfile } from "@/lib/profile-store";
import "@/styles/dispatch-hud.css";

export function AnnounceInbox(props: { token: string; identity: string | null }) {
  const [items, setItems] = useState<DispatchAnnouncement[]>([]);
  const [acked, setAcked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!props.token) return;
    let cancelled = false;
    const load = async () => {
      const state = await fetchDispatchState(props.token);
      if (!cancelled && state) setItems(state.announcements);
    };
    void load();
    const id = window.setInterval(() => void load(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [props.token]);

  const pending = useMemo(() => {
    const me = props.identity;
    return items.find((item) => {
      if (acked.has(item.id)) return false;
      if (me && item.acks?.some((row) => row.identity === me)) return false;
      return true;
    });
  }, [acked, items, props.identity]);

  if (!pending) return null;
  const from = displayLabel(getProfile(pending.from), pending.from);
  return (
    <div className="announce-modal" role="alertdialog" aria-labelledby="announce-modal-title">
      <div className={`announce-modal__card${pending.priority ? " is-urgent" : ""}`}>
        <h2 id="announce-modal-title">{pending.priority ? "ประกาศด่วน" : "ประกาศ"}</h2>
        <p className="text-xs opacity-70">{from} · {formatBangkokTime(pending.at)}</p>
        <p>{pending.text}</p>
        <button
          type="button"
          onClick={() => {
            setAcked((current) => new Set(current).add(pending.id));
            void ackAnnouncement(props.token, pending.id);
          }}
        >
          รับทราบ
        </button>
      </div>
    </div>
  );
}
