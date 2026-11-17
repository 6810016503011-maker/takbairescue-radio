import { loadConfig, type BridgeConfig } from "./config.js";
import type { Floor } from "./floor.js";
import { LiveKitSession } from "./livekit-session.js";
import { OpusCodec } from "./opus.js";
import { ZelloAudioPipeline } from "./audio-pipeline.js";
import { CrossPatch } from "./patch.js";
import { codecHeaderBase64 } from "./packets.js";
import { createSnapshot, startStatusServer, type LinkState } from "./status.js";
import { ZelloSession } from "./zello-session.js";

const startedAt = Date.now();
let livekit: LinkState = "disconnected";
let zello: LinkState | "online" | "offline" = "disconnected";
let floor: Floor = { holder: "idle" };

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.zelloChannelPassword) {
    console.warn(
      "ZELLO_CHANNEL_PASSWORD is set, but the Zello Channel API logon has no channel-password field. The bot user must already be a member of the channel.",
    );
  }
  console.info(`Zello codec header ${codecHeaderBase64({ sampleRate: config.sampleRate, framesPerPacket: 1, frameSizeMs: config.frameMs })}`);
  console.info(
    config.recycleAfterZello
      ? "LiveKit will unpublish and recycle after each Zello stream (RECYCLE_AFTER_ZELLO=1)"
      : "LiveKit keeps the Zello microphone published; mute plus EOT after each stream, no recycle",
  );
  const abort = new AbortController();
  process.once("SIGTERM", () => abort.abort());
  process.once("SIGINT", () => abort.abort());
  startStatusServer(config.port, () =>
    createSnapshot({
      channel: config.zelloChannel,
      livekit,
      zello,
      floor: floor.holder,
      speaker: floor.holder === "zello" ? floor.speaker : null,
      livekitSpeaker: floor.holder === "livekit" ? floor.speaker : null,
      startedAt,
    }),
  );
  await Promise.all([
    supervise(abort.signal, "livekit", (signal) => runLiveKit(config, signal)),
    supervise(abort.signal, "zello", (signal) => runZello(config, signal)),
  ]);
}

const sessions: { zello: ZelloSession | null; livekit: LiveKitSession | null; patch: CrossPatch | null } = {
  zello: null,
  livekit: null,
  patch: null,
};

function ensurePatch(config: BridgeConfig): CrossPatch {
  if (sessions.patch) return sessions.patch;
  const codec = new OpusCodec(config.sampleRate);
  const header = { sampleRate: config.sampleRate, framesPerPacket: 1, frameSizeMs: config.frameMs };
  const pipeline = new ZelloAudioPipeline({
    decode: (opus, incoming) => codec.decodePacket(opus, incoming),
    conceal: (incoming) => codec.conceal(incoming),
    send: async (pcm) => {
      await sessions.livekit?.publishPcm(pcm);
    },
  });
  sessions.patch = new CrossPatch({
    frameSamples: (config.sampleRate * config.frameMs) / 1000,
    header,
    username: config.zelloUsername,
    zelloStart: async () => {
      await sessions.zello?.startStream(header);
    },
    zelloSend: (opus) => sessions.zello?.sendAudio(opus),
    zelloStop: async () => {
      await sessions.zello?.stopStream();
    },
    livekitStart: async () => {
      await sessions.livekit?.publishStart();
    },
    livekitSend: async (pcm) => {
      await sessions.livekit?.publishPcm(pcm);
    },
    livekitStop: async () => {
      await sessions.livekit?.publishStop();
    },
    encode: (pcm) => codec.encode(pcm),
    decode: (opus) => codec.decode(opus),
    onFloor: (next) => {
      floor = next;
    },
    beginZelloPlay: (incoming, meta) => {
      codec.reset();
      pipeline.begin(incoming, meta);
    },
    playZelloOpus: (opus, packetId) => {
      pipeline.push(opus, packetId);
    },
    endZelloPlay: (reason) => pipeline.end(reason ?? "stream_stop"),
    abortZelloPlay: (reason) => pipeline.reset(reason ?? "abort"),
  });
  return sessions.patch;
}

async function runLiveKit(config: BridgeConfig, signal: AbortSignal): Promise<void> {
  const patch = ensurePatch(config);
  const session = new LiveKitSession(config, {
    onReady: () => {
      livekit = "connected";
    },
    onTalkStart: (speaker, priority) => patch.livekitStart(speaker, priority),
    onPcm: (speaker, pcm) => patch.livekitFrame(speaker, pcm),
    onTalkStop: (speaker) => patch.livekitStop(speaker),
    onClose: () => {
      sessions.patch?.releaseAll();
    },
  });
  sessions.livekit = session;
  livekit = "connecting";
  try {
    await session.connect(signal);
  } finally {
    livekit = "disconnected";
    if (sessions.livekit === session) sessions.livekit = null;
  }
}

async function runZello(config: BridgeConfig, signal: AbortSignal): Promise<void> {
  const patch = ensurePatch(config);
  const session = new ZelloSession(
    {
      url: config.zelloWsUrl,
      username: config.zelloUsername,
      password: config.zelloPassword,
      channel: config.zelloChannel,
      network: config.zelloNetwork,
      authToken: config.authToken,
    },
    {
      onOnline: () => {
        zello = "online";
      },
      onStreamStart: (speaker, streamId, incoming) => patch.zelloStart(speaker, streamId, incoming),
      onAudio: (streamId, opus, packetId) => patch.zelloAudio(streamId, opus, packetId),
      onStreamStop: (streamId) => patch.zelloStop(streamId),
      onClose: () => {
        zello = "disconnected";
        sessions.patch?.releaseAll();
      },
    },
  );
  sessions.zello = session;
  zello = "connecting";
  try {
    await session.connect(signal);
  } finally {
    if (sessions.zello === session) sessions.zello = null;
    zello = "disconnected";
  }
}

async function supervise(
  signal: AbortSignal,
  name: string,
  start: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  let attempt = 0;
  while (!signal.aborted) {
    try {
      await start(signal);
      attempt = 0;
    } catch (error) {
      if (signal.aborted) return;
      console.error(`${name} disconnected`, error);
      const delay = Math.min(30_000, 1000 * 2 ** attempt);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
