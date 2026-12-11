import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TrackSource } from "@livekit/rtc-node";

import {
  localMicrophoneSids,
  oldWebMicLive,
  shouldRecycleParticipant,
} from "../src/livekit-release.ts";

describe("localMicrophoneSids", () => {
  it("includes remembered SID and microphone publications, skipping others", () => {
    const sids = localMicrophoneSids(
      [
        { sid: "TR_mic", source: TrackSource.SOURCE_MICROPHONE },
        { sid: "TR_cam", source: TrackSource.SOURCE_CAMERA },
        { sid: "", source: TrackSource.SOURCE_MICROPHONE },
      ],
      "TR_fallback",
    );
    assert.deepEqual(sids, ["TR_mic", "TR_fallback"]);
  });

  it("still unpublishes the fallback SID when the local map is empty", () => {
    assert.deepEqual(localMicrophoneSids([], "TR_remembered"), ["TR_remembered"]);
    assert.deepEqual(localMicrophoneSids(undefined, ""), []);
  });
});

describe("shouldRecycleParticipant", () => {
  it("recycles only after a published Zello track and never while closing", () => {
    assert.equal(shouldRecycleParticipant({ hadPublication: true, closing: false }), true);
    assert.equal(shouldRecycleParticipant({ hadPublication: false, closing: false }), false);
    assert.equal(shouldRecycleParticipant({ hadPublication: true, closing: true }), false);
    assert.equal(shouldRecycleParticipant({ hadPublication: true, closing: false, enabled: false }), false);
  });
});

describe("old web micLive at TrackUnsubscribed", () => {
  const livePub = {
    source: "microphone",
    isMuted: false,
    track: { mediaStreamTrack: { readyState: "live" as const } },
  };

  it("stays locked when livekit-client emits unsubscribed before clearing the track", () => {
    // RemoteTrack.stop() only sets enabled=false; readyState stays "live".
    // RemoteTrackPublication.setTrack(undefined) emits TrackUnsubscribed
    // before super.setTrack(undefined) clears publication.track.
    // The old hook refreshes the floor on that event and never listens for
    // TrackUnpublished, so PTT stays locked unless the publication is muted
    // first or the participant disconnects.
    assert.equal(oldWebMicLive([livePub]), true);
  });

  it("releases when the publication is muted first, even if the track is still attached", () => {
    assert.equal(oldWebMicLive([{ ...livePub, isMuted: true }]), false);
  });

  it("releases once the publication has been removed from the participant", () => {
    assert.equal(oldWebMicLive([]), false);
  });

  it("does not treat a truly ended media track as live", () => {
    assert.equal(
      oldWebMicLive([
        {
          source: "microphone",
          isMuted: false,
          track: { mediaStreamTrack: { readyState: "ended" } },
        },
      ]),
      false,
    );
  });

  it("treats a missing mediaStreamTrack as live (undefined !== ended)", () => {
    assert.equal(oldWebMicLive([{ source: "microphone", isMuted: false, track: {} }]), true);
  });
});
