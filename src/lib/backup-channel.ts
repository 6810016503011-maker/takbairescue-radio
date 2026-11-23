export type BackupStatus =
  "idle" | "connecting" | "connected" | "receiving" | "transmitting" | "disconnected";

export type BackupRosterMember = {
  identity: string;
  role?: "user" | "admin" | "zello" | string;
  status?: "online" | "talking" | string;
};

type ControlMessage = {
  type?: string;
  holder?: string;
  identity?: string;
  members?: BackupRosterMember[];
};

const FRAME_SAMPLES = 160;

export class BackupChannel {
  private socket: WebSocket | null = null;
  private closed = false;
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private wantMic = false;
  private transmitting = false;
  private capture: BackupCapture | null = null;
  private playback: BackupPlayback | null = null;
  private seq = 0;

  private urlIndex = 0;

  constructor(
    private readonly options: {
      url: string;
      fallbackUrl?: string | null;
      room: string;
      getTicket: () => Promise<string>;
      onStatus: (status: BackupStatus) => void;
      onBusy: (holder: string | null) => void;
      onEnded: (identity: string) => void;
      onLevels: (levels: { tx: number; rx: number }) => void;
      onRoster?: (members: BackupRosterMember[]) => void;
      onDispatch?: (message: unknown) => void;
      onRxPcm?: (samples: Float32Array, sampleRate: number) => void;
    },
  ) {}

  sendControl(message: Record<string, unknown>): void {
    this.send(message);
  }

  private heartbeat: ReturnType<typeof setInterval> | null = null;

  connect(): void {
    this.closed = false;
    this.open();
  }

  disconnect(): void {
    this.closed = true;
    this.wantMic = false;
    this.stopMic();
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.stopHeartbeat();
    this.socket?.close();
    this.socket = null;
    this.playback?.close();
    this.playback = null;
    this.options.onStatus("idle");
    this.options.onBusy(null);
    this.options.onLevels({ tx: 0, rx: 0 });
    this.options.onRoster?.([]);
  }

  prime(): void {
    this.playback ??= new BackupPlayback();
    this.playback.unlock();
  }

  setHeld(held: boolean): void {
    this.wantMic = held;
    if (held) {
      this.prime();
      this.send({ type: "ptt", down: true });
      return;
    }
    this.stopMic();
    this.send({ type: "ptt", down: false });
    if (this.socket?.readyState === WebSocket.OPEN) this.options.onStatus("connected");
  }

  private relayUrls(): string[] {
    const urls = [this.options.url, this.options.fallbackUrl ?? ""]
      .map((value) => value.trim().replace(/\/$/, ""))
      .filter((value, index, all) => value.length > 0 && all.indexOf(value) === index);
    return urls.length ? urls : [this.options.url];
  }

  private open(): void {
    if (this.closed) return;
    this.options.onStatus("connecting");
    const urls = this.relayUrls();
    const base = urls[this.urlIndex % urls.length] ?? urls[0];
    const socket = new WebSocket(`${base}/room/${this.options.room}`);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onopen = () => {
      void this.authenticate(socket);
    };
    socket.onmessage = (event) => {
      if (socket !== this.socket) return;
      if (typeof event.data === "string") this.onControl(event.data);
      else if (event.data instanceof ArrayBuffer) this.onAudio(event.data);
    };
    socket.onerror = () => {
      /* onclose handles retry */
    };
    socket.onclose = () => {
      if (socket !== this.socket || this.closed) return;
      this.stopMic();
      this.stopHeartbeat();
      this.options.onRoster?.([]);
      this.options.onStatus("disconnected");
      const urlsAfter = this.relayUrls();
      if (urlsAfter.length > 1) this.urlIndex = (this.urlIndex + 1) % urlsAfter.length;
      const delay = Math.min(30_000, 500 * 2 ** Math.min(this.attempt, 8));
      this.attempt += 1;
      this.retry = setTimeout(() => this.open(), delay);
    };
  }

