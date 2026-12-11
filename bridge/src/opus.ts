import OpusScript from "opusscript";

import { outputPacketSamples, packedInt16, resampleInt16, upsample2xInt16 } from "./pcm.js";
import type { CodecHeader } from "./packets.js";

const RATES = [8000, 12000, 16000, 24000, 48000] as const;
type OpusRate = (typeof RATES)[number];

/** opusscript allocates a 2880-sample output buffer (60 ms at 48 kHz). */
export const OPUSSCRIPT_MAX_SAMPLES = 2880;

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
      const decodeRate = decodeRateForPacket(header, outputRate);
      const pcm = this.decode(opus, decodeRate);
      const expectedAtDecode = outputPacketSamples(header, decodeRate);
      const fitted = padOrTrim(pcm, expectedAtDecode);
      return toOutputRate(fitted, decodeRate, outputRate, expected);
    } catch {
      return this.conceal(header, outputRate);
    }
  }

  conceal(header: CodecHeader, outputRate = 48_000): Int16Array {
    const expected = outputPacketSamples(header, outputRate);
    try {
      const decodeRate = decodeRateForPacket(header, outputRate);
      const pcm = this.decode(new Uint8Array(), decodeRate);
      const expectedAtDecode = outputPacketSamples(header, decodeRate);
      return toOutputRate(padOrTrim(pcm, expectedAtDecode), decodeRate, outputRate, expected);
    } catch {
      return new Int16Array(expected);
    }
  }

  reset(): void {
    this.decoders.clear();
    this.encoders.clear();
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

/**
 * Pick an Opus decode rate whose packet (up to 120 ms) fits in opusscript's
 * 2880-sample buffer. 48 kHz can only hold 60 ms, which is why an 8 kHz /
 * 2 x 60 ms Zello packet was previously truncated and then padded with
 * silence — speech arrived as 60 ms on, 60 ms off.
 */
export function decodeRateForPacket(header: CodecHeader, outputRate: number): OpusRate {
  const durationMs = header.frameSizeMs * Math.max(1, header.framesPerPacket);
  if (durationMs <= 0) return normalizeRate(outputRate, 16000);
  const preferred = normalizeRate(outputRate, 16000);
  if ((preferred * durationMs) / 1000 <= OPUSSCRIPT_MAX_SAMPLES) return preferred;
  for (let index = RATES.length - 1; index >= 0; index -= 1) {
    const rate = RATES[index]!;
    if ((rate * durationMs) / 1000 <= OPUSSCRIPT_MAX_SAMPLES) return rate;
  }
  return 8000;
}

function toOutputRate(pcm: Int16Array, fromRate: number, toRate: number, expected: number): Int16Array {
  if (fromRate === toRate) return padOrTrim(pcm, expected);
  const scaled = fromRate * 2 === toRate ? upsample2xInt16(pcm) : resampleInt16(pcm, fromRate, toRate);
  return padOrTrim(scaled, expected);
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
