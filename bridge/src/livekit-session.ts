import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { AccessToken, TrackSource as ServerTrackSource } from "livekit-server-sdk";
import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrackPublication,
  type TrackPublication,
  type Participant,
} from "@livekit/rtc-node";

import type { BridgeConfig } from "./config.js";
import { LIVEKIT_OUTPUT_RATE } from "./audio-pipeline.js";
import {
  FLOOR_RELEASE_SETTLE_MS,
  localMicrophoneSids,
  shouldRecycleParticipant,
} from "./livekit-release.js";
import { packedInt16 } from "./pcm.js";

const SUBSCRIBE_RATE = 16000;
const PUBLISH_RATE = LIVEKIT_OUTPUT_RATE;

export class LiveKitSession {
  private room: Room | null = null;
  private source: AudioSource | null = null;
  private track: LocalAudioTrack | null = null;
  private publicationSid = "";
  private publishing: Promise<void> = Promise.resolve();
  private abort: AbortSignal | null = null;
  private closing = false;
  private recycling = false;
  private endSession: ((error?: Error) => void) | null = null;
  private pendingFrames: Int16Array[] = [];
  private capturing: Promise<void> = Promise.resolve();
  private playEpoch = 0;

  constructor(
    private readonly config: BridgeConfig,
    private readonly events: {
      onReady: () => void;
      onTalkStart: (speaker: string, priority: boolean) => void;
      onPcm: (speaker: string, pcm: Int16Array) => void;
      onTalkStop: (speaker: string, reason: string) => void;
      onClose: () => void;
    },
  ) {}

