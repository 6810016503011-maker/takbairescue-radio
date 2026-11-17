import { TrackSource } from "@livekit/rtc-node";

/** Pause so web clients can apply mute / EOT before the next signaling step. */
export const FLOOR_RELEASE_SETTLE_MS = 250;

export type PublicationSidSource = {
  sid?: string | undefined;
  source?: unknown;
};

/**
 * Collect microphone publication SIDs to unpublish, including a remembered
 * fallback SID in case the local map is already empty or a SID was missing
 * on the publish response at first and appeared later on the publication.
 */
export function localMicrophoneSids(
  publications: Iterable<PublicationSidSource> | undefined,
  fallbackSid: string,
): string[] {
  const sids = new Set<string>();
  if (publications) {
    for (const publication of publications) {
      const sid = publication.sid ?? "";
      if (!sid) continue;
      if (!isMicrophoneSource(publication.source)) continue;
      sids.add(sid);
    }
  }
  if (fallbackSid) sids.add(fallbackSid);
  return [...sids];
}

export function isMicrophoneSource(source: unknown): boolean {
  if (source === undefined || source === null || source === "") return true;
  if (source === TrackSource.SOURCE_MICROPHONE) return true;
  return String(source) === "microphone" || String(source) === "SOURCE_MICROPHONE";
}

export function shouldRecycleParticipant(input: {
  hadPublication: boolean;
  closing: boolean;
  enabled?: boolean;
}): boolean {
  if (input.enabled === false) return false;
  return input.hadPublication && !input.closing;
}

/**
 * Old web `micLive` (deployed test build, before the unpublished-track fix).
 * Used by tests to document why TrackUnsubscribed alone cannot clear the lock:
 * livekit-client emits that event before `publication.track` is cleared, and
 * RemoteTrack.stop() only disables the MediaStreamTrack (readyState stays live).
 */
export function oldWebMicLive(
  publications: Iterable<{
    source?: unknown;
    isMuted?: boolean;
    track?: { mediaStreamTrack?: { readyState?: string } } | undefined;
  }>,
): boolean {
  for (const publication of publications) {
    if (publication.source !== "microphone" || publication.isMuted) continue;
    const media = publication.track?.mediaStreamTrack;
    if (publication.track && media?.readyState !== "ended") return true;
  }
  return false;
}
