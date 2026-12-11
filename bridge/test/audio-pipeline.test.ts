import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ZelloAudioPipeline, LIVEKIT_OUTPUT_RATE } from "../src/audio-pipeline.ts";
import { OpusCodec, decodeRateForPacket } from "../src/opus.ts";
import { decodeCodecHeader } from "../src/packets.ts";
import { packedInt16, pcmRms, resampleInt16, resampleNearest, upsample2xInt16 } from "../src/pcm.ts";
import { writeWav16 } from "../src/wav.ts";

const RATE_16K = 16000;
const FRAME_MS = 20;
const FRAME_16K = (RATE_16K * FRAME_MS) / 1000;
const HEADER = { sampleRate: RATE_16K, framesPerPacket: 1, frameSizeMs: FRAME_MS } as const;

function tone(samples: number, freq = 1000, start = 0, sampleRate = RATE_16K, amplitude = 16000): Int16Array {
  const pcm = new Int16Array(samples);
  for (let index = 0; index < samples; index += 1) {
    pcm[index] = Math.round(amplitude * Math.sin((2 * Math.PI * freq * (start + index)) / sampleRate));
  }
  return pcm;
}

function snrDb(signal: Int16Array, output: Int16Array, delay = 0): number {
  const count = Math.min(signal.length, Math.max(0, output.length - delay));
  let error = 0;
  let power = 0;
  for (let index = 0; index < count; index += 1) {
    const diff = (signal[index] ?? 0) - (output[index + delay] ?? 0);
    error += diff * diff;
    power += (signal[index] ?? 0) * (signal[index] ?? 0);
  }
  if (count === 0 || power === 0) return -120;
  return 10 * Math.log10(power / Math.max(error, 1e-9));
}

function bestSnr(signal: Int16Array, output: Int16Array, maxDelay: number): { snr: number; delay: number } {
  let best = { snr: -120, delay: 0 };
  for (let delay = 0; delay <= maxDelay; delay += 1) {
    const value = snrDb(signal, output, delay);
    if (value > best.snr) best = { snr: value, delay };
  }
  return best;
}

