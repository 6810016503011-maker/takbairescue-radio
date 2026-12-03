package th.takbairescue.radio.core

/** Port of memberRoleOf in use-livekit-radio.ts. */
enum class MemberRole(val label: String) { ADMIN("แอดมิน"), USER("ผู้ใช้ทั่วไป"), ZELLO("Zello (ระบบเชื่อมต่อ)") }

fun memberRoleOf(identity: String, name: String?, attributes: Map<String, String>): MemberRole {
    if (attributes["radioAdmin"] == "1") return MemberRole.ADMIN
    if (!attributes.containsKey("radioRole") && (name == "Zello" || identity == "Zello")) return MemberRole.ZELLO
    return MemberRole.USER
}

enum class MemberStatus { ONLINE, TALKING, RECONNECTING }

data class RadioMember(val identity: String, val status: MemberStatus, val role: MemberRole, val isLocal: Boolean)
