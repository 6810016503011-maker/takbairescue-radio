package th.takbairescue.radio.core

import org.json.JSONArray
import org.json.JSONObject

data class ChatMessage(
    val id: String,
    val kind: String,
    val from: String,
    val at: Long,
    val text: String? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    val accuracy: Double? = null,
    val note: String? = null,
    val photoId: String? = null,
    val voiceId: String? = null,
    val durationSec: Double? = null,
    val expiresAt: Long? = null,
    val fromName: String? = null,
    val voiceExpired: Boolean = false,
    val ai: Boolean = false,
)

data class ChatSnapshot(
    val messages: List<ChatMessage> = emptyList(),
    val pinnedId: String? = null,
    val members: List<String> = emptyList(),
    val aiMuted: Boolean = false,
    val aiThinking: Boolean = false,
    val aiRequestId: String? = null,
)

object ChatModels {
    fun mapsUrl(lat: Double, lng: Double): String = "https://maps.google.com/?q=$lat,$lng"

    fun unreadLabel(count: Int): String? = when {
        count <= 0 -> null
        count > 99 -> "99+"
        else -> count.toString()
    }

    fun parseSnapshot(body: JSONObject?): ChatSnapshot {
        if (body == null || !body.optBoolean("ok")) return ChatSnapshot()
        val pinned = body.optString("pinnedId").ifBlank { null }
        val members = buildList {
            val arr = body.optJSONArray("members")
            if (arr != null) for (i in 0 until arr.length()) {
                val name = arr.optString(i).trim()
                if (name.isNotEmpty()) add(name)
            }
        }
        return ChatSnapshot(
            parseMessages(body.optJSONArray("messages")),
            pinned,
            members,
            body.optBoolean("aiMuted"),
            body.optBoolean("aiThinking"),
            body.optString("aiRequestId").ifBlank { null },
        )
    }

    fun parseMessages(array: JSONArray?): List<ChatMessage> {
        if (array == null) return emptyList()
        val out = ArrayList<ChatMessage>(array.length())
        for (i in 0 until array.length()) {
            parseMessage(array.optJSONObject(i))?.let(out::add)
        }
        return out
    }

    fun parseMessage(o: JSONObject?): ChatMessage? {
        if (o == null) return null
        val id = o.optString("id").trim()
        val kind = o.optString("kind").trim()
        val from = o.optString("from").trim()
        val at = o.optLong("at")
        if (id.isEmpty() || from.isEmpty() || at <= 0L) return null
        if (kind != "text" && kind != "location" && kind != "photo" && kind != "voice") return null
        val expiresAt = if (o.has("expiresAt")) o.optLong("expiresAt") else null
        return ChatMessage(
            id = id,
            kind = kind,
            from = from,
            at = at,
            text = o.optString("text").ifBlank { null },
            lat = if (o.has("lat")) o.optDouble("lat") else null,
            lng = if (o.has("lng")) o.optDouble("lng") else null,
            accuracy = if (o.has("accuracy")) o.optDouble("accuracy") else null,
            note = o.optString("note").ifBlank { null },
            photoId = o.optString("photoId").ifBlank { null },
            voiceId = o.optString("voiceId").ifBlank { null },
            durationSec = if (o.has("durationSec")) o.optDouble("durationSec") else null,
            expiresAt = expiresAt,
            fromName = o.optString("fromName").ifBlank { null },
            voiceExpired = o.optBoolean("voiceExpired") || (expiresAt != null && expiresAt <= System.currentTimeMillis()),
            ai = o.optBoolean("ai") || from == "TAKBAIRESCUE AI",
        )
    }

    fun mentionQuery(text: String): String? {
        val match = Regex("""(?:^|\s)@([^\s@]*)$""").find(text) ?: return null
        return match.groupValues[1]
    }

    fun insertMention(text: String, name: String): String =
        text.replace(Regex("""(?:^|\s)@([^\s@]*)$""")) { result ->
            val prefix = if (result.value.startsWith("@")) "" else result.value.take(1)
            "$prefix@$name "
        }
}
