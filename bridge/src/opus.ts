import OpusScript from "opusscript";

export class OpusCodec {
  private readonly encoder: OpusScript;
  private readonly decoder: OpusScript;

  constructor(sampleRate: 8000 | 12000 | 16000 | 24000 | 48000 = 16000) {
    this.encoder = new OpusScript(sampleRate, 1, OpusScript.Application.VOIP);
    this.decoder = new OpusScript(sampleRate, 1, OpusScript.Application.VOIP);
  }

  encode(pcm: Int16Array): Uint8Array {
    const encoded = this.encoder.encode(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), pcm.length);
    return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  }

  decode(opus: Uint8Array): Int16Array {
    const decoded = this.decoder.decode(Buffer.from(opus));
    return new Int16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 2);
  }
}
