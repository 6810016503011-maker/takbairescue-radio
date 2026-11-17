import { describe, expect, it } from "vitest";

import {
  clearActiveIfIdentity,
  micLive,
  pickActiveSpeaker,
  type TalkParticipant,
} from "@/lib/livekit-talk-state";

function participant(identity: string, opts: { muted?: boolean; source?: string; ended?: boolean }): TalkParticipant {
  return {
    identity,
    trackPublications: new Map([
      [
        "mic",
        {
          source: opts.source ?? "microphone",
          isMuted: opts.muted ?? false,
          track: {
            kind: "audio",
            mediaStreamTrack: { readyState: opts.ended ? "ended" : "live" },
          },
        },
      ],
    ]),
  };
}

describe("livekit talk state", () => {
  it("treats a muted or ended microphone as not talking", () => {
    expect(micLive(participant("อาสา", {}))).toBe(true);
    expect(micLive(participant("อาสา", { muted: true }))).toBe(false);
    expect(micLive(participant("อาสา", { ended: true }))).toBe(false);
    expect(micLive(participant("อาสา", { source: "screen_share" }))).toBe(false);
  });

  it("clears the active speaker when that participant mutes or leaves, and ignores muted speakers", () => {
    expect(clearActiveIfIdentity("Zello", "Zello")).toBeNull();
    expect(clearActiveIfIdentity("Zello", "อาสา")).toBe("Zello");
    expect(
      pickActiveSpeaker([
        { identity: "Zello", trackPublications: participant("Zello", { muted: true }).trackPublications },
        { identity: "อาสา", trackPublications: participant("อาสา", {}).trackPublications },
      ]),
    ).toBe("อาสา");
    expect(
      pickActiveSpeaker([
        { identity: "Zello", trackPublications: participant("Zello", { muted: true }).trackPublications },
      ]),
    ).toBeNull();
  });
});
