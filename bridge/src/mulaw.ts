const BIAS = 132;
const CLIP = 32635;

export const BACKUP_FRAME_SAMPLES = 160;
export const BACKUP_SAMPLE_RATE = 8000;
export const BACKUP_FRAME_BYTES = 168;

export function linearToMulaw(sample: number): number {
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

export function mulawToLinear(mulaw: number): number {
  const value = ~mulaw & 255;
  const sign = value & 128;
  const exponent = (value >> 4) & 7;
  let magnitude = (((value & 15) << 3) + BIAS) << exponent;
  magnitude -= BIAS;
  return sign !== 0 ? -magnitude : magnitude;
}

export function pcm16ToMulaw(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(pcm.length);
  for (let index = 0; index < pcm.length; index += 1) out[index] = linearToMulaw(pcm[index] ?? 0);
  return out;
}

export function mulawToPcm16(mulaw: Uint8Array): Int16Array {
  const out = new Int16Array(mulaw.length);
  for (let index = 0; index < mulaw.length; index += 1) out[index] = mulawToLinear(mulaw[index] ?? 0);
  return out;
}

export function encodeBackupFrame(seq: number, timestamp: number, mulaw: Uint8Array): Buffer {
  const frame = Buffer.alloc(BACKUP_FRAME_BYTES);
  frame.writeUInt32BE(seq >>> 0, 0);
  frame.writeUInt32BE(timestamp >>> 0, 4);
  Buffer.from(mulaw.subarray(0, BACKUP_FRAME_SAMPLES)).copy(frame, 8);
  return frame;
}

export function decodeBackupFrame(data: Buffer | Uint8Array): Uint8Array | null {
  if (data.byteLength < BACKUP_FRAME_BYTES) return null;
  return Uint8Array.from(data.subarray(8, 8 + BACKUP_FRAME_SAMPLES));
}
