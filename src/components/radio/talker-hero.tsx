import { useEffect, useRef, useState } from "react";

import { displayCallsign, displayLabel, formatBangkokTime, formatTxClock } from "@/lib/dispatch-protocol";
import { getProfile, isZelloIdentity, profilePhotoUrl, useProfiles } from "@/lib/profile-store";
import "@/styles/dispatch-hud.css";

export function TalkerHero(props: {
  token: string;
  myIdentity: string | null;
  activeSpeaker: string | null;
  transmitting: boolean;
  memberRole?: string | null;
  members?: { identity: string; memberRole?: string | null }[];
}) {
  const { profiles } = useProfiles(props.token);
  const liveId = props.transmitting ? props.myIdentity : props.activeSpeaker;
  const [now, setNow] = useState(() => Date.now());
  const startedRef = useRef<number | null>(null);
  const lastRef = useRef<{ identity: string; at: number } | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (liveId) {
      if (lastRef.current?.identity !== liveId) startedRef.current = Date.now();
      lastRef.current = { identity: liveId, at: Date.now() };
      return;
    }
    startedRef.current = null;
  }, [liveId]);

  const shown = liveId ?? lastRef.current?.identity ?? null;
  if (!shown) {
    return (
      <div className="talker-hero is-idle" aria-live="polite">
        <div className="talker-hero__photo-wrap is-empty">
          <div className="talker-hero__photo talker-hero__fallback">—</div>
        </div>
        <p className="talker-hero__idle">ยังไม่มีผู้พูด</p>
      </div>
    );
  }

  const profile = getProfile(shown) ?? profiles[shown];
  const role = props.memberRole ?? props.members?.find((row) => row.identity === shown)?.memberRole;
  const zello = isZelloIdentity(shown, role) || profile?.unit === "zello";
  const callsign = zello ? shown.replace(/^zello:/i, "") : displayCallsign(profile, shown);
  const name = zello ? "Zello" : profile?.displayName?.trim() && profile.displayName !== callsign ? profile.displayName : "";
  const live = Boolean(liveId);
  const photo = !zello && profile && profile.photoVersion > 0 && props.token
    ? profilePhotoUrl(shown, profile.photoVersion, props.token)
    : null;
  const initials = initialsOf(callsign);
  const when = lastRef.current ? formatBangkokTime(new Date(lastRef.current.at).toISOString()) : "";
  const clock = live && startedRef.current ? formatTxClock(now - startedRef.current) : "";

  return (
    <div className={`talker-hero${live ? " is-live" : " is-idle"}`} aria-live="polite">
      <div className={`talker-hero__photo-wrap${live ? " is-live" : ""}${zello ? " is-zello" : ""}`}>
        <span className="talker-hero__ring" aria-hidden="true" />
        <span className="talker-hero__sweep" aria-hidden="true" />
        {photo ? (
          <img className="talker-hero__photo" src={photo} alt="" />
        ) : (
          <div className="talker-hero__photo talker-hero__fallback">{zello ? "Z" : initials}</div>
        )}
        {zello ? <span className="talker-hero__badge">Zello</span> : null}
      </div>
      <div className="talker-hero__callsign">{callsign}</div>
      {name ? <div className="talker-hero__name">{name}</div> : null}
      {live ? (
        <>
          <div className="talker-hero__status">กำลังพูด</div>
          <div className="talker-hero__timer">{clock}</div>
        </>
      ) : (
        <p className="talker-hero__idle">พูดล่าสุด {displayLabel(profile, shown)} เมื่อ {when.slice(0, 5) || when}</p>
      )}
    </div>
  );
}

function initialsOf(value: string): string {
  const parts = value.trim().split(/[\s._-]+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "");
  return (letters || value.slice(0, 2) || "?").toUpperCase();
}
