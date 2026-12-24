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
)

data class ChatSnapshot(
    val messages: List<ChatMessage> = emptyList(),
    val pinnedId: String? = null,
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
        return ChatSnapshot(parseMessages(body.optJSONArray("messages")), pinned)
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
        if (kind != "text" && kind != "location" && kind != "photo") return null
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
        )
    }
}
