package th.takbairescue.radio.core

data class TransportChoice(
    val useBackup: Boolean,
    val label: String?,
    val linkIsBackup: Boolean,
)

const val TRANSPORT_PRIMARY_LABEL = "ระบบหลัก"
const val TRANSPORT_BACKUP_LABEL = "ระบบสำรอง"

fun chooseTransport(
    channel: RadioChannel,
    powered: Boolean,
    livekitConnected: Boolean,
    backupAvailable: Boolean,
): TransportChoice {
    if (!powered) return TransportChoice(false, null, false)
    if (channel == RadioChannel.BACKUP) {
        return TransportChoice(backupAvailable, TRANSPORT_BACKUP_LABEL, backupAvailable)
    }
    if (livekitConnected) return TransportChoice(false, TRANSPORT_PRIMARY_LABEL, false)
    if (backupAvailable) return TransportChoice(true, TRANSPORT_BACKUP_LABEL, true)
    return TransportChoice(false, null, false)
}
