package th.takbairescue.radio.core

import java.text.Collator
import java.util.Locale

data class KnownMember(
    val callsign: String,
    val role: String = "regular",
    val hasFcm: Boolean = false,
    val allowRemoteWake: Boolean = true,
    val lastSeenAt: Long = 0L,
)

data class AdminRosterRow(
    val callsign: String,
    val online: Boolean,
    val roleLabel: String,
    val statusLabel: String,
)

/** Merge live LiveKit members with server-known callsigns for the admin power list. */
object AdminRoster {
    private val thai = Collator.getInstance(Locale.forLanguageTag("th-TH"))

    fun merge(
        live: List<RadioMember>,
        known: List<KnownMember>,
        localCallsign: String?,
    ): List<AdminRosterRow> {
        val online = live
            .filter { !it.isLocal && it.role != MemberRole.ZELLO && it.identity != localCallsign }
            .associateBy { it.identity }
        val knownByName = known.associateBy { it.callsign }
        val names = LinkedHashSet<String>()
        names.addAll(online.keys)
        names.addAll(knownByName.keys)
        names.remove(localCallsign)
        names.remove("Zello")
        return names.map { name ->
            val liveMember = online[name]
            val knownMember = knownByName[name]
            val onlineNow = liveMember != null
            AdminRosterRow(
                callsign = name,
                online = onlineNow,
                roleLabel = liveMember?.role?.label
                    ?: if (knownMember?.role == "priority") "สิทธิ์แทรก" else MemberRole.USER.label,
                statusLabel = if (onlineNow) "ออนไลน์" else "ออฟไลน์ / ปิดวิทยุ",
            )
        }.sortedWith { left, right ->
            when {
                left.online != right.online -> if (left.online) -1 else 1
                else -> thai.compare(left.callsign, right.callsign)
            }
        }
    }
}
