package th.takbairescue.radio.core

/** Port of src/lib/vox.ts ("เปิดพูดอัตโนมัติ": talk when the mic hears a voice). */
object Vox {
    /** Raw RMS (0..1) thresholds, same numbers as the web. */
    val THRESHOLDS = mapOf("high" to 0.03, "medium" to 0.06, "low" to 0.1, "extreme" to 0.18)
    const val DEFAULT_SENSITIVITY = "medium"
    const val ACTIVATION_MS = 200L
    const val DEACTIVATION_MS = 800L

    data class Moment(val transmitting: Boolean = false, val loudSince: Long? = null, val quietSince: Long? = null)

    fun threshold(sensitivity: String): Double = THRESHOLDS[sensitivity] ?: THRESHOLDS.getValue(DEFAULT_SENSITIVITY)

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
