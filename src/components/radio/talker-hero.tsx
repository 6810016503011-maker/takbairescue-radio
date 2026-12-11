import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { displayCallsign, formatTxClock } from "@/lib/dispatch-protocol";
import { getProfile, isZelloIdentity, profilePhotoUrl, useProfiles } from "@/lib/profile-store";
import "@/styles/dispatch-hud.css";

export function TalkerHero(props: {
  token: string;
  myIdentity: string | null;
  activeSpeaker: string | null;
  transmitting: boolean;
  memberRole?: string | null;
  members?: { identity: string; memberRole?: string | null }[];
  channelName: string;
  memberCount: number;
  linked?: boolean;
  onChannels?: () => void;
}) {
  const { profiles } = useProfiles(props.token);
  const liveId = props.transmitting ? props.myIdentity : props.activeSpeaker;
  const [now, setNow] = useState(() => Date.now());
  const startedRef = useRef<number | null>(null);

  useEffect(() => {
    if (!liveId) {
      startedRef.current = null;
      return;
    }
    if (!startedRef.current) startedRef.current = Date.now();
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [liveId]);

  const clock = liveId && startedRef.current ? formatTxClock(now - startedRef.current) : "";
  const profile = liveId ? (getProfile(liveId) ?? profiles[liveId]) : null;
  const role = liveId
    ? (props.memberRole ?? props.members?.find((row) => row.identity === liveId)?.memberRole)
    : null;
  const zello = liveId ? isZelloIdentity(liveId, role) || profile?.unit === "zello" : false;
  const callsign = liveId
    ? zello
      ? liveId.replace(/^zello:/i, "")
      : displayCallsign(profile, liveId)
    : "";
  const photo =
    liveId && !zello && profile && profile.photoVersion > 0 && props.token
      ? profilePhotoUrl(liveId, profile.photoVersion, props.token)
      : null;
  const initials = initialsOf(callsign);
  const talking = Boolean(liveId);
  const mode = props.transmitting ? "is-tx" : talking ? "is-rx" : "is-idle";

  return (
    <div className={`talker-banner ${mode}`} role="status" aria-live="polite">
      {talking ? (
        <div className={`talker-banner__avatar is-live${zello ? " is-zello" : ""}`}>
          {photo ? <img src={photo} alt="" /> : <span>{zello ? "Z" : initials}</span>}
          <i className="talker-banner__dot" aria-hidden="true" />
        </div>
      ) : (
        <div className="talker-banner__logo">
          <img src="/logo-128.webp?v=3" srcSet="/logo-128.webp?v=3 1x, /logo-256.webp?v=3 2x, /logo-512.webp?v=3 3x" alt="" />
          <i className="talker-banner__dot" aria-hidden="true" />
        </div>
      )}
      <div className="talker-banner__text">
        <div className="talker-banner__title">{talking ? callsign : props.channelName}</div>
        <div className="talker-banner__sub">
          {talking
            ? props.channelName
            : props.linked === false
              ? "ยังไม่เชื่อมต่อ"
              : `เชื่อมต่อแล้ว ${props.memberCount} คน`}
        </div>
      </div>
      {talking && clock ? <div className="talker-banner__timer">{clock}</div> : null}
      {props.onChannels ? (
        <button type="button" className="talker-banner__more" onClick={props.onChannels} aria-label="ดูช่องสื่อสาร">
          <ChevronRight />
        </button>
      ) : null}
    </div>
  );
}

function initialsOf(value: string): string {
  const parts = value.trim().split(/[\s._-]+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "");
  return (letters || value.slice(0, 2) || "?").toUpperCase();
}
