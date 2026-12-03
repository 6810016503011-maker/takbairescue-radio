package th.takbairescue.radio.core

/** Port of src/lib/vox.ts ("เปิดพูดอัตโนมัติ": talk when the mic hears a voice). */
object Vox {
    /**
     * Speech-band RMS (0..1, after [VoxLevel]) thresholds for the Android mic.
     * The web numbers (0.03/0.06/0.1/0.18) assume Chrome's auto-gain; a phone mic read with
     * AudioRecord sits about 10 dB lower, so 1.0.16 and older never opened on normal speech.
     * high ≈ -38 dBFS, medium ≈ -33 dBFS, low ≈ -28 dBFS, extreme ≈ -22 dBFS.
     */
    val THRESHOLDS = mapOf("high" to 0.012, "medium" to 0.022, "low" to 0.04, "extreme" to 0.08)
    /** Speech has to be this many times louder than the room's background noise. */
    const val NOISE_RATIO = 2.5
    const val DEFAULT_SENSITIVITY = "medium"
    const val ACTIVATION_MS = 200L
    const val DEACTIVATION_MS = 800L

    data class Moment(val transmitting: Boolean = false, val loudSince: Long? = null, val quietSince: Long? = null)

    fun threshold(sensitivity: String): Double = THRESHOLDS[sensitivity] ?: THRESHOLDS.getValue(DEFAULT_SENSITIVITY)

    /** Threshold actually used: the chosen sensitivity, raised in a noisy place. */
    fun effectiveThreshold(sensitivity: String, noiseFloor: Double): Double =
        maxOf(threshold(sensitivity), noiseFloor * NOISE_RATIO)

    fun step(
        previous: Moment, now: Long, level: Double, threshold: Double,
        activationMs: Long = ACTIVATION_MS, deactivationMs: Long = DEACTIVATION_MS, canTransmit: Boolean,
    ): Moment {
        if (!canTransmit) return Moment()
        if (level >= threshold) {
            val loudSince = previous.loudSince ?: now
            val open = previous.transmitting || now - loudSince >= activationMs
            return Moment(open, loudSince, null)
        }
        if (!previous.transmitting) return Moment()
        val quietSince = previous.quietSince ?: now
        if (now - quietSince >= deactivationMs) return Moment()
        return Moment(true, null, quietSince)
    }
}

/**
 * Turns mic PCM into the VOX level: a real 100 Hz high-pass (drops hum and handling thumps,
 * keeps speech), 20 ms RMS, a short release so the gaps between syllables do not close VOX,
 * and a slow background-noise estimate.
 *
 * 1.0.16 used `x - 0.97 * prev` here, which is a pre-emphasis filter, not a high-pass: it cut
 * normal speech by ~10 dB, so with the web thresholds VOX never opened.
 */
class VoxLevel {
    private var rate = 0
    private var a = 0.0
    private var px = 0.0
    private var py = 0.0
    private var env = 0.0
    /** Smoothed speech level (0..1). */
    @Volatile var level = 0.0
        private set
    /** Background noise estimate (0..1). */
    @Volatile var noiseFloor = 0.0
        private set
    @Volatile var lastFrameAt = 0L
        private set
    private var frames = 0
    /** Off while VOX is sending, so a long talk does not teach the meter that speech is "noise". */
    @Volatile var adaptNoise = true

    /** New capture: restart the filter but keep the learned background noise. */
    @Synchronized
    fun restartFilter() { rate = 0; px = 0.0; py = 0.0 }

    @Synchronized
    fun reset() { rate = 0; px = 0.0; py = 0.0; env = 0.0; level = 0.0; noiseFloor = 0.0; frames = 0; lastFrameAt = 0L }

    /** Feed one chunk of 16-bit mono samples (about 10-20 ms). Returns the new level. */
    @Synchronized
    fun push(samples: ShortArray, count: Int, sampleRate: Int, now: Long = System.currentTimeMillis()): Double {
        if (count <= 0) return level
        if (sampleRate != rate) {
            rate = sampleRate
            val rc = 1.0 / (2 * Math.PI * 100.0)
            val dt = 1.0 / sampleRate.coerceAtLeast(1)
            a = rc / (rc + dt)
            px = 0.0; py = 0.0
        }
        var total = 0.0
        for (i in 0 until count) {
            val x = samples[i] / 32768.0
            py = a * (py + x - px); px = x
            total += py * py
        }
        return pushRms(kotlin.math.sqrt(total / count), now)
    }

    /** Feed an already computed RMS. */
    @Synchronized
    fun pushRms(rms: Double, now: Long = System.currentTimeMillis()): Double {
        val r = if (rms.isFinite()) rms.coerceIn(0.0, 1.0) else 0.0
        env = if (r >= env) r else maxOf(r, env * RELEASE)
        frames += 1
        noiseFloor = when {
            frames == 1 -> r
            r < noiseFloor -> noiseFloor + (r - noiseFloor) * 0.25 // quiet moment: follow down fast
            adaptNoise -> noiseFloor + (r - noiseFloor) * 0.0015 // steady noise: creep up (~13 s)
            else -> noiseFloor
        }
        level = env
        lastFrameAt = now
        return env
    }

    companion object {
        /** Per-chunk decay of the envelope (~150 ms to fall 10 dB at 20 ms chunks). */
        const val RELEASE = 0.86
    }
}
