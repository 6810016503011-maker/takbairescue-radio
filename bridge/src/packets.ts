export const AUDIO_PACKET_TYPE = 0x01;
export const AUDIO_HEADER_BYTES = 9;

export type CodecHeader = {
  sampleRate: number;
  framesPerPacket: number;
  frameSizeMs: number;
};

export function encodeCodecHeader(header: CodecHeader): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt16LE(header.sampleRate, 0);
  bytes.writeUInt8(header.framesPerPacket, 2);
  bytes.writeUInt8(header.frameSizeMs, 3);
  return bytes;
}

export function codecHeaderBase64(header: CodecHeader): string {
  return encodeCodecHeader(header).toString("base64");
}

export function decodeCodecHeader(encoded: string): CodecHeader | null {
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length < 4) return null;
  return {
    sampleRate: bytes.readUInt16LE(0),
    framesPerPacket: bytes.readUInt8(2),
    frameSizeMs: bytes.readUInt8(3),
  };
}

export type AudioPacket = {
  streamId: number;
  packetId: number;
  opus: Uint8Array;
};

export function encodeAudioPacket(packet: AudioPacket): Buffer {
  const bytes = Buffer.alloc(AUDIO_HEADER_BYTES + packet.opus.byteLength);
  bytes.writeUInt8(AUDIO_PACKET_TYPE, 0);
  bytes.writeUInt32BE(packet.streamId >>> 0, 1);
  bytes.writeUInt32BE(packet.packetId >>> 0, 5);
  bytes.set(packet.opus, AUDIO_HEADER_BYTES);
  return bytes;
}

export function decodeAudioPacket(data: Uint8Array): AudioPacket | null {
  if (data.byteLength < AUDIO_HEADER_BYTES || data[0] !== AUDIO_PACKET_TYPE) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    streamId: view.getUint32(1, false),
    packetId: view.getUint32(5, false),
    opus: data.subarray(AUDIO_HEADER_BYTES),
  };
}

export function takePcmFrames(pending: number[], incoming: ArrayLike<number>, frameSamples: number): Int16Array[] {
  for (let index = 0; index < incoming.length; index += 1) pending.push(incoming[index] ?? 0);
  const frames: Int16Array[] = [];
  while (pending.length >= frameSamples) {
    frames.push(Int16Array.from(pending.splice(0, frameSamples)));
  }
  return frames;
}

/** True when RMS is below threshold (default ~-36 dBFS on 16-bit PCM). */
export function pcmIsSilent(pcm: ArrayLike<number>, threshold = 512): boolean {
  if (pcm.length === 0) return true;
  let sum = 0;
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = pcm[index] ?? 0;
    sum += sample * sample;
  }
  return Math.sqrt(sum / pcm.length) < threshold;
}