  async connect(signal: AbortSignal): Promise<void> {
    this.abort = signal;
    this.closing = false;
    await this.join();
    this.events.onReady();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        this.closing = true;
        void this.unpublish();
        if (error && !signal.aborted) reject(error);
        else resolve();
      };
      this.endSession = finish;
      signal.addEventListener("abort", () => finish(), { once: true });
    });
  }

  async publishStart(): Promise<void> {
    this.playEpoch += 1;
    const epoch = this.playEpoch;
    this.publishing = this.publishing.then(() => this.ensurePublished(epoch));
    await this.publishing;
  }

  async unmutePublished(): Promise<void> {
    const epoch = this.playEpoch;
    this.publishing = this.publishing.then(() => this.ensurePublishedUnmuted(epoch));
    await this.publishing;
  }

  async publishPcm(pcm: Int16Array): Promise<void> {
    if (pcm.length === 0) return;
    const frame = packedInt16(pcm);
    this.capturing = this.capturing.then(() => this.capturePacked(frame));
    await this.capturing;
  }

  async publishStop(): Promise<void> {
    const epoch = this.playEpoch;
    this.publishing = this.publishing.then(() => this.releasePublishedTrack(epoch));
    await this.publishing;
  }

  close(): void {
    this.closing = true;
    void this.room?.disconnect();
  }

  private async releasePublishedTrack(epoch: number): Promise<void> {
    if (epoch !== this.playEpoch) {
      console.info("LiveKit stop skipped, a new Zello stream already took the floor");
      return;
    }
    const hadPublication = Boolean(this.publicationSid || this.track);
    await this.waitForSourcePlayout();
    if (epoch !== this.playEpoch) return;
    await this.sendEndTone();
    if (epoch !== this.playEpoch) return;
    const muted = await this.mutePublished();
    if (epoch !== this.playEpoch) return;
    if (!this.config.recycleAfterZello) return;
    if (muted) await delay(FLOOR_RELEASE_SETTLE_MS);
    await this.unpublish();
    if (!shouldRecycleParticipant({ hadPublication, closing: this.closing, enabled: true })) return;
    await delay(FLOOR_RELEASE_SETTLE_MS);
    await this.recycleParticipant();
  }

  private async join(): Promise<void> {
    const token = await this.token();
    const room = new Room();
    this.room = room;
    this.bind(room);
    await room.connect(this.config.livekitUrl, token, { autoSubscribe: true, dynacast: false });
    await this.openTrack();
    await this.mutePublished();
    console.info("LiveKit microphone published and muted, ready for Zello playback");
  }

  private bind(room: Room): void {
    room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
      if (!this.isRemoteMic(publication, participant)) return;
      if (!publication.muted) this.emitTalkStart(participant);
      void this.consume(track as RemoteAudioTrack, participant);
    });
    room.on(RoomEvent.TrackUnmuted, (publication, participant) => {
      if (!this.isRemoteMic(publication, participant)) return;
      this.emitTalkStart(participant);
    });
    room.on(RoomEvent.TrackMuted, (publication, participant) => {
      if (!this.isRemoteMic(publication, participant)) return;
      this.events.onTalkStop(participant.identity, "mute");
    });
    room.on(RoomEvent.TrackUnsubscribed, (_track, publication, participant) => {
      if (!this.isRemoteMic(publication, participant)) return;
      this.events.onTalkStop(participant.identity, "unsubscribed");
    });
    room.on(RoomEvent.TrackUnpublished, (publication, participant) => {
      if (!this.isRemoteMic(publication, participant)) return;
      this.events.onTalkStop(participant.identity, "unpublished");
    });
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      this.events.onTalkStop(participant.identity, "disconnected");
    });
    room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
      // Web and app send {"t":"eot"} on topic "eot" right after muting on PTT release.
      if (!participant || participant.identity === this.config.botIdentity) return;
      if (topic && topic !== "eot") return;
      if (!isEndOfTransmission(payload)) return;
      this.events.onTalkStop(participant.identity, "eot");
    });
    room.on(RoomEvent.Disconnected, () => {
      // Ignore the room we just left during a floor-release recycle so /health
      // stays connected and supervise does not start a second session.
      if (this.recycling || this.room !== room) return;
      this.events.onClose();
      this.endSession?.(new Error("LiveKit disconnected"));
    });
  }

  private async recycleParticipant(): Promise<void> {
    if (this.recycling || this.closing || !this.room) return;
    const signal = this.abort;
    if (signal?.aborted) return;
    this.recycling = true;
    const previous = this.room;
    try {
      console.info("Recycling LiveKit participant so web clients release the floor");
      await previous.disconnect();
      if (this.room === previous) this.room = null;
      if (this.closing || signal?.aborted) return;
      await this.join();
    } catch (error) {
      console.error("LiveKit participant recycle failed", error);
      this.events.onClose();
      this.endSession?.(error instanceof Error ? error : new Error("LiveKit recycle failed"));
    } finally {
      this.recycling = false;
    }
  }

  private emitTalkStart(participant: Participant): void {
    if (participant.identity === this.config.botIdentity) return;
    const priority = participant.attributes?.["radioRole"] === "priority";
    this.events.onTalkStart(participant.identity, priority);
  }

  private isRemoteMic(publication: TrackPublication | RemoteTrackPublication, participant: Participant): boolean {
    if (participant.identity === this.config.botIdentity) return false;
    const kind = publication.kind ?? publication.track?.kind;
    if (kind !== undefined && kind !== TrackKind.KIND_AUDIO) return false;
    const source = publication.source;
    if (source !== undefined && source !== TrackSource.SOURCE_MICROPHONE) return false;
    return true;
  }

  private async consume(track: RemoteAudioTrack, participant: RemoteParticipant): Promise<void> {
    const speaker = participant.identity;
    const stream = new AudioStream(track, SUBSCRIBE_RATE, 1);
    const reader = stream.getReader();
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        this.events.onPcm(speaker, next.value.data);
      }
    } finally {
      reader.releaseLock();
      this.events.onTalkStop(speaker, "stream-ended");
    }
  }

  private async ensurePublished(epoch: number): Promise<void> {
    if (epoch !== this.playEpoch) return;
    if (!this.track || !this.source) await this.openTrack();
  }

  private async ensurePublishedUnmuted(epoch: number): Promise<void> {
    await this.ensurePublished(epoch);
    if (epoch !== this.playEpoch) return;
    const track = this.track;
    if (!track) return;
    try {
      const unmuted = muteLocalAudioTrack(track, false);
      if (unmuted) console.info("LiveKit unmuted local microphone for Zello playback");
    } catch (error) {
      console.warn("LiveKit local track unmute failed", error);
    }
  }

  private async openTrack(): Promise<void> {
    if (this.track || !this.room) return;
    const source = new AudioSource(PUBLISH_RATE, 1, 1000);
    this.source = source;
    await this.flushPending(source);
    const track = LocalAudioTrack.createAudioTrack("zello", source);
    const options = new TrackPublishOptions();
    options.source = TrackSource.SOURCE_MICROPHONE;
    const local = this.room.localParticipant;
    if (!local) throw new Error("LiveKit room has no local participant");
    const publication = await local.publishTrack(track, options);
    this.track = track;
    this.publicationSid = publication.sid ?? "";
  }

  private async capturePacked(frame: Int16Array): Promise<void> {
    const source = this.source;
    if (!source || this.closing) {
      this.pendingFrames.push(frame);
      if (this.pendingFrames.length > 100) this.pendingFrames.shift();
      return;
    }
    await this.flushPending(source);
    await source.captureFrame(new AudioFrame(frame, PUBLISH_RATE, 1, frame.length));
  }

  private async flushPending(source: AudioSource): Promise<void> {
    const pending = this.pendingFrames;
    this.pendingFrames = [];
    for (const frame of pending) {
      await source.captureFrame(new AudioFrame(frame, PUBLISH_RATE, 1, frame.length));
    }
  }

  private async waitForSourcePlayout(): Promise<void> {
    const source = this.source;
    if (!source) return;
    await Promise.race([source.waitForPlayout().catch(() => undefined), delay(800)]);
  }

  private async sendEndTone(): Promise<void> {
    const room = this.room;
    if (!room) return;
    const payload = new TextEncoder().encode(
      JSON.stringify({
        t: "eot",
        i: this.config.botIdentity,
        id: `${this.config.botIdentity}-${Date.now().toString(36)}`,
      }),
    );
    const local = room.localParticipant;
    if (!local) return;
    await local.publishData(payload, { reliable: true, topic: "eot" }).catch((error: unknown) => {
      console.error(error);
    });
  }

  private async mutePublished(): Promise<boolean> {
    const track = this.track;
    if (!track) return false;
    try {
      const muted = await muteLocalAudioTrack(track, true);
      if (muted) console.info("LiveKit muted local microphone so web clients can release the floor");
      return muted;
    } catch (error) {
      console.warn("LiveKit local track mute failed", error);
      return false;
    }
  }

  private async unpublish(): Promise<void> {
    const room = this.room;
    const fallbackSid = this.publicationSid;
    const publications = room?.localParticipant
      ? [...room.localParticipant.trackPublications.values()]
      : [];
    const sids = localMicrophoneSids(publications, fallbackSid);
    this.publicationSid = "";
    this.track = null;
    this.pendingFrames = [];
    const source = this.source;
    this.source = null;
    const local = room?.localParticipant;
    if (local) {
      for (const sid of sids) {
        try {
          await local.unpublishTrack(sid, true);
          console.info(`LiveKit unpublished microphone ${sid}`);
        } catch (error) {
          console.error(`LiveKit unpublish failed for ${sid}`, error);
        }
      }
    } else if (fallbackSid) {
      console.warn(`LiveKit unpublish skipped, no local participant for ${fallbackSid}`);
    }
    await source?.close().catch(() => undefined);
  }

  private async token(): Promise<string> {
    const access = new AccessToken(this.config.livekitKey, this.config.livekitSecret, {
      identity: this.config.botIdentity,
      name: "Zello",
      ttl: "6h",
    });
    access.addGrant({
      roomJoin: true,
      room: this.config.livekitRoom,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishSources: [ServerTrackSource.MICROPHONE],
    });
    return access.toJwt();
  }
}

function loadFfiClient(): { instance: { request: (req: unknown) => { muted?: boolean } } } {
  const require = createRequire(import.meta.url);
  const rtcEntry = require.resolve("@livekit/rtc-node");
  const dir = path.dirname(rtcEntry);
  for (const name of ["ffi_client.cjs", "ffi_client.js"] as const) {
    const candidate = path.join(dir, name);
    if (!existsSync(candidate)) continue;
    const loaded = require(candidate) as {
      FfiClient?: { instance: { request: (req: unknown) => { muted?: boolean } } };
    };
    if (loaded.FfiClient) return loaded.FfiClient;
  }
  throw new Error("LiveKit FfiClient module not found");
}

function muteLocalAudioTrack(track: LocalAudioTrack, mute: boolean): boolean {
  const response = loadFfiClient().instance.request({
    message: {
      case: "localTrackMute",
      value: { trackHandle: track.ffi_handle.handle, mute },
    },
  });
  return response?.muted === mute;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isEndOfTransmission(payload: Uint8Array): boolean {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
    return parsed["t"] === "eot";
  } catch {
    return false;
  }
}