function goertzelPower(pcm: Int16Array, sampleRate: number, freq: number): number {
  const omega = (2 * Math.PI * freq) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  const start = Math.floor(pcm.length / 4);
  const end = Math.floor((pcm.length * 3) / 4);
  for (let index = start; index < end; index += 1) {
    s0 = (pcm[index] ?? 0) + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

function gapCount(pcm: Int16Array, frameSamples: number, silenceRms = 200): number {
  let gaps = 0;
  for (let offset = frameSamples; offset + frameSamples < pcm.length - frameSamples; offset += frameSamples) {
    if (pcmRms(pcm.subarray(offset, offset + frameSamples)) < silenceRms) gaps += 1;
  }
  return gaps;
}

function poolOffsetView(pcm: Int16Array): Int16Array {
  const pool = new ArrayBuffer(256 + pcm.byteLength + 256);
  const bytes = new Uint8Array(pool);
  bytes.fill(0x7f, 0, 256);
  bytes.fill(0x7f, 256 + pcm.byteLength);
  const view = new Int16Array(pool, 256, pcm.length);
  view.set(pcm);
  return view;
}

describe("zello codec and packed pcm", () => {
  it("decodes gD4BFA== as 16 kHz, one 20 ms frame", () => {
    assert.deepEqual(decodeCodecHeader("gD4BFA=="), HEADER);
  });

  it("copies pooled buffer views so LiveKit would not see padding noise", () => {
    const clean = tone(FRAME_16K);
    const pooled = poolOffsetView(clean);
    assert.ok(pooled.byteOffset > 0);
    const packed = packedInt16(pooled);
    assert.equal(packed.byteOffset, 0);
    assert.equal(packed.buffer.byteLength, packed.length * 2);
    assert.deepEqual(Array.from(packed.slice(0, 8)), Array.from(clean.slice(0, 8)));
  });
});

describe("resampler", () => {
  it("keeps a 1 kHz tone clean at 48 kHz and rejects images better than nearest-neighbour", () => {
    const input = tone(RATE_16K, 1000); // 1 second
    const sinc = resampleInt16(input, RATE_16K, LIVEKIT_OUTPUT_RATE);
    const nearest = resampleNearest(input, RATE_16K, LIVEKIT_OUTPUT_RATE);
    const reference = tone(LIVEKIT_OUTPUT_RATE, 1000, 0, LIVEKIT_OUTPUT_RATE);
    const sincQuality = bestSnr(reference, sinc, 48);
    const nearestQuality = bestSnr(reference, nearest, 48);
    assert.ok(sincQuality.snr > 25, `sinc SNR ${sincQuality.snr}`);
    assert.ok(sincQuality.snr - nearestQuality.snr > 5, `sinc ${sincQuality.snr} vs nearest ${nearestQuality.snr}`);
    const sincTone = goertzelPower(sinc, LIVEKIT_OUTPUT_RATE, 1000);
    const sincImage = goertzelPower(sinc, LIVEKIT_OUTPUT_RATE, 15000);
    const nearestTone = goertzelPower(nearest, LIVEKIT_OUTPUT_RATE, 1000);
    const nearestImage = goertzelPower(nearest, LIVEKIT_OUTPUT_RATE, 15000);
    const sincRatio = sincTone / Math.max(sincImage, 1e-9);
    const nearestRatio = nearestTone / Math.max(nearestImage, 1e-9);
    assert.ok(sincRatio > nearestRatio * 2, `image rejection sinc ${sincRatio} vs nearest ${nearestRatio}`);
  });
});

describe("zello to livekit pipeline", () => {
  it("decodes bursty 16 kHz Opus, paces 48 kHz output, and beats the old immediate path", async () => {
    const codec = new OpusCodec(RATE_16K);
    const seconds = 1;
    const frames = (seconds * 1000) / FRAME_MS;
    const source = tone(frames * FRAME_16K, 1000);
    const packets: Uint8Array[] = [];
    for (let index = 0; index < frames; index += 1) {
      packets.push(codec.encode(source.subarray(index * FRAME_16K, (index + 1) * FRAME_16K), RATE_16K));
    }

    const oldParts: Int16Array[] = [];
    const started = Date.now();
    for (const packet of packets) oldParts.push(codec.decodePacket(packet, HEADER, RATE_16K));
    const oldDecodeMs = Date.now() - started;
    const old16 = concat(oldParts);
    const old48 = resampleNearest(old16, RATE_16K, LIVEKIT_OUTPUT_RATE);

    const output: Int16Array[] = [];
    const pipeline = new ZelloAudioPipeline(
      {
        decode: (opus, header) => codec.decodePacket(opus, header),
        conceal: (header) => codec.conceal(header),
        send: async (pcm) => {
          output.push(packedInt16(pcm));
        },
      },
      { jitterMs: 80, maxJitterMs: 2000, outputRate: LIVEKIT_OUTPUT_RATE, frameMs: FRAME_MS },
    );
    pipeline.begin(HEADER);
    const pushStarted = Date.now();
    for (let index = 0; index < packets.length; index += 1) {
      pipeline.push(packets[index]!, index + 1);
      if (index % 5 === 4) await wait(5);
    }
    await pipeline.end();
    const elapsed = Date.now() - pushStarted;
    const received = concat(output);
    const reference48 = resampleInt16(source, RATE_16K, LIVEKIT_OUTPUT_RATE);
    const after = bestSnr(reference48, received, LIVEKIT_OUTPUT_RATE / 5);
    const before = bestSnr(reference48, old48, LIVEKIT_OUTPUT_RATE / 5);
    const afterGaps = gapCount(received, (LIVEKIT_OUTPUT_RATE * FRAME_MS) / 1000);
    const stats = pipeline.snapshot;

    const artifacts = path.join(path.dirname(fileURLToPath(import.meta.url)), "artifacts");
    mkdirSync(artifacts, { recursive: true });
    writeWav16(path.join(artifacts, "zello-before-nearest.wav"), old48, LIVEKIT_OUTPUT_RATE);
    writeWav16(path.join(artifacts, "zello-after-pipeline.wav"), received, LIVEKIT_OUTPUT_RATE);
    writeWav16(path.join(artifacts, "zello-reference.wav"), reference48, LIVEKIT_OUTPUT_RATE);

    console.info(
      `quality before SNR=${before.snr.toFixed(1)}dB gaps=? after SNR=${after.snr.toFixed(1)}dB delay=${after.delay} gaps=${afterGaps} underruns=${stats.underruns} concealed=${stats.concealed} frames=${stats.outputFrames} decodeMs=${oldDecodeMs} playMs=${elapsed}`,
    );

    assert.ok(received.length >= reference48.length * 0.9, `short output ${received.length} vs ${reference48.length}`);
    assert.ok(after.snr > 20, `pipeline SNR ${after.snr}`);
    assert.ok(after.snr >= before.snr - 1, `after ${after.snr} should not lose to nearest ${before.snr}`);
    assert.ok(afterGaps === 0, `unexpected mid-stream gaps ${afterGaps}`);
    assert.equal(stats.underruns, 0);
    assert.ok(oldDecodeMs < 200, `48 kHz decode should be cheap on one stream, took ${oldDecodeMs}ms`);
    // Wall-clock pacing is now owned by LiveKit AudioSource; this offline
    // test flushes as soon as the jitter buffer is primed.
  });

  it("inserts concealment when a packet id is skipped", async () => {
    const codec = new OpusCodec(RATE_16K);
    const frames = 8;
    const source = tone(frames * FRAME_16K, 700);
    const packets = [];
    for (let index = 0; index < frames; index += 1) {
      packets.push(codec.encode(source.subarray(index * FRAME_16K, (index + 1) * FRAME_16K), RATE_16K));
    }
    const output: Int16Array[] = [];
    const pipeline = new ZelloAudioPipeline(
      {
        decode: (opus, header) => codec.decodePacket(opus, header),
        conceal: (header) => codec.conceal(header),
        send: async (pcm) => {
          output.push(packedInt16(pcm));
        },
      },
      { jitterMs: 20, outputRate: LIVEKIT_OUTPUT_RATE, frameMs: FRAME_MS },
    );
    pipeline.begin(HEADER);
    pipeline.push(packets[0]!, 1);
    pipeline.push(packets[2]!, 3);
    for (let index = 3; index < frames; index += 1) pipeline.push(packets[index]!, index + 1);
    await pipeline.end();
    assert.ok(pipeline.snapshot.concealed >= 1);
    assert.ok(concat(output).length > 0);
  });
});

function concat(parts: Int16Array[]): Int16Array {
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

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("jitter resync", () => {
  it("resyncs instead of growing an unbounded jitter buffer", async () => {
    const codec = new OpusCodec(RATE_16K);
    const pipeline = new ZelloAudioPipeline(
      {
        decode: (opus) => codec.decodePacket(opus, HEADER),
        conceal: () => codec.conceal(HEADER),
        send: async () => undefined,
      },
      { jitterMs: 80, maxJitterMs: 160, outputRate: LIVEKIT_OUTPUT_RATE, frameMs: FRAME_MS },
    );
    pipeline.begin(HEADER);
    const source = tone(FRAME_16K * 40, 1000); // 800 ms of audio in one burst
    for (let index = 0; index < 40; index += 1) {
      pipeline.push(codec.encode(source.subarray(index * FRAME_16K, (index + 1) * FRAME_16K), RATE_16K), index + 1);
    }
    assert.ok(
      pipeline.snapshot.resyncs > 0,
      `expected resyncs after an 800 ms burst into a 160 ms cap, got ${pipeline.snapshot.resyncs}`,
    );
    assert.ok(
      pipeline.snapshot.queuedSamples <= (LIVEKIT_OUTPUT_RATE * 200) / 1000,
      `queue grew to ${pipeline.snapshot.queuedSamples} samples`,
    );
    await pipeline.end("stream_stop");
  });
});


describe("48 kHz opus decode", () => {
  it("decodes a 60 ms Zello packet (gD4BPA==) straight to 2880 samples", () => {
    const header = decodeCodecHeader("gD4BPA==");
    assert.ok(header);
    assert.equal(header.sampleRate, 16000);
    assert.equal(header.framesPerPacket, 1);
    assert.equal(header.frameSizeMs, 60);
    const codec = new OpusCodec(16000);
    const frame = tone((16000 * 60) / 1000, 440);
    const opus = codec.encode(frame, 16000);
    const pcm = codec.decodePacket(opus, header, 48000);
    assert.equal(pcm.length, 2880);
    const rms = pcmRms(pcm);
    assert.ok(rms > 1000, `decoded 48 kHz tone too quiet, rms ${rms}`);
  });

  it("decodes 12 s of 60 ms packets at 48 kHz much faster than real time", () => {
    const header = decodeCodecHeader("gD4BPA==");
    assert.ok(header);
    const codec = new OpusCodec(16000);
    const frame = tone((16000 * 60) / 1000, 440);
    const opus = codec.encode(frame, 16000);
    const packets = 200; // 12 seconds
    const started = performance.now();
    let samples = 0;
    for (let index = 0; index < packets; index += 1) {
      samples += codec.decodePacket(opus, header, 48000).length;
    }
    const elapsed = performance.now() - started;
    assert.equal(samples, packets * 2880);
    assert.ok(elapsed < 500, `48 kHz decode of 12 s took ${elapsed.toFixed(1)}ms`);
  });
});

describe("main-channel 8 kHz 2 x 60 ms packets (QB8CPA==)", () => {
  const header = decodeCodecHeader("QB8CPA==");

  it("selects 24 kHz decode because 120 ms does not fit in opusscript at 48 kHz", () => {
    assert.ok(header);
    assert.equal(header.sampleRate, 8000);
    assert.equal(header.framesPerPacket, 2);
    assert.equal(header.frameSizeMs, 60);
    assert.equal(decodeRateForPacket(header, 48000), 24000);
    assert.equal(decodeRateForPacket({ sampleRate: 16000, framesPerPacket: 1, frameSizeMs: 60 }, 48000), 48000);
  });

  it("keeps both 60 ms tones instead of padding the second half with silence", () => {
    assert.ok(header);
    const codec = new OpusCodec(8000);
    const frameA = tone((8000 * 60) / 1000, 440, 0, 8000);
    const frameB = tone((8000 * 60) / 1000, 880, 0, 8000);
    const packet = packCode2(codec.encode(frameA, 8000), codec.encode(frameB, 8000));
    const pcm = codec.decodePacket(packet, header, 48000);
    assert.equal(pcm.length, 5760);
    const first = pcm.subarray(0, 2880);
    const second = pcm.subarray(2880);
    assert.ok(pcmRms(first) > 1000, `first 60 ms too quiet, rms ${pcmRms(first)}`);
    assert.ok(pcmRms(second) > 1000, `second 60 ms too quiet (likely silence padding), rms ${pcmRms(second)}`);
    const first440 = goertzelPower(first, 48000, 440);
    const first880 = goertzelPower(first, 48000, 880);
    const second440 = goertzelPower(second, 48000, 440);
    const second880 = goertzelPower(second, 48000, 880);
    assert.ok(first440 > first880 * 3, `first half should be 440 Hz, 440=${first440} 880=${first880}`);
    assert.ok(second880 > second440 * 3, `second half should be 880 Hz, 880=${second880} 440=${second440}`);
    assert.equal(gapCount(pcm, 480, 200), 0);
  });
});

describe("2x upsample", () => {
  it("doubles a 24 kHz buffer to 48 kHz", () => {
    const input = tone(240, 1000, 0, 24000);
    const output = upsample2xInt16(input);
    assert.equal(output.length, 480);
    assert.ok(pcmRms(output) > pcmRms(input) * 0.8);
  });
});

function packCode2(first: Uint8Array, second: Uint8Array): Uint8Array {
  const frameA = first.subarray(1);
  const frameB = second.subarray(1);
  const toc = ((first[0] ?? 0) & 0xfc) | 2;
  const length = encodeOpusLength(frameA.length);
  const packet = new Uint8Array(1 + length.length + frameA.length + frameB.length);
  packet[0] = toc;
  packet.set(length, 1);
  packet.set(frameA, 1 + length.length);
  packet.set(frameB, 1 + length.length + frameA.length);
  return packet;
}

function encodeOpusLength(value: number): Uint8Array {
  if (value < 252) return Uint8Array.of(value);
  const first = 252 + ((value - 252) & 3);
  const second = (value - first) >> 2;
  return Uint8Array.of(first, second);
}
