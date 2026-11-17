import OpusScript from "opusscript";

import { expectedPacketSamples, outputPacketSamples, packedInt16 } from "./pcm.js";
import type { CodecHeader } from "./packets.js";

const RATES = [8000, 12000, 16000, 24000, 48000] as const;
type OpusRate = (typeof RATES)[number];

export class OpusCodec {
  private readonly encoders = new Map<number, OpusScript>();
  private readonly decoders = new Map<number, OpusScript>();
  private readonly defaultRate: OpusRate;

  constructor(sampleRate: OpusRate = 16000) {
    this.defaultRate = sampleRate;
  }

  encode(pcm: Int16Array, sampleRate: number = this.defaultRate): Uint8Array {
    const encoder = this.encoder(sampleRate);
    const packed = packedInt16(pcm);
    const encoded = encoder.encode(Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength), packed.length);
    return new Uint8Array(encoded);
  }

  decode(opus: Uint8Array, sampleRate: number = this.defaultRate): Int16Array {
    const decoder = this.decoder(sampleRate);
    const decoded = decoder.decode(Buffer.from(opus));
    return packedInt16(new Int16Array(decoded.buffer, decoded.byteOffset, Math.floor(decoded.byteLength / 2)));
  }

  decodePacket(opus: Uint8Array, header: CodecHeader, outputRate = 48_000): Int16Array {
    const expected = outputPacketSamples(header, outputRate);
    try {
      const pcm = this.decode(opus, outputRate);
      if (pcm.length === expected || header.framesPerPacket <= 1) return padOrTrim(pcm, expected);
      if (pcm.length > expected) return packedInt16(pcm.subarray(0, expected));
      if (pcm.length * header.framesPerPacket === expected) {
        const frames = [pcm, ...this.decodeRemainingFrames(opus, header, expected - pcm.length, outputRate)];
        return concatOrPad(frames, expected);
      }
      return padOrTrim(pcm, expected);
    } catch {
      return this.conceal(header, outputRate);
    }
  }

  conceal(header: CodecHeader, outputRate = 48_000): Int16Array {
    const expected = outputPacketSamples(header, outputRate);
    try {
      const pcm = this.decode(new Uint8Array(), outputRate);
      return padOrTrim(pcm, expected);
    } catch {
      return new Int16Array(expected);
    }
  }

  reset(): void {
    this.decoders.clear();
    this.encoders.clear();
  }

  private decodeRemainingFrames(opus: Uint8Array, header: CodecHeader, remaining: number, outputRate: number): Int16Array[] {
    const frames: Int16Array[] = [];
    let offset = 0;
    // Skip the first self-delimited Opus packet, then decode the rest.
    const first = readOpusPacketLength(opus, 0);
    if (first <= 0) return frames;
    offset = first;
    while (offset < opus.length && remaining > 0) {
      const size = readOpusPacketLength(opus.subarray(offset), 0);
      if (size <= 0) break;
      try {
        const part = this.decode(opus.subarray(offset, offset + size), outputRate);
        frames.push(part);
        remaining -= part.length;
      } catch {
        frames.push(this.conceal({ ...header, framesPerPacket: 1 }));
        remaining -= expectedPacketSamples({ ...header, framesPerPacket: 1 });
      }
      offset += size;
    }
    return frames;
  }

  private encoder(sampleRate: number): OpusScript {
    const rate = normalizeRate(sampleRate, this.defaultRate);
    let encoder = this.encoders.get(rate);
    if (!encoder) {
      encoder = new OpusScript(rate, 1, OpusScript.Application.VOIP);
      this.encoders.set(rate, encoder);
    }
    return encoder;
  }

  private decoder(sampleRate: number): OpusScript {
    const rate = normalizeRate(sampleRate, this.defaultRate);
    let decoder = this.decoders.get(rate);
    if (!decoder) {
      decoder = new OpusScript(rate, 1, OpusScript.Application.VOIP);
      this.decoders.set(rate, decoder);
    }
    return decoder;
  }
}

function normalizeRate(sampleRate: number, fallback: OpusRate): OpusRate {
  for (const rate of RATES) if (rate === sampleRate) return rate;
  return fallback;
}

function padOrTrim(pcm: Int16Array, expected: number): Int16Array {
  if (pcm.length === expected) return packedInt16(pcm);
  if (pcm.length > expected) return packedInt16(pcm.subarray(0, expected));
  const padded = new Int16Array(expected);
  padded.set(pcm);
  return padded;
}

function concatOrPad(parts: Int16Array[], expected: number): Int16Array {
  const out = new Int16Array(expected);
  let offset = 0;
  for (const part of parts) {
    const room = expected - offset;
    if (room <= 0) break;
    out.set(part.length > room ? part.subarray(0, room) : part, offset);
    offset += Math.min(part.length, room);
  }
  return out;
}

/**
 * Best-effort length of one self-contained Opus packet at `offset`.
 * Used only when frames_per_packet > 1 and the payload is concatenated packets.
 * Returns 0 when the TOC cannot be parsed.
 */
export function readOpusPacketLength(bytes: Uint8Array, offset: number): number {
  if (offset >= bytes.length) return 0;
  const toc = bytes[offset] ?? 0;
  const config = toc >> 3;
  const cBits = toc & 0x03;
  let cursor = offset + 1;
  if (cBits === 0) {
    return bytes.length - offset;
  }
  if (cBits === 1 || cBits === 2) {
    return bytes.length - offset;
  }
  // Code 3: one byte of frame count / padding flags follows; we cannot always
  // split concatenated independent packets, so treat the rest as one packet.
  if (cursor >= bytes.length) return 0;
  return bytes.length - offset;
  void config;
}
