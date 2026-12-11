/**
 * Join rescue-takbai-test as a subscriber, record a local paced tone and the
 * bridge debug-tone track, then measure gaps. Does not print secrets.
 */
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { AccessToken, TrackSource as ServerTrackSource } from "livekit-server-sdk";
import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
  type RemoteAudioTrack,
  type RemoteTrack,
} from "@livekit/rtc-node";
import { packedInt16 } from "../src/pcm.ts";
import { writeWav16 } from "../src/wav.ts";

const RATE = 48_000;
const FRAME_MS = 10;
const FRAME_SAMPLES = (RATE * FRAME_MS) / 1000;
const BOT = "Zello";

function loadEnv(): void {
  const candidates = ["/tmp/lk.env", path.join(process.cwd(), ".env")];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1);
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

async function token(identity: string, canPublish: boolean): Promise<string> {
  const access = new AccessToken(required("LIVEKIT_API_KEY"), required("LIVEKIT_API_SECRET"), {
    identity,
    name: identity,
    ttl: "10m",
  });
  access.addGrant({
    roomJoin: true,
    room: required("LIVEKIT_ROOM"),
    canPublish,
    canSubscribe: true,
    canPublishData: false,
    canPublishSources: canPublish ? [ServerTrackSource.MICROPHONE] : [],
  });
  return access.toJwt();
}

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function toneFrame(index: number, freq = 440): Int16Array {
  const pcm = new Int16Array(FRAME_SAMPLES);
  const start = index * FRAME_SAMPLES;
  for (let i = 0; i < FRAME_SAMPLES; i += 1) {
    pcm[i] = Math.round(16000 * Math.sin((2 * Math.PI * freq * (start + i)) / RATE));
  }
  return pcm;
}

function concat(parts: Int16Array[]): Int16Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Int16Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function gapCount(pcm: Int16Array, frameSamples: number, silence = 80): { gaps: number; silentFrames: number; frames: number; rms: number } {
  let gaps = 0;
  let silentFrames = 0;
  let inGap = false;
  let energy = 0;
  const frames = Math.floor(pcm.length / frameSamples);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    const start = frame * frameSamples;
    for (let i = 0; i < frameSamples; i += 1) {
      const sample = pcm[start + i] ?? 0;
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / frameSamples);
    energy += sum;
    const silent = rms < silence;
    if (silent) silentFrames += 1;
    if (silent && !inGap) {
      gaps += 1;
      inGap = true;
    } else if (!silent) {
      inGap = false;
    }
  }
  return { gaps, silentFrames, frames, rms: Math.sqrt(energy / Math.max(1, pcm.length)) };
}

async function connect(identity: string, canPublish: boolean): Promise<Room> {
  const room = new Room();
  await room.connect(required("LIVEKIT_URL"), await token(identity, canPublish), {
    autoSubscribe: true,
    dynacast: false,
  });
  return room;
}

async function recordTrack(track: RemoteAudioTrack, durationMs: number): Promise<Int16Array> {
  const stream = new AudioStream(track, RATE, 1);
  const reader = stream.getReader();
  const parts: Int16Array[] = [];
  const deadline = Date.now() + durationMs;
  try {
    while (Date.now() < deadline) {
      const left = Math.max(1, deadline - Date.now());
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), left)),
      ]);
      if (next.done || !next.value) break;
      parts.push(packedInt16(next.value.data));
    }
  } finally {
    reader.releaseLock();
  }
  return concat(parts);
}


