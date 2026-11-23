import { loadConfig, type BridgeConfig } from "./config.js";
import type { Floor } from "./floor.js";
import { LiveKitSession } from "./livekit-session.js";
import { OpusCodec } from "./opus.js";
import { ZelloAudioPipeline } from "./audio-pipeline.js";
import { CrossPatch } from "./patch.js";
import { codecHeaderBase64 } from "./packets.js";
import { createSnapshot, startStatusServer, type DebugToneInput, type DebugToneResult, type LinkState } from "./status.js";
import { ZelloSession } from "./zello-session.js";
import { listOtherParticipants } from "./livekit-demand.js";
import {
  LIVEKIT_POLL_MS,
  QUOTA_BACKOFF_MS,
  isMinutesQuotaError,
  shouldStayConnected,
  superviseDelayMs,
} from "./reconnect.js";
import { BackupRelay } from "./backup-relay.js";
import { attachRoomGateway, DoUplink } from "./do-uplink.js";
import { LIVEKIT_OUTPUT_RATE } from "./audio-pipeline.js";

const startedAt = Date.now();
let livekit: LinkState = "disconnected";
let zello: LinkState | "online" | "offline" = "disconnected";
let floor: Floor = { holder: "idle" };
let livekitError: string | null = null;
const backupRelays: { current: BackupRelay | null } = { current: null };
const doUplink: { current: DoUplink | null } = { current: null };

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
  const statusServer = startStatusServer(
    config.port,
    () =>
      createSnapshot({
        channel: config.zelloChannel,
        livekit,
        zello,
        floor: floor.holder,
        speaker: floor.holder === "zello" ? floor.speaker : null,
        livekitSpeaker: floor.holder === "livekit" ? floor.speaker : null,
        startedAt,
        livekitError,
        backupClients: backupRelays.current?.clientCount() ?? 0,
        backupFloor: backupRelays.current?.floorHolder() ?? null,
      }),
    {
      debugToken: process.env["DEBUG_TONE_TOKEN"]?.trim() || config.livekitSecret,
      onDebugTone: (input) => injectDebugTone(config, input),
    },
  );
  const backupRoom = `${config.livekitRoom}-backup`;
  const backup = new BackupRelay(config.backupWsSecret, backupRoom, {
    onTalkStart: (identity) => {
      if (livekit === "connected") return;
      ensurePatch(config).livekitStart(identity, false);
    },
    onPcm: (identity, pcm) => {
      if (livekit === "connected") return;
      ensurePatch(config).livekitFrame(identity, pcm);
    },
    onTalkStop: (identity) => {
      if (livekit === "connected") return;
      ensurePatch(config).livekitStop(identity, "backup-ws");
    },
  });
  backupRelays.current = backup;
  attachRoomGateway(statusServer, {
    local: backup,
    doUrl: config.radioDoUrl,
    secret: config.backupWsSecret,
    defaultRoom: backupRoom,
  });
  if (config.radioDoUrl && config.backupWsSecret) {
    const uplink = new DoUplink({
      url: config.radioDoUrl,
      secret: config.backupWsSecret,
      room: backupRoom,
      identity: config.botIdentity || "Zello",
      hooks: {
        onTalkStart: (identity) => {
          if (livekit === "connected") return;
          ensurePatch(config).livekitStart(identity, false);
        },
        onPcm: (identity, pcm) => {
          if (livekit === "connected") return;
          ensurePatch(config).livekitFrame(identity, pcm);
        },
        onTalkStop: (identity) => {
          if (livekit === "connected") return;
          ensurePatch(config).livekitStop(identity, "backup-ws");
        },
      },
    });
    doUplink.current = uplink;
    uplink.start();
    console.info(`Backup sockets proxy to ${config.radioDoUrl}/room/${backupRoom} with local fallback`);
  } else if (!config.backupWsSecret) {
    console.warn("BACKUP_WS_SECRET is not set; backup WebSocket clients will be denied");
  } else {
    console.info(`Backup WebSocket relay ready on /room/${backupRoom}`);
  }
  await Promise.all([
    runLiveKitDemand(config, abort.signal),
    supervise(abort.signal, "zello", (signal) => runZello(config, signal)),
  ]);
}

