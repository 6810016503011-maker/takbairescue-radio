/**
 * Publish a continuous speech-like signal into a LiveKit room as a fake web
 * talker (unmuted mic for DURATION_MS, then EOT + unpublish), so the bridge's
 * LiveKit -> Zello path can be checked in its logs. Prints no secrets.
 * Env: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_ROOM, DURATION_MS, AMPLITUDE
 */
import { AccessToken, TrackSource as ServerTrackSource } from "livekit-server-sdk";
import { AudioFrame, AudioSource, LocalAudioTrack, Room, TrackPublishOptions, TrackSource } from "@livekit/rtc-node";

const RATE = 48_000;
const FRAME = 480; // 10 ms
const env = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

async function main(): Promise<void> {
  const durationMs = Number(process.env["DURATION_MS"] ?? "15000");
  const amplitude = Number(process.env["AMPLITUDE"] ?? "700");
  const identity = process.env["PROBE_IDENTITY"] ?? "ทดสอบระบบ";
  const access = new AccessToken(env("LIVEKIT_API_KEY"), env("LIVEKIT_API_SECRET"), { identity, name: identity, ttl: "5m" });
  access.addGrant({
    roomJoin: true,
    room: env("LIVEKIT_ROOM"),
    canPublish: true,
    canSubscribe: false,
    canPublishData: true,
    canPublishSources: [ServerTrackSource.MICROPHONE],
  });
  const room = new Room();
  await room.connect(env("LIVEKIT_URL"), await access.toJwt(), { autoSubscribe: false, dynacast: false });
  const source = new AudioSource(RATE, 1, 200);
  const track = LocalAudioTrack.createAudioTrack("mic", source);
  const options = new TrackPublishOptions();
  options.source = TrackSource.SOURCE_MICROPHONE;
  const local = room.localParticipant!;
  const started = Date.now();
  console.log(`probe publish start amplitude=${amplitude} duration_ms=${durationMs}`);
  await local.publishTrack(track, options);
  const frames = durationMs / 10;
  let sumSq = 0;
  let count = 0;
  for (let n = 0; n < frames; n += 1) {
    const pcm = new Int16Array(FRAME);
    for (let i = 0; i < FRAME; i += 1) {
      const t = (n * FRAME + i) / RATE;
      // Syllables: 4 Hz envelope, pitch wobble 140-200 Hz with harmonics; quiet like a phone mic after AGC.
      const envelope = 0.35 + 0.65 * Math.max(0, Math.sin(2 * Math.PI * 4 * t));
      const f0 = 170 + 30 * Math.sin(2 * Math.PI * 0.7 * t);
      const phase = 2 * Math.PI * f0 * t;
      const voice = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase);
      const sample = Math.round(amplitude * envelope * voice / 1.4);
      pcm[i] = sample;
      sumSq += sample * sample;
      count += 1;
    }
    await source.captureFrame(new AudioFrame(pcm, RATE, 1, FRAME));
  }
  await source.waitForPlayout();
  console.log(`probe audio done after ${Date.now() - started} ms, rms=${Math.round(Math.sqrt(sumSq / count))}`);
  await local.publishData(
    new TextEncoder().encode(JSON.stringify({ t: "eot", i: identity, id: `${identity}-${Date.now().toString(36)}` })),
    { reliable: true, topic: "eot" },
  );
  console.log("probe eot sent (PTT release)");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (track.sid) await local.unpublishTrack(track.sid);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await room.disconnect();
  console.log("probe disconnected");
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