async function run(): Promise<void> {
  loadEnv();
  const artifacts = "/tmp/livekit-tone-artifacts";
  mkdirSync(artifacts, { recursive: true });
  const skipBridge = process.argv.includes("--direct-only");
  const skipDirect = process.argv.includes("--bridge-only");
  const results: Record<string, unknown>[] = [];

  const subscriberId = `debug-recorder-${Date.now().toString(36)}`;
  const subscriber = await connect(subscriberId, false);
  console.info("subscriber_joined");

  if (!skipDirect) {
  const localIdentity = `debug-publisher-${Date.now().toString(36)}`;
  const localTrackPromise = waitForPrefix(subscriber, "debug-publisher-", 20_000);
  const publisher = await connect(localIdentity, true);
  const source = new AudioSource(RATE, 1, 1000);
  const track = LocalAudioTrack.createAudioTrack("tone", source);
  const options = new TrackPublishOptions();
  options.source = TrackSource.SOURCE_MICROPHONE;
  const local = publisher.localParticipant;
  if (!local) throw new Error("publisher has no local participant");
  await local.publishTrack(track, options);

  const seconds = 10;
  const feed = (async () => {
    const frames = (seconds * 1000) / FRAME_MS;
    for (let index = 0; index < frames; index += 1) {
      const frame = toneFrame(index);
      await source.captureFrame(new AudioFrame(packedInt16(frame), RATE, 1, frame.length));
    }
  })();

  const localTrack = await localTrackPromise;
  const localPcm = await recordTrack(localTrack, seconds * 1000 + 1500);
  await feed;
  const localStats = gapCount(localPcm, FRAME_SAMPLES);
  writeWav16(path.join(artifacts, "direct-tone.wav"), localPcm, RATE);
  results.push({ path: "direct_livekit", samples: localPcm.length, duration_s: +(localPcm.length / RATE).toFixed(3), ...localStats });
  console.info(JSON.stringify(results[results.length - 1]));

  await disconnectRoom(publisher);
  }

  if (skipBridge) {
    await disconnectRoom(subscriber);
    writeFileSync(path.join(artifacts, "results.json"), JSON.stringify(results, null, 2));
    return;
  }

  // Bridge debug tone through the exact Zello->LiveKit pipeline.
  // Start recording the already-published Zello track first, then trigger the tone.
  const bridgeUrl = (process.env.ZELLO_BRIDGE_URL ?? "https://takbai-zello-bridge-test.onrender.com").replace(/\/$/, "");
  const debugToken = required("LIVEKIT_API_SECRET");
  const zelloTrack = await waitForIdentity(subscriber, BOT, 20_000);
  const recorded = recordTrack(zelloTrack, 13_000);
  const started = Date.now();
  const response = await fetch(`${bridgeUrl}/debug/tone`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${debugToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ durationMs: 10_000, freqHz: 440 }),
  });
  const body = (await response.json()) as { ok?: boolean; error?: string; packets?: number; captured?: number };
  const zelloPcm = await recorded;
  writeWav16(path.join(artifacts, "bridge-debug-tone.wav"), zelloPcm, RATE);
  const zelloStats = gapCount(zelloPcm, FRAME_SAMPLES);
  const midGaps = midStreamGaps(zelloPcm, FRAME_SAMPLES);
  const bridgeResult = {
    path: "bridge_debug_tone",
    http: response.status,
    ok: body.ok === true,
    error: body.error ?? null,
    packets: body.packets ?? null,
    captured: body.captured ?? null,
    elapsed_ms: Date.now() - started,
    samples: zelloPcm.length,
    duration_s: +(zelloPcm.length / RATE).toFixed(3),
    mid_stream_gaps: midGaps,
    ...zelloStats,
  };
  results.push(bridgeResult);
  console.info(JSON.stringify(bridgeResult));

  await disconnectRoom(subscriber);
  writeFileSync(path.join(artifacts, "results.json"), JSON.stringify(results, null, 2));
  if (midGaps > 0 || body.ok !== true) {
    console.error(`bridge debug tone mid-stream gaps=${midGaps} ok=${body.ok}`);
    process.exitCode = 2;
  } else {
    console.info("bridge debug tone mid-stream gaps=0");
  }
}

function midStreamGaps(pcm: Int16Array, frameSamples: number): number {
  // Ignore leading/trailing silence from join and mute.
  const rms: number[] = [];
  const frames = Math.floor(pcm.length / frameSamples);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    const start = frame * frameSamples;
    for (let i = 0; i < frameSamples; i += 1) {
      const sample = pcm[start + i] ?? 0;
      sum += sample * sample;
    }
    rms.push(Math.sqrt(sum / frameSamples));
  }
  const first = rms.findIndex((value) => value >= 80);
  let last = -1;
  for (let i = rms.length - 1; i >= 0; i -= 1) {
    if ((rms[i] ?? 0) >= 80) {
      last = i;
      break;
    }
  }
  if (first < 0 || last <= first) return 0;
  let gaps = 0;
  let inGap = false;
  for (let i = first; i <= last; i += 1) {
    const silent = (rms[i] ?? 0) < 80;
    if (silent && !inGap) {
      gaps += 1;
      inGap = true;
    } else if (!silent) inGap = false;
  }
  return gaps;
}

function waitForPrefix(room: Room, prefix: string, timeoutMs: number): Promise<RemoteAudioTrack> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${prefix}`)), timeoutMs);
    const onSub = (track: RemoteTrack, _pub: unknown, participant: { identity: string }) => {
      if (!participant.identity.startsWith(prefix)) return;
      clearTimeout(timer);
      room.off(RoomEvent.TrackSubscribed, onSub);
      resolve(track as RemoteAudioTrack);
    };
    room.on(RoomEvent.TrackSubscribed, onSub);
  });
}

function waitForIdentity(room: Room, identity: string, timeoutMs: number): Promise<RemoteAudioTrack> {
  // The Zello track is already published (muted). TrackSubscribed may have
  // already fired at join. Fall back to existing publications, and also
  // listen for unmute/subscribe if it appears later.
  const existing = [...room.remoteParticipants.values()].find((p) => p.identity === identity);
  if (existing) {
    for (const publication of existing.trackPublications.values()) {
      const track = publication.track as RemoteAudioTrack | undefined;
      if (track) return Promise.resolve(track);
    }
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${identity}`)), timeoutMs);
    const onSub = (track: RemoteTrack, _pub: unknown, participant: { identity: string }) => {
      if (participant.identity !== identity) return;
      clearTimeout(timer);
      room.off(RoomEvent.TrackSubscribed, onSub);
      resolve(track as RemoteAudioTrack);
    };
    room.on(RoomEvent.TrackSubscribed, onSub);
  });
}

async function disconnectRoom(room: Room): Promise<void> {
  await Promise.race([room.disconnect(), new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
}

run()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    setTimeout(() => process.exit(process.exitCode ?? 0), 100);
  });