  private async authenticate(socket: WebSocket): Promise<void> {
    try {
      const ticket = await this.options.getTicket();
      if (socket !== this.socket) return;
      socket.send(JSON.stringify({ type: "auth", ticket }));
    } catch {
      socket.close();
    }
  }

  private onControl(raw: string): void {
    let message: ControlMessage;
    try {
      message = JSON.parse(raw) as ControlMessage;
    } catch {
      return;
    }
    if (message.type === "ok") {
      this.attempt = 0;
      this.options.onStatus(this.transmitting ? "transmitting" : "connected");
      this.startHeartbeat();
      return;
    }
    if (message.type === "roster" && Array.isArray(message.members)) {
      this.options.onRoster?.(message.members);
      return;
    }
    if (message.type === "pong") return;
    if (message.type === "loc" || message.type === "announce" || message.type === "profile_updated") {
      this.options.onDispatch?.(message);
      return;
    }
    if (message.type === "deny") {
      this.socket?.close();
      return;
    }
    if (message.type === "grant") {
      if (!this.wantMic) {
        this.send({ type: "ptt", down: false });
        return;
      }
      void this.startMic();
      return;
    }
    if (message.type === "busy") {
      this.wantMic = false;
      this.stopMic();
      this.options.onBusy(message.holder ?? "");
      this.options.onStatus("connected");
      return;
    }
    if (message.type === "end" && message.identity) {
      this.options.onBusy(null);
      this.options.onEnded(message.identity);
      if (!this.transmitting) this.options.onStatus("connected");
    }
  }

  private onAudio(data: ArrayBuffer): void {
    const frame = decodeFrame(data);
    if (!frame) return;
    this.playback ??= new BackupPlayback();
    this.playback.play(frame);
    if (!this.transmitting) {
      this.options.onStatus("receiving");
      this.options.onRxPcm?.(mulawToFloat(frame), 8000);
    }
    this.options.onLevels({ tx: 0, rx: rms(mulawToFloat(frame)) });
  }

  private async startMic(): Promise<void> {
    if (!this.wantMic || this.capture) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (!this.wantMic) {
        stopStream(stream);
        this.send({ type: "ptt", down: false });
        return;
      }
      this.capture = new BackupCapture(stream, (samples) => this.sendFrame(samples));
      this.transmitting = true;
      this.options.onBusy(null);
      this.options.onStatus("transmitting");
    } catch {
      this.wantMic = false;
      this.send({ type: "ptt", down: false });
    }
  }

  private stopMic(): void {
    this.capture?.close();
    this.capture = null;
    this.transmitting = false;
    this.options.onLevels({ tx: 0, rx: 0 });
  }

  private sendFrame(samples: Float32Array): void {
    const mulaw = new Uint8Array(FRAME_SAMPLES);
    for (let index = 0; index < FRAME_SAMPLES; index += 1) {
      mulaw[index] = linearToMulaw((samples[index] ?? 0) * 32767);
    }
    this.seq += 1;
    this.socket?.send(encodeFrame(this.seq, Date.now() >>> 0, mulaw));
    this.options.onLevels({ tx: rms(samples), rx: 0 });
  }

  private send(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => this.send({ type: "ping" }), 15_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }
}

class BackupPlayback {
  private readonly context: AudioContext;
  private next = 0;
  private queued: Uint8Array[] = [];

  constructor() {
    const Ctor = audioConstructor();
    this.context = new Ctor();
  }

  unlock(): void {
    void this.context.resume().then(() => this.flush());
  }

  play(frame: Uint8Array): void {
    if (this.context.state !== "running") {
      this.queued.push(frame);
      this.unlock();
      return;
    }
    this.schedule(frame);
  }

  close(): void {
    this.queued = [];
  }

  private flush(): void {
    if (this.context.state !== "running") return;
    const frames = this.queued;
    this.queued = [];
    for (const frame of frames) this.schedule(frame);
  }

