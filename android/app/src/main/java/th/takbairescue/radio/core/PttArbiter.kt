package th.takbairescue.radio.core

/**
 * Merges every PTT input (screen button, notification, side keys, media buttons, HFP, HID keys)
 * into one held/not-held signal that drives the same transmit path as the on-screen button.
 *
 * Safety rules:
 *  - HOLD sources: down = talk, up = stop. Auto-repeat downs are ignored by the adapters.
 *  - TOGGLE sources (media buttons, notification): tap = start, next tap = stop.
 *  - A device that disconnects releases everything it was holding.
 *  - Nothing can stay keyed longer than [maxTalkMs] (stuck key / lost "up" event).
 */
class PttArbiter(
    var maxTalkMs: Long = DEFAULT_MAX_TALK_MS,
    private val clock: () -> Long = System::currentTimeMillis,
    private val onHeldChanged: (held: Boolean, reason: String) -> Unit,
) {
    enum class Mode { HOLD, TOGGLE }

    private val holding = LinkedHashMap<String, String?>() // source -> device id
    private var toggledBy: String? = null
    private var toggledDevice: String? = null
    private var keyedSince: Long? = null

    val held: Boolean get() = holding.isNotEmpty() || toggledBy != null

    @Synchronized
    fun press(source: String, mode: Mode = Mode.HOLD, deviceId: String? = null) {
        val before = held
        when (mode) {
            Mode.HOLD -> holding[source] = deviceId
            Mode.TOGGLE -> if (toggledBy != null) {
                toggledBy = null; toggledDevice = null
                holding.clear()
            } else {
                toggledBy = source; toggledDevice = deviceId
            }
        }
        emit(before, "press:$source")
    }

    @Synchronized
    fun release(source: String) {
        val before = held
        holding.remove(source)
        emit(before, "release:$source")
    }

    /** Device (BT / USB / headset) went away: drop whatever it was holding. */
    @Synchronized
    fun deviceLost(deviceId: String?) {
        val before = held
        if (deviceId == null) {
            holding.entries.removeAll { it.value != null }
            if (toggledDevice != null) { toggledBy = null; toggledDevice = null }
        } else {
            holding.entries.removeAll { it.value == deviceId }
            if (toggledDevice == deviceId) { toggledBy = null; toggledDevice = null }
        }
        emit(before, "device-lost")
    }

    /** Network loss, phone call, kick, power off, denied floor... */
    @Synchronized
    fun releaseAll(reason: String) {
        val before = held
        holding.clear(); toggledBy = null; toggledDevice = null
        emit(before, reason)
    }

    /** Called periodically by the service; enforces the max talk time. Returns ms left or null. */
    @Synchronized
    fun tick(): Long? {
        val since = keyedSince ?: return null
        val left = maxTalkMs - (clock() - since)
        if (left <= 0) {
            releaseAll("timeout")
            return 0
        }
        return left
    }

    private fun emit(before: Boolean, reason: String) {
        val now = held
        if (now && !before) keyedSince = clock()
        if (!now) keyedSince = null
        if (now != before) onHeldChanged(now, reason)
    }

    companion object {
        const val DEFAULT_MAX_TALK_MS = 90_000L
    }
}

/** Endless reconnect backoff: 1, 2, 4, 8, 15, 30, 30, 30 ... seconds. */
object ReconnectPolicy {
    private val steps = longArrayOf(1_000, 2_000, 4_000, 8_000, 15_000, 30_000)
    const val QUOTA_DELAY_MS = 15 * 60_000L
    fun delayFor(attempt: Int, quotaExceeded: Boolean = false): Long =
        if (quotaExceeded) QUOTA_DELAY_MS else steps[attempt.coerceIn(0, steps.size - 1)]

    /** Backup channel keeps the web rule: 0.5 s doubling, max 8 s. */
    fun backupDelay(attempt: Int): Long = minOf(30_000L, 500L * (1L shl attempt.coerceIn(0, 10)))
}
