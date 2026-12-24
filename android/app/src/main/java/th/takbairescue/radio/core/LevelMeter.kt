package th.takbairescue.radio.core

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Port of src/lib/audio-meter.ts (same dBFS scale, segments and colours). */
object LevelMeter {
    const val SEGMENTS = 10

    fun rmsToDisplay(rms: Double): Double {
        if (!rms.isFinite() || rms <= 0.0025) return 0.0
        val db = 20 * log10(rms)
        return min(1.0, max(0.0, (db + 60) / 60))
    }

    fun smoothLevel(previous: Double, next: Double, decay: Double = 0.82): Double {
        if (next >= previous) return next
        val fallen = previous * decay
        return if (fallen < 0.01) max(0.0, next) else max(next, fallen)
    }

    enum class Color { GREEN, YELLOW, ORANGE, RED }

    fun segmentColor(index: Int, total: Int = SEGMENTS): Color {
        val position = (index + 1).toDouble() / total
        return when {
            position <= 0.5 -> Color.GREEN
            position <= 0.7 -> Color.YELLOW
            position <= 0.9 -> Color.ORANGE
            else -> Color.RED
        }
    }

    fun litSegments(level: Double, total: Int = SEGMENTS): Int {
        if (!level.isFinite() || level <= 0) return 0
        return min(total, max(0, (level * total).roundToInt()))
    }

    /** RMS (0..1) of 16-bit little-endian PCM. */
    fun rmsPcm16(buffer: ByteBuffer, frames: Int, channels: Int): Double {
        val b = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        b.position(0)
        val count = min(frames * max(1, channels), b.remaining() / 2)
        if (count <= 0) return 0.0
        var total = 0.0
        for (i in 0 until count) {
            val s = b.getShort(i * 2) / 32768.0
            total += s * s
        }
        return sqrt(total / count)
    }

    fun rmsShorts(samples: ShortArray, count: Int = samples.size): Double {
        if (count <= 0) return 0.0
        var total = 0.0
        for (i in 0 until count) {
            val s = samples[i] / 32768.0
            total += s * s
        }
        return sqrt(total / count)
    }
}