const sessions: {
  zello: ZelloSession | null;
  livekit: LiveKitSession | null;
  patch: CrossPatch | null;
  pipeline: ZelloAudioPipeline | null;
  codec: OpusCodec | null;
} = {
  zello: null,
  livekit: null,
  patch: null,
  pipeline: null,
  codec: null,
};

function ensurePatch(config: BridgeConfig): CrossPatch {
  if (sessions.patch) return sessions.patch;
  const codec = new OpusCodec(config.sampleRate);
  // Warm the Opus encoder/decoder (wasm + JIT) at boot so the first transmission does not stall the event loop.
  try {
    for (let index = 0; index < 50; index += 1) codec.decode(codec.encode(new Int16Array((config.sampleRate * config.frameMs) / 1000)));
  } catch (error) {
    console.warn("Opus warm-up failed", error);
  }
  const header = { sampleRate: config.sampleRate, framesPerPacket: 1, frameSizeMs: config.frameMs };
  const pipeline = new ZelloAudioPipeline({
    decode: (opus, incoming) => codec.decodePacket(opus, incoming),
    conceal: (incoming) => codec.conceal(incoming),
    send: async (pcm) => {
      await sessions.livekit?.publishPcm(pcm);
      if (livekit !== "connected" && floor.holder === "zello" && floor.speaker) {
        if (doUplink.current?.connected) doUplink.current.zelloPcm(floor.speaker, pcm, LIVEKIT_OUTPUT_RATE);
        else backupRelays.current?.zelloPcm(floor.speaker, pcm, LIVEKIT_OUTPUT_RATE);
      }
    },
  }, {
    onPrimed: async () => {
      await sessions.livekit?.unmutePublished();
    },
  });
  sessions.codec = codec;
  sessions.pipeline = pipeline;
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


async function injectDebugTone(config: BridgeConfig, input: DebugToneInput): Promise<DebugToneResult> {
  if (floor.holder !== "idle") return { ok: false, error: "busy" };
  ensurePatch(config);
  const livekitSession = sessions.livekit;
  const pipeline = sessions.pipeline;
  const codec = sessions.codec;
  if (!livekitSession || !pipeline || !codec) return { ok: false, error: "livekit_down" };

  // Match the Zello app header seen in production logs (gD4BPA== = 16 kHz / 1 / 60 ms).
  const header = { sampleRate: 16000 as const, framesPerPacket: 1, frameSizeMs: 60 };
  const frameSamples = (header.sampleRate * header.frameSizeMs) / 1000;
  const packets = Math.max(1, Math.round(input.durationMs / header.frameSizeMs));
  console.info(`Debug tone start duration_ms=${input.durationMs} freq=${input.freqHz} packets=${packets}`);
  codec.reset();
  pipeline.begin(header, { speaker: "debug-tone", streamId: 0 });
  await livekitSession.publishStart();
  try {
    for (let index = 0; index < packets; index += 1) {
      if (floor.holder !== "idle") {
        pipeline.reset("preempted");
        return { ok: false, error: "preempted", durationMs: input.durationMs, packets: index, captured: pipeline.snapshot.outputFrames };
      }
      const pcm = toneFrame(frameSamples, input.freqHz, index * frameSamples, header.sampleRate);
      pipeline.push(codec.encode(pcm, header.sampleRate), index + 1);
      await delay(header.frameSizeMs);
    }
    await pipeline.end("debug-tone");
    return {
      ok: true,
      durationMs: input.durationMs,
      packets,
      captured: pipeline.snapshot.outputFrames,
    };
  } finally {
    await livekitSession.publishStop();
  }
}

function toneFrame(samples: number, freqHz: number, start: number, sampleRate: number): Int16Array {
  const pcm = new Int16Array(samples);
  for (let index = 0; index < samples; index += 1) {
    pcm[index] = Math.round(16000 * Math.sin((2 * Math.PI * freqHz * (start + index)) / sampleRate));
  }
  return pcm;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runLiveKit(config: BridgeConfig, signal: AbortSignal): Promise<void> {
  const patch = ensurePatch(config);
  const session = new LiveKitSession(config, {
    onReady: () => {
      livekit = "connected";
      livekitError = null;
    },
    onTalkStart: (speaker, priority) => patch.livekitStart(speaker, priority),
    onPcm: (speaker, pcm) => patch.livekitFrame(speaker, pcm),
    onTalkStop: (speaker, reason) => patch.livekitStop(speaker, reason),
    onClose: () => {
      sessions.patch?.releaseAll("livekit-disconnected");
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
        backupRelays.current?.setLinkPresence(true, config.botIdentity);
      },
      onStreamStart: (speaker, streamId, incoming) => {
        if (livekit !== "connected") {
          if (doUplink.current?.connected) doUplink.current.zelloStart(speaker);
          else backupRelays.current?.zelloStart(speaker);
        }
        patch.zelloStart(speaker, streamId, incoming);
      },
      onAudio: (streamId, opus, packetId) => patch.zelloAudio(streamId, opus, packetId),
      onStreamStop: (streamId) => {
        const speaker = floor.holder === "zello" ? floor.speaker : null;
        patch.zelloStop(streamId);
        if (speaker) {
          if (doUplink.current?.connected) doUplink.current.zelloStop(speaker);
          else backupRelays.current?.zelloStop(speaker);
        }
      },
      onClose: () => {
        zello = "disconnected";
        backupRelays.current?.setLinkPresence(false, config.botIdentity);
        sessions.patch?.releaseAll("zello-disconnected");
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
    backupRelays.current?.setLinkPresence(false, config.botIdentity);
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
      const wait = superviseDelayMs(error, attempt);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}


async function runLiveKitDemand(config: BridgeConfig, signal: AbortSignal): Promise<void> {
  let child: AbortController | null = null;
  let task: Promise<void> | null = null;
  let lastNeededAt = 0;
  let quotaUntil = 0;

  const stop = async () => {
    child?.abort();
    await task?.catch(() => undefined);
    child = null;
    task = null;
  };

  const start = () => {
    if (task || signal.aborted) return;
    const next = new AbortController();
    const onParentAbort = () => next.abort();
    signal.addEventListener("abort", onParentAbort, { once: true });
    child = next;
    task = runLiveKit(config, next.signal)
      .catch((error) => {
        if (next.signal.aborted) return;
        console.error("livekit disconnected", error);
        if (isMinutesQuotaError(error)) {
          livekitError = "minutes_quota";
          quotaUntil = Date.now() + QUOTA_BACKOFF_MS;
          console.error(`LiveKit minutes quota exceeded; backing off ${QUOTA_BACKOFF_MS / 60000} minutes`);
        } else {
          livekitError = "disconnected";
        }
      })
      .finally(() => {
        signal.removeEventListener("abort", onParentAbort);
        if (child === next) {
          child = null;
          task = null;
        }
      });
  };

  try {
    while (!signal.aborted) {
      let others: string[] = [];
      try {
        others = await listOtherParticipants(config);
      } catch (error) {
        console.warn("LiveKit participant list failed", error);
      }
      const now = Date.now();
      if (others.length > 0) lastNeededAt = now;
      const decision = shouldStayConnected({ otherIdentities: others, lastNeededAt, now });
      if (decision.needed && now >= quotaUntil) start();
      else if (!decision.stay) await stop();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, LIVEKIT_POLL_MS);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
    }
  } finally {
    await stop();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
