package th.takbairescue.radio.core

data class TransportChoice(
    val useBackup: Boolean,
    val label: String?,
    val linkIsBackup: Boolean,
)

const val TRANSPORT_PRIMARY_LABEL = "ระบบหลัก"
const val TRANSPORT_BACKUP_LABEL = "ระบบสำรอง"
const val TRANSPORT_STABLE_MS = 8_000L
const val TRANSPORT_MIN_DWELL_MS = 10 * 60 * 1000L

fun chooseTransport(
    channel: RadioChannel,
    powered: Boolean,
    livekitConnected: Boolean,
    backupAvailable: Boolean,
    preferBackup: Boolean = false,
    livekitStable: Boolean = true,
    lastFailoverAt: Long = 0L,
    now: Long = System.currentTimeMillis(),
): TransportChoice {
    if (!powered) return TransportChoice(false, null, false)
    if (channel == RadioChannel.BACKUP) {
        return TransportChoice(backupAvailable, TRANSPORT_BACKUP_LABEL, backupAvailable)
    }
    val inDwell = lastFailoverAt > 0L && now - lastFailoverAt < TRANSPORT_MIN_DWELL_MS
    val mayUseLiveKit = livekitConnected && livekitStable && !preferBackup && !inDwell
    if (mayUseLiveKit) return TransportChoice(false, TRANSPORT_PRIMARY_LABEL, false)
    if (backupAvailable) return TransportChoice(true, TRANSPORT_BACKUP_LABEL, true)
    if (livekitConnected) return TransportChoice(false, TRANSPORT_PRIMARY_LABEL, false)
    return TransportChoice(false, null, false)
}
