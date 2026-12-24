package th.takbairescue.radio.core

/**
 * Port of src/lib/floor-control.ts + radio-console-state.ts.
 * Floor rules are decided on every client, exactly like the web app.
 */
enum class RadioRole(val wire: String) {
    REGULAR("regular"), PRIORITY("priority");

    companion object {
        fun fromWire(value: String?): RadioRole = if (value == "priority") PRIORITY else REGULAR
    }
}

enum class ConnectionState { CONNECTED, CONNECTING, RECONNECTING, OFFLINE }

data class FloorTalker(val identity: String, val role: RadioRole)

object FloorRules {
    const val MIC_MISSING_RELEASE_MS = 2500L

    fun canTransmitOverRadio(state: ConnectionState, powered: Boolean): Boolean =
        state == ConnectionState.CONNECTED && powered

    /** Priority talkers first, then by identity (same order as JS localeCompare for ASCII/Thai callsigns). */
    fun chooseFloorHolder(talkers: List<FloorTalker>): String? {
        val priority = talkers.filter { it.role == RadioRole.PRIORITY }
        val pool = if (priority.isNotEmpty()) priority else talkers
        return pool.map { it.identity }.sortedWith(IdentityOrder).firstOrNull()
    }

    fun localMayTransmit(
        pttHeld: Boolean,
        connection: ConnectionState,
        powered: Boolean,
        localIdentity: String,
        localRole: RadioRole,
        localMicLive: Boolean,
        remoteTransmitters: List<FloorTalker>,
    ): Boolean {
        if (!pttHeld || !canTransmitOverRadio(connection, powered)) return false
        if (localIdentity.isEmpty()) return false
        val remotes = uniqueTalkers(remoteTransmitters, localIdentity)
        if (remotes.isEmpty()) return true
        val holder = chooseFloorHolder(listOf(FloorTalker(localIdentity, localRole)) + remotes)
        return (localMicLive || localRole == RadioRole.PRIORITY) && holder == localIdentity
    }

    fun busyIdentity(
        localIdentity: String,
        localRole: RadioRole,
        localMicLive: Boolean,
        remoteTransmitters: List<FloorTalker>,
    ): String? {
        val remotes = uniqueTalkers(remoteTransmitters, localIdentity)
        if (remotes.isEmpty()) return null
        val all = (if (localMicLive) listOf(FloorTalker(localIdentity, localRole)) else emptyList()) + remotes
        val holder = chooseFloorHolder(all)
        if (holder == null || holder == localIdentity) return null
        return holder
    }

    fun pttAllowed(
        connected: Boolean,
        powered: Boolean,
        role: RadioRole,
        busyIdentity: String?,
        alreadyTransmitting: Boolean,
    ): Boolean {
        if (!connected || !powered) return false
        return role == RadioRole.PRIORITY || busyIdentity == null || alreadyTransmitting
    }

    fun shouldReleaseHeldFloor(
        holder: String?,
        micLive: Boolean,
        explicitRelease: Boolean,
        disconnected: Boolean,
        micMissingSince: Long?,
        now: Long,
    ): Boolean {
        if (holder == null) return false
        if (explicitRelease || disconnected) return true
        if (micLive || micMissingSince == null) return false
        return now - micMissingSince >= MIC_MISSING_RELEASE_MS
    }

    private fun uniqueTalkers(talkers: List<FloorTalker>, localIdentity: String): List<FloorTalker> {
        val seen = HashSet<String>()
        val out = ArrayList<FloorTalker>()
        for (t in talkers) {
            if (t.identity.isEmpty() || t.identity == localIdentity || !seen.add(t.identity)) continue
            out.add(t)
        }
        return out
    }

    /**
     * Matches String.prototype.localeCompare (ICU root collation) used by the web client.
     * On Android java.text.Collator is ICU-backed; ties fall back to code points so the order is total.
     */
    private val collator: java.text.Collator = java.text.Collator.getInstance(java.util.Locale.ROOT)
    val IdentityOrder: Comparator<String> = Comparator { a, b ->
        val c = synchronized(collator) { collator.compare(a, b) }
        if (c != 0) c else a.compareTo(b)
    }
}

/** mapLiveKitConnection from radio-access.ts */
fun mapLiveKitConnection(liveKitState: String, powered: Boolean): ConnectionState {
    if (!powered) return ConnectionState.OFFLINE
    return when (liveKitState.lowercase()) {
        "connected" -> ConnectionState.CONNECTED
        "connecting" -> ConnectionState.CONNECTING
        "reconnecting", "signalreconnecting" -> ConnectionState.RECONNECTING
        else -> ConnectionState.OFFLINE
    }
}

fun connectionLabel(state: ConnectionState): String = when (state) {
    ConnectionState.CONNECTED -> "เชื่อมต่อแล้ว"
    ConnectionState.CONNECTING -> "กำลังเชื่อมต่อ"
    ConnectionState.RECONNECTING -> "กำลังลองเชื่อมต่อใหม่"
    ConnectionState.OFFLINE -> "ยังไม่ได้เชื่อมต่อระบบวิทยุ"
}
