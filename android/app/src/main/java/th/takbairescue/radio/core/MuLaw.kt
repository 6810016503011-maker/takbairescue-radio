package th.takbairescue.radio.core

import kotlin.math.min
import kotlin.math.sqrt

/** Port of the μ-law framing in src/lib/backup-channel.ts (168-byte frames, 8 kHz mono, 20 ms). */
object MuLaw {
    const val FRAME_SAMPLES = 160
    const val FRAME_BYTES = 168
    private const val BIAS = 132
    private const val CLIP = 32635

    fun linearToMulaw(sample: Int): Int {
        var value = sample.coerceIn(-32768, 32767)
        val sign = (value shr 8) and 128
        if (sign != 0) value = -value
        if (value > CLIP) value = CLIP
        value += BIAS
        var exponent = 7
        var mask = 16384
        while ((value and mask) == 0 && exponent > 0) { exponent -= 1; mask = mask shr 1 }
        val mantissa = (value shr (exponent + 3)) and 15
        return (sign or (exponent shl 4) or mantissa).inv() and 255
    }

    fun mulawToLinear(mulaw: Int): Int {
        val value = mulaw.inv() and 255
        val sign = value and 128
        val exponent = (value shr 4) and 7
        var magnitude = (((value and 15) shl 3) + BIAS) shl exponent
        magnitude -= BIAS
        return if (sign == 0) magnitude else -magnitude
    }

    fun encodeFrame(seq: Long, timestamp: Long, pcm: ShortArray): ByteArray {
        val frame = ByteArray(FRAME_BYTES)
        putU32(frame, 0, seq); putU32(frame, 4, timestamp)
        for (i in 0 until FRAME_SAMPLES) frame[8 + i] = linearToMulaw(if (i < pcm.size) pcm[i].toInt() else 0).toByte()
        return frame
    }

    /** Returns 160 PCM16 samples or null if the frame is too short. */
    fun decodeFrame(data: ByteArray): ShortArray? {
        if (data.size < FRAME_BYTES) return null
        return ShortArray(FRAME_SAMPLES) { mulawToLinear(data[8 + it].toInt() and 255).toShort() }
    }

    /** Same boosted RMS the web uses for the backup meter. */
    fun frameRms(pcm: ShortArray): Double {
        if (pcm.isEmpty()) return 0.0
        var total = 0.0
        for (s in pcm) { val f = s / 32768.0; total += f * f }
        return min(1.0, sqrt(total / pcm.size) * 4)
    }

    private fun putU32(b: ByteArray, off: Int, v: Long) {
        b[off] = (v shr 24).toByte(); b[off + 1] = (v shr 16).toByte()
        b[off + 2] = (v shr 8).toByte(); b[off + 3] = v.toByte()
    }
}
