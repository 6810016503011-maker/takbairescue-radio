import WebSocket from "ws";

import { zelloLogon } from "./auth.js";
import {
  codecHeaderBase64,
  decodeAudioPacket,
  decodeCodecHeader,
  encodeAudioPacket,
  type CodecHeader,
} from "./packets.js";

export type ZelloEvents = {
  onOnline: () => void;
  onStreamStart: (speaker: string, streamId: number, header: CodecHeader | null) => void;
  onAudio: (streamId: number, opus: Uint8Array, packetId: number) => void;
  onStreamStop: (streamId: number) => void;
  onClose: (error?: Error) => void;
};

export class ZelloSession {
  private socket: WebSocket | null = null;
  private seq = 1;
  private outgoingStreamId: number | null = null;
  private readonly pending = new Map<number, (body: Record<string, unknown>) => void>();
  private stopped = false;

  constructor(
    private readonly options: {
      url: string;
      username: string;
      password: string;
      channel: string;
      network: string;
      authToken: string;
    },
    private readonly events: ZelloEvents,
  ) {}

  get streamId(): number | null {
    return this.outgoingStreamId;
  }

  async connect(signal: AbortSignal): Promise<void> {
    this.stopped = false;
    const socket = new WebSocket(this.options.url);
    this.socket = socket;
    const closed = new Promise<void>((resolve, reject) => {
      const fail = (error: Error) => {
        if (this.stopped) resolve();
        else reject(error);
      };
      socket.once("error", (error) => fail(error));
      socket.once("close", () => fail(new Error("Zello WebSocket closed")));
      signal.addEventListener("abort", () => {
        this.stopped = true;
        socket.close();
        resolve();
      });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", (error) => reject(error));
    });
    socket.on("message", (data, isBinary) => this.onMessage(data, isBinary));
    const logon = await this.request(
      zelloLogon({
        username: this.options.username,
        password: this.options.password,
        channel: this.options.channel,
        authToken: this.options.authToken,
        network: this.options.network,
        seq: this.seq,
      }),
    );
    if (logon["success"] === false || typeof logon["error"] === "string") {
      throw new Error(`Zello logon failed: ${String(logon["error"] ?? "unknown")}`);
    }
    this.events.onOnline();
    await closed;
    this.events.onClose();
  }

  async startStream(header: CodecHeader): Promise<number> {
    const response = await this.request({
      command: "start_stream",
      channel: this.options.channel,
      type: "audio",
      codec: "opus",
      codec_header: codecHeaderBase64(header),
      packet_duration: header.frameSizeMs,
    });
    const streamId = Number(response["stream_id"]);
    if (Number.isInteger(streamId)) console.info(`Zello start_stream accepted stream=${streamId}`);
    if (!Number.isInteger(streamId)) {
      throw new Error(`Zello start_stream failed: ${String(response["error"] ?? "no stream id")}`);
    }
    this.outgoingStreamId = streamId;
    return streamId;
  }

  sendAudio(opus: Uint8Array): void {
    if (this.outgoingStreamId === null || this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(encodeAudioPacket({ streamId: this.outgoingStreamId, packetId: 0, opus }));
  }

  async stopStream(): Promise<void> {
    const streamId = this.outgoingStreamId;
    this.outgoingStreamId = null;
    if (streamId === null) return;
    const response = await this.request({
      command: "stop_stream",
      stream_id: streamId,
      channel: this.options.channel,
    }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }) as Record<string, unknown>);
    const error = response["error"];
    console.info(
      `Zello stop_stream stream=${streamId} ${typeof error === "string" ? `error=${error}` : `success=${String(response["success"] ?? "-")}`}`,
    );
  }

  close(): void {
    this.stopped = true;
    this.socket?.close();
  }

  private request(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const seq = this.seq;
    this.seq += 1;
    body["seq"] = seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error(`Zello command timed out: ${String(body["command"])}`));
      }, 8000);
      this.pending.set(seq, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      this.socket?.send(JSON.stringify(body));
    });
  }

  private onMessage(data: WebSocket.RawData, isBinary: boolean): void {
    if (isBinary) {
      const bytes = toBytes(data);
      const packet = decodeAudioPacket(bytes);
      if (!packet || packet.streamId === this.outgoingStreamId) return;
      this.events.onAudio(packet.streamId, packet.opus, packet.packetId);
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(toBytes(data).toString("utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    const seq = typeof message["seq"] === "number" ? message["seq"] : null;
    if (seq !== null && this.pending.has(seq)) {
      const resolve = this.pending.get(seq);
      this.pending.delete(seq);
      resolve?.(message);
    }
    if (typeof message["error"] === "string" || message["command"] === "on_error") {
      // Surface Zello rejections (e.g. a stream the server closed) instead of failing silently.
      console.warn(
        `Zello error command=${String(message["command"] ?? "-")} seq=${String(seq ?? "-")} error=${String(message["error"] ?? "-")}`,
      );
    }
    if (message["command"] === "on_stream_start") {
      const from = typeof message["from"] === "string" ? message["from"] : "";
      if (!from || from.toLowerCase() === this.options.username.toLowerCase()) return;
      const streamId = Number(message["stream_id"]);
      const header = typeof message["codec_header"] === "string" ? decodeCodecHeader(message["codec_header"]) : null;
      if (Number.isInteger(streamId)) {
        console.info(`Zello on_stream_start speaker=${from} stream=${streamId} header=${String(message["codec_header"] ?? "-")}`);
        this.events.onStreamStart(from, streamId, header);
      }
    }
    if (message["command"] === "on_stream_stop") {
      const streamId = Number(message["stream_id"]);
      if (Number.isInteger(streamId)) {
        console.info(`Zello on_stream_stop stream=${streamId}`);
        this.events.onStreamStop(streamId);
      }
    }
  }
}

function toBytes(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}
