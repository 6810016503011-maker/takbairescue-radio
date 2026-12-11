import { writeFileSync } from "node:fs";

/** Little-endian mono 16-bit PCM WAV, for offline listening tests. */
export function encodeWav16(pcm: Int16Array, sampleRate: number): Buffer {
  const dataBytes = pcm.length * 2;
  const bytes = Buffer.alloc(44 + dataBytes);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + dataBytes, 4);
  bytes.write("WAVE", 8);
  bytes.write("fmt ", 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < pcm.length; index += 1) {
    bytes.writeInt16LE(pcm[index] ?? 0, 44 + index * 2);
  }
  return bytes;
}

export function writeWav16(path: string, pcm: Int16Array, sampleRate: number): void {
  writeFileSync(path, encodeWav16(pcm, sampleRate));
}
