package th.takbairescue.radio.core

import th.takbairescue.radio.net.PowerCommand

/** Pure rules for admin remote power-on, used by RadioController and unit tests. */
object RemoteWake {
    const val NOTICE_WAKE = "ผู้ดูแลสั่งเปิดวิทยุ"
    const val NOTICE_REOPEN = "ผู้ดูแลเปิดวิทยุให้แล้ว"
    const val POLL_ON_MS = 15_000L
    const val POLL_REMOTE_OFF_MS = 10_000L
    const val POLL_STANDBY_MS = 30_000L

    /** Ignore remote `enabled: true` only when the user turned the radio off and opted out. */
    fun honorOn(wantOn: Boolean, allowRemoteWake: Boolean): Boolean = wantOn || allowRemoteWake

    fun pollDelayMs(
        wantOn: Boolean,
        remoteOff: Boolean,
        session: String,
        allowRemoteWake: Boolean,
    ): Long? {
        if (session.isEmpty()) return null
        if (remoteOff) return POLL_REMOTE_OFF_MS
        if (!wantOn) return if (allowRemoteWake) POLL_STANDBY_MS else null
        return POLL_ON_MS
    }

    fun watchWanted(wantOn: Boolean, session: String, allowRemoteWake: Boolean): Boolean {
        if (session.isEmpty()) return false
        return wantOn || allowRemoteWake
    }

    fun parseFcm(data: Map<String, String>): PowerCommand? {
        if (data["type"] != "radio-power") return null
        if (data["enabled"] != "true") return null
        val id = data["id"]?.trim().orEmpty()
        if (id.isEmpty()) return null
        val at = data["ts"]?.toLongOrNull() ?: 0L
        return PowerCommand(id, true, at)
    }
}
