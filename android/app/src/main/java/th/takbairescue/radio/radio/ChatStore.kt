package th.takbairescue.radio.radio

import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import th.takbairescue.radio.core.ChatMessage
import th.takbairescue.radio.core.ChatModels
import th.takbairescue.radio.net.ApiResult

data class ChatUiState(
    val messages: List<ChatMessage> = emptyList(),
    val pinnedId: String? = null,
    val unread: Int = 0,
    val watching: Boolean = false,
    val error: String? = null,
    val openRequested: Boolean = false,
    val members: List<String> = emptyList(),
    val aiMuted: Boolean = false,
    val aiThinking: Boolean = false,
    val aiRequestId: String? = null,
)

object ChatStore {
    private val _ui = MutableStateFlow(ChatUiState())
    val ui: StateFlow<ChatUiState> = _ui
    private var pollJob: Job? = null
    private var seenAt = 0L

    fun start() {
        if (pollJob?.isActive == true) return
        pollJob = RadioController.scope.launch {
            while (isActive) {
                refresh()
                delay(3_000)
            }
        }
    }

    fun stop() {
        pollJob?.cancel()
        pollJob = null
        seenAt = 0L
        _ui.value = ChatUiState()
    }

    fun setWatching(watching: Boolean) {
        _ui.update { current ->
            val last = current.messages.lastOrNull()?.at ?: seenAt
            if (watching) seenAt = maxOf(seenAt, last)
            current.copy(watching = watching, unread = if (watching) 0 else current.unread, openRequested = false)
        }
    }

    fun requestOpen() {
        _ui.update { it.copy(openRequested = true) }
        RadioController.scope.launch { refresh() }
    }

    suspend fun refresh() {
        val token = RadioController.liveToken()
        if (token.isEmpty()) return
        val body = RadioController.api().getChat(token) ?: run {
            _ui.update { it.copy(error = "โหลดแชทไม่สำเร็จ") }
            return
        }
        val snap = ChatModels.parseSnapshot(body)
        _ui.update { current ->
            val last = snap.messages.lastOrNull()
            val unread = if (current.watching) {
                if (last != null) seenAt = maxOf(seenAt, last.at)
                0
            } else {
                val me = RadioController.ui.value.callsign
                snap.messages.count { it.at > seenAt && it.from != me }
            }
            current.copy(
                messages = snap.messages,
                pinnedId = snap.pinnedId,
                unread = unread,
                error = null,
                members = snap.members,
                aiMuted = snap.aiMuted,
                aiThinking = snap.aiThinking,
                aiRequestId = snap.aiRequestId,
            )
        }
    }

    suspend fun sendText(text: String): String? = send(JSONObject().put("action", "send").put("kind", "text").put("text", text))

    suspend fun sendLocation(lat: Double, lng: Double, accuracy: Float?): String? {
        val body = JSONObject().put("action", "send").put("kind", "location").put("lat", lat).put("lng", lng)
        if (accuracy != null) body.put("accuracy", accuracy.toDouble())
        return send(body)
    }

    suspend fun sendPhoto(dataUrl: String): String? {
        val token = RadioController.liveToken()
        if (token.isEmpty()) return "กรุณาเข้าสู่ระบบวิทยุก่อนใช้แชท"
        return when (val result = RadioController.api().postChatPhoto(token, dataUrl)) {
            is ApiResult.Ok -> { refresh(); null }
            is ApiResult.Err -> photoError(result.error)
        }
    }

    suspend fun admin(action: String, id: String? = null): String? {
        val body = JSONObject().put("action", action)
        if (!id.isNullOrBlank()) body.put("id", id)
        return send(body)
    }

    suspend fun stopAi(): String? = send(JSONObject().put("action", "stop-ai").put("requestId", _ui.value.aiRequestId ?: ""))

    suspend fun setAiMuted(muted: Boolean): String? = send(JSONObject().put("action", if (muted) "mute-ai" else "unmute-ai"))

    private suspend fun send(body: JSONObject): String? {
        val token = RadioController.liveToken()
        if (token.isEmpty()) return "กรุณาเข้าสู่ระบบวิทยุก่อนใช้แชท"
        return when (val result = RadioController.api().postChat(token, body)) {
            is ApiResult.Ok -> { refresh(); null }
            is ApiResult.Err -> chatError(result.error)
        }
    }

    private fun chatError(error: String): String = when (error) {
        "too_long" -> "ข้อความยาวเกิน 1,000 ตัวอักษร"
        "rate_limited" -> "ส่งถี่เกินไป กรุณารอสักครู่"
        "unauthorized" -> "กรุณาเข้าสู่ระบบวิทยุก่อนใช้แชท"
        else -> "ส่งไม่สำเร็จ กรุณาลองใหม่"
    }

    private fun photoError(error: String): String =
        if (error == "invalid_photo") "รูปใหญ่เกินไป กรุณาถ่ายใหม่" else chatError(error)
}