  private schedule(frame: Uint8Array): void {
    const samples = resample(mulawToFloat(frame), 8000, this.context.sampleRate);
    const buffer = this.context.createBuffer(1, samples.length, this.context.sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    const start = Math.max(this.context.currentTime, this.next);
    source.start(start);
    this.next = start + samples.length / this.context.sampleRate;
  }
}

class BackupCapture {
  private readonly processor: ScriptProcessorNode;
  private readonly context: AudioContext;
  private pending: number[] = [];

  constructor(
    private readonly stream: MediaStream,
    onFrame: (samples: Float32Array) => void,
  ) {
    const Ctor = audioConstructor();
    this.context = new Ctor();
    const source = this.context.createMediaStreamSource(stream);
    this.processor = this.context.createScriptProcessor(1024, 1, 1);
    const gain = this.context.createGain();
    gain.gain.value = 0;
    this.processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      const step = this.context.sampleRate / 8000;
      for (let index = 0; index < input.length; index += step) {
        this.pending.push(input[Math.floor(index)] ?? 0);
      }
      while (this.pending.length >= FRAME_SAMPLES) {
        onFrame(Float32Array.from(this.pending.splice(0, FRAME_SAMPLES)));
      }
    };
    source.connect(this.processor);
    this.processor.connect(gain);
    gain.connect(this.context.destination);
  }

  close(): void {
    this.processor.onaudioprocess = null;
    this.processor.disconnect();
    stopStream(this.stream);
    void this.context.close();
  }
}

function encodeFrame(seq: number, timestamp: number, mulaw: Uint8Array): Uint8Array {
  const frame = new Uint8Array(168);
  const view = new DataView(frame.buffer);
  view.setUint32(0, seq >>> 0);
  view.setUint32(4, timestamp >>> 0);
  frame.set(mulaw.subarray(0, FRAME_SAMPLES), 8);
  return frame;
}

function decodeFrame(data: ArrayBuffer): Uint8Array | null {
  if (data.byteLength < 168) return null;
  return new Uint8Array(data).slice(8, 168);
}

function mulawToFloat(mulaw: Uint8Array): Float32Array {
  const samples = new Float32Array(mulaw.length);
  for (let index = 0; index < mulaw.length; index += 1)
    samples[index] = mulawToLinear(mulaw[index] ?? 0) / 32768;
  return samples;
}

const BIAS = 132;
const CLIP = 32635;

function linearToMulaw(sample: number): number {
  let value = sample < -32768 ? -32768 : sample > 32767 ? 32767 : sample | 0;
  const sign = (value >> 8) & 128;
  if (sign !== 0) value = -value;
  if (value > CLIP) value = CLIP;
  value += BIAS;
  let exponent = 7;
  for (let mask = 16384; (value & mask) === 0 && exponent > 0; mask >>= 1) exponent -= 1;
  const mantissa = (value >> (exponent + 3)) & 15;
  return ~(sign | (exponent << 4) | mantissa) & 255;
}

function mulawToLinear(mulaw: number): number {
  const value = ~mulaw & 255;
  const sign = value & 128;
  const exponent = (value >> 4) & 7;
  let magnitude = (((value & 15) << 3) + BIAS) << exponent;
  magnitude -= BIAS;
  return sign === 0 ? magnitude : -magnitude;
}

function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to || samples.length === 0) return samples;
  const length = Math.max(1, Math.round((samples.length * to) / from));
  const output = new Float32Array(length);
  const step = from / to;
  for (let index = 0; index < length; index += 1) {
    const position = index * step;
    const left = Math.floor(position);
    const right = Math.min(left + 1, samples.length - 1);
    const mix = position - left;
    const a = samples[left] ?? 0;
    const b = samples[right] ?? a;
    output[index] = a + (b - a) * mix;
  }
  return output;
}

function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let total = 0;
  for (const sample of samples) total += sample * sample;
  return Math.min(1, Math.sqrt(total / samples.length) * 4);
}

function audioConstructor(): typeof AudioContext {
  const browser = window as Window & { webkitAudioContext?: typeof AudioContext };
  return window.AudioContext ?? browser.webkitAudioContext ?? AudioContext;
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}
