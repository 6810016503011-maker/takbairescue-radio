/** Copy into a tightly packed Int16 buffer so LiveKit cannot read past a Node Buffer pool offset. */
export function packedInt16(pcm: ArrayLike<number>): Int16Array {
  const copy = new Int16Array(pcm.length);
  copy.set(pcm);
  return copy;
}

/**
 * Cheap exact 2x upsample (linear midpoints). Used when opusscript can
 * decode 120 ms only at 24 kHz (its PCM buffer is 2880 samples) and LiveKit
 * needs 48 kHz. The source is already narrowband, so a full sinc is wasted.
 */
export function upsample2xInt16(input: Int16Array): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  const packed = packedInt16(input);
  const output = new Int16Array(packed.length * 2);
  for (let index = 0; index < packed.length - 1; index += 1) {
    const current = packed[index]!;
    const next = packed[index + 1]!;
    output[index * 2] = current;
    output[index * 2 + 1] = clipInt16((current + next) / 2);
  }
  const last = packed[packed.length - 1]!;
  output[(packed.length - 1) * 2] = last;
  output[(packed.length - 1) * 2 + 1] = last;
  return output;
}

export function clipInt16(value: number): number {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value < 0 ? Math.ceil(value - 0.5) : Math.floor(value + 0.5);
}

export function concatInt16(parts: Int16Array[]): Int16Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Int16Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function pcmRms(pcm: ArrayLike<number>): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = pcm[index] ?? 0;
    sum += sample * sample;
  }
  return Math.sqrt(sum / pcm.length);
}

export function expectedPacketSamples(header: { sampleRate: number; framesPerPacket: number; frameSizeMs: number }): number {
  return Math.round((header.sampleRate * header.frameSizeMs * Math.max(1, header.framesPerPacket)) / 1000);
}

export function outputPacketSamples(
  header: { framesPerPacket: number; frameSizeMs: number },
  outputRate: number,
): number {
  return Math.round((outputRate * header.frameSizeMs * Math.max(1, header.framesPerPacket)) / 1000);
}

/**
 * Windowed-sinc resampler. Cutoff follows the tighter Nyquist so upsampling
 * (e.g. 16 kHz → 48 kHz) does not leave spectral images that sound like hiss.
 */
export function resampleInt16(input: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate) return packedInt16(input);
  if (input.length === 0 || fromRate <= 0 || toRate <= 0) return new Int16Array(0);
  const ratio = toRate / fromRate;
  const outLength = Math.round(input.length * ratio);
  const output = new Int16Array(outLength);
  const zeros = 24;
  const cutoff = Math.min(1, ratio);
  for (let index = 0; index < outLength; index += 1) {
    const t = index / ratio;
    const center = Math.floor(t);
    let acc = 0;
    let gain = 0;
    const start = center - zeros + 1;
    const end = center + zeros;
    for (let tap = start; tap <= end; tap += 1) {
      const x = (t - tap) * cutoff;
      const weight = sinc(x) * hann(tap - t, zeros) * cutoff;
      const sample = tap < 0 || tap >= input.length ? 0 : input[tap]!;
      acc += sample * weight;
      gain += weight;
    }
    output[index] = clipInt16(gain === 0 ? acc : acc / gain);
  }
  return output;
}

/** Nearest-neighbour upsample — the quality we must not ship. Used only in tests. */
export function resampleNearest(input: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate) return packedInt16(input);
  const ratio = toRate / fromRate;
  const outLength = Math.round(input.length * ratio);
  const output = new Int16Array(outLength);
  for (let index = 0; index < outLength; index += 1) {
    const source = Math.min(input.length - 1, Math.max(0, Math.round(index / ratio)));
    output[index] = input[source] ?? 0;
  }
  return output;
}

function sinc(x: number): number {
  if (Math.abs(x) < 1e-8) return 1;
  const pix = Math.PI * x;
  return Math.sin(pix) / pix;
}

function hann(x: number, zeros: number): number {
  const abs = Math.abs(x);
  if (abs >= zeros) return 0;
  return 0.5 + 0.5 * Math.cos((Math.PI * abs) / zeros);
}
