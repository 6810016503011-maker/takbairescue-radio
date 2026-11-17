export type TalkPublication = {
  source?: unknown;
  isMuted?: boolean;
  muted?: boolean;
  track?: { kind?: string; mediaStreamTrack?: { readyState?: string } };
};

export type TalkParticipant = {
  identity: string;
  isLocal?: boolean | undefined;
  trackPublications: Map<string, TalkPublication> | Iterable<TalkPublication>;
};

export function publicationIsMuted(publication: TalkPublication): boolean {
  return publication.isMuted === true || publication.muted === true;
}

export function micLive(participant: TalkParticipant): boolean {
  const publications =
    participant.trackPublications instanceof Map
      ? [...participant.trackPublications.values()]
      : [...participant.trackPublications];
  for (const publication of publications) {
    const source = String(publication.source ?? "");
    if (source && source !== "microphone") continue;
    if (publicationIsMuted(publication)) continue;
    const track = publication.track;
    const media = track?.mediaStreamTrack;
    if (track && media?.readyState !== "ended") return true;
    if (track && !media) return true;
  }
  return false;
}

export function pickActiveSpeaker(
  speakers: Array<{ identity: string; isLocal?: boolean } & Partial<TalkParticipant> & { trackPublications?: TalkParticipant["trackPublications"] }>,
): string | null {
  const live = speakers.find((speaker) => {
    if (!speaker.trackPublications) return true;
    return micLive({
      identity: speaker.identity,
      trackPublications: speaker.trackPublications,
    });
  });
  return live?.identity ?? null;
}

export function clearActiveIfIdentity(current: string | null, stoppedIdentity: string): string | null {
  return current === stoppedIdentity ? null : current;
}
