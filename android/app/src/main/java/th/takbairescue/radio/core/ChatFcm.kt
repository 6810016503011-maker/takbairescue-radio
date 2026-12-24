package th.takbairescue.radio.core

/** Chat FCM is data-only and must never be treated as a radio power command. */
object ChatFcm {
    const val TYPE = "chat-message"

    data class Notice(
        val id: String,
        val from: String,
        val kind: String,
        val preview: String,
        val ts: Long,
    )

    fun parse(data: Map<String, String>): Notice? {
        if (data["type"] != TYPE) return null
        val id = data["id"]?.trim().orEmpty()
        if (id.isEmpty()) return null
        return Notice(
            id = id,
            from = data["from"]?.trim().orEmpty().ifBlank { "ทีมกู้ภัย" },
            kind = data["kind"]?.trim().orEmpty().ifBlank { "text" },
            preview = data["preview"]?.trim().orEmpty().ifBlank { "ข้อความใหม่" },
            ts = data["ts"]?.toLongOrNull() ?: 0L,
        )
    }

    fun shouldNotify(allowRemoteWake: Boolean, chatMuted: Boolean, session: String): Boolean {
        if (session.isEmpty()) return false
        if (!allowRemoteWake) return false
        if (chatMuted) return false
        return true
    }
}
