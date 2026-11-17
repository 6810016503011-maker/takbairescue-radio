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
} from "@livekit/rtc-node";

import type { BridgeConfig } from "./config.js";

const SAMPLE_RATE = 16000;

export class LiveKitSession {
  private room: Room | null = null;
  private source: AudioSource | null = null;
  private track: LocalAudioTrack | null = null;
  private publicationSid = "";
  private publishing: Promise<void> = Promise.resolve();

  constructor(
    private readonly config: BridgeConfig,
    private readonly events: {
      onReady: () => void;
      onTalkStart: (speaker: string, priority: boolean) => void;
      onPcm: (speaker: string, pcm: Int16Array) => void;
      onTalkStop: (speaker: string) => void;
      onClose: () => void;
    },
  ) {}

  async connect(signal: AbortSignal): Promise<void> {
    const token = await this.token();
    const room = new Room();
    this.room = room;
    room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (participant.identity === this.config.botIdentity) return;
      if (track.kind !== TrackKind.KIND_AUDIO) return;
      void this.consume(track as RemoteAudioTrack, participant);
    });
    room.on(RoomEvent.Disconnected, () => this.events.onClose());
    await room.connect(this.config.livekitUrl, token, { autoSubscribe: true, dynacast: false });
    this.events.onReady();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        void this.unpublish();
        if (error && !signal.aborted) reject(error);
        else resolve();
      };
      signal.addEventListener("abort", () => finish(), { once: true });
      room.once(RoomEvent.Disconnected, () => finish(new Error("LiveKit disconnected")));
    });
  }

  async publishStart(): Promise<void> {
    this.publishing = this.publishing.then(() => this.openTrack());
    await this.publishing;
  }

  async publishPcm(pcm: Int16Array): Promise<void> {
    const source = this.source;
    if (!source || pcm.length === 0) return;
    await source.captureFrame(new AudioFrame(pcm, SAMPLE_RATE, 1, pcm.length));
  }

  async publishStop(): Promise<void> {
    await this.sendEndTone();
    await this.unpublish();
  }

  close(): void {
    void this.room?.disconnect();
  }

  private async consume(track: RemoteAudioTrack, participant: RemoteParticipant): Promise<void> {
    const speaker = participant.identity;
    const priority = participant.attributes?.["radioRole"] === "priority";
    this.events.onTalkStart(speaker, priority);
    const stream = new AudioStream(track, SAMPLE_RATE, 1);
    const reader = stream.getReader();
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        this.events.onPcm(speaker, next.value.data);
      }
    } finally {
      reader.releaseLock();
      this.events.onTalkStop(speaker);
    }
  }

  private async openTrack(): Promise<void> {
    if (this.track || !this.room) return;
    const source = new AudioSource(SAMPLE_RATE, 1);
    const track = LocalAudioTrack.createAudioTrack("zello", source);
    const options = new TrackPublishOptions();
    options.source = TrackSource.SOURCE_MICROPHONE;
    const local = this.room.localParticipant;
    if (!local) throw new Error("LiveKit room has no local participant");
    const publication = await local.publishTrack(track, options);
    this.source = source;
    this.track = track;
    this.publicationSid = publication.sid ?? "";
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

  private async unpublish(): Promise<void> {
    const sid = this.publicationSid;
    const room = this.room;
    this.publicationSid = "";
    this.track = null;
    const source = this.source;
    this.source = null;
    if (room?.localParticipant && sid) {
      await room.localParticipant.unpublishTrack(sid, true).catch(() => undefined);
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
