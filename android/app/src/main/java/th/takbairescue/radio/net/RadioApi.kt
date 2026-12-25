package th.takbairescue.radio.net

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import th.takbairescue.radio.core.RadioRole
import java.util.concurrent.TimeUnit

data class TokenResult(
    val token: String,
    val url: String,
    val room: String,
    val identity: String,
    val role: RadioRole,
    val admin: Boolean,
    val session: String?,
    /** Optional remote power command from the server (radio-power admin action). */
    val control: PowerCommand?,
)

data class PowerCommand(val id: String, val on: Boolean, val at: Long)

sealed class ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>()
    data class Err(val error: String, val status: Int = 0) : ApiResult<Nothing>()
}

data class SetupInfo(val configured: Boolean, val room: String?, val backupUrl: String?, val zelloUrl: String?,
    val minutesQuota: Boolean = false, val preferBackup: Boolean = false, val quotaUntil: Long = 0L)

/** The existing Cloudflare Worker APIs (same JSON the web client sends; session goes in the body, no cookies). */
class RadioApi(baseUrl: String, private val client: OkHttpClient = defaultClient) {
    val base = baseUrl.trimEnd('/')
    private val json = "application/json".toMediaType()

    suspend fun login(callsign: String, accessCode: String, priorityCode: String, asAdmin: Boolean): ApiResult<TokenResult> =
        token("/api/radio-token", JSONObject().put("callsign", callsign).put("accessCode", accessCode)
            .put("priorityCode", priorityCode).put("asAdmin", asAdmin))

    suspend fun loginWithSession(session: String): ApiResult<TokenResult> =
        token("/api/radio-token", JSONObject().put("session", session))

    suspend fun authRegister(username: String, password: String): ApiResult<JSONObject> =
        authPost("/api/auth/register", JSONObject().put("username", username).put("password", password))

    suspend fun authLogin(username: String, password: String): ApiResult<JSONObject> =
        authPost("/api/auth/login", JSONObject().put("username", username).put("password", password))

    suspend fun authMe(session: String): ApiResult<JSONObject> = try {
        val o = get("$base/api/auth/me?session=" + java.net.URLEncoder.encode(session, "UTF-8"))
        if (o != null && o.optBoolean("ok")) ApiResult.Ok(o) else ApiResult.Err(o?.optString("error") ?: "login_required")
    } catch (_: Exception) { ApiResult.Err("unavailable") }

    suspend fun authProfile(session: String, fields: JSONObject): ApiResult<JSONObject> {
        fields.put("session", session)
        return authPost("/api/auth/profile", fields)
    }

    suspend fun authLogout(session: String) {
        runCatching { post("/api/auth/logout", JSONObject().put("session", session)) }
    }

    suspend fun adminMembers(pin: String, token: String, body: JSONObject): ApiResult<JSONObject> {
        body.put("pin", pin).put("token", token)
        return authPost("/api/admin/members", body)
    }

    suspend fun postChatVoice(token: String, dataUrl: String, durationSec: Double): ApiResult<JSONObject> =
        authPost("/api/chat/voice", JSONObject().put("token", token).put("dataUrl", dataUrl).put("durationSec", durationSec))

    suspend fun getChatVoice(token: String, voiceId: String): ByteArray? = withContext(Dispatchers.IO) {
        val url = "$base/api/chat/voice/" + java.net.URLEncoder.encode(voiceId, "UTF-8") +
            "?token=" + java.net.URLEncoder.encode(token, "UTF-8")
        val req = Request.Builder().url(url).header("Authorization", "Bearer $token").build()
        runCatching {
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) null else res.body?.bytes()
            }
        }.getOrNull()
    }

    private suspend fun authPost(path: String, body: JSONObject): ApiResult<JSONObject> = try {
        val (status, o) = post(path, body)
        if (o != null && o.optBoolean("ok")) ApiResult.Ok(o)
        else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
    } catch (_: Exception) { ApiResult.Err("unavailable") }

    suspend fun restore(session: String): ApiResult<TokenResult> =
        token("/api/radio-session", JSONObject().put("session", session))

    suspend fun logout(session: String) {
        runCatching { post("/api/radio-session", JSONObject().put("session", session).put("logout", true)) }
    }

    suspend fun backupTicket(liveKitToken: String): String? = runCatching {
        val (_, body) = post("/api/backup-ticket", JSONObject().put("token", liveKitToken))
        (body?.opt("ticket") as? String)?.takeIf { it.isNotEmpty() }
    }.getOrNull()

    suspend fun claimFloor(liveKitToken: String, identity: String) {
        runCatching { post("/api/radio-floor", JSONObject().put("token", liveKitToken).put("identity", identity)) }
    }

    suspend fun reportLinkEvent(event: String, token: String = "") {
        val body = JSONObject().put("event", event)
        if (token.isNotEmpty()) body.put("token", token)
        runCatching { post("/api/health", body) }
    }

    suspend fun warmup(url: String) {
        runCatching { get(url.trimEnd('/') + "/health") }
    }

    /**
     * Conditional GET of /app/manifest.json. Returns (body, etag).
     * body is null on 304 or error; etag is the latest known tag.
     */
    suspend fun appManifest(etag: String? = null): Pair<JSONObject?, String?> = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url("$base/app/manifest.json")
            .header("accept", "application/json")
            .header("Cache-Control", "no-cache")
        if (!etag.isNullOrBlank()) builder.header("If-None-Match", etag)
        runCatching {
            client.newCall(builder.build()).execute().use { res ->
                val next = res.header("etag") ?: etag
                if (res.code == 304) return@use (null to next)
                val body = runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrNull()
                body to next
            }
        }.getOrElse { null to etag }
    }


    suspend fun setup(): SetupInfo? = runCatching {
        val o = get("$base/api/radio-setup") ?: return@runCatching null
        SetupInfo(o.optBoolean("configured"), o.optString("room").ifEmpty { null },
            o.optString("backupUrl").ifEmpty { null }, o.optString("zelloUrl").ifEmpty { null },
            minutesQuota = o.optBoolean("minutesQuota") || o.optBoolean("preferBackup"),
            preferBackup = o.optBoolean("preferBackup") || o.optBoolean("minutesQuota"),
            quotaUntil = o.optLong("quotaUntil"))
    }.getOrNull()

    suspend fun zelloStatus(zelloUrl: String): String? = withContext(Dispatchers.IO) {
        runCatching {
            client.newCall(Request.Builder().url(zelloUrl.trimEnd('/') + "/status").build()).execute()
                .use { it.body?.string() }
        }.getOrNull()
    }

    /** POST {workerUrl}/push/notify so web users still get the "someone is talking" push. */
    suspend fun notifyTalk(backupWsUrl: String, liveKitToken: String, channel: String) {
        val ticket = backupTicket(liveKitToken) ?: return
        val http = backupWsUrl.replaceFirst("wss://", "https://").replaceFirst("ws://", "http://").trimEnd('/')
        runCatching { postAbs("$http/push/notify", JSONObject().put("ticket", ticket).put("channel", channel)) }
    }

    /** Read-only: latest remote power command for this token's identity (server addition, 404 on old servers). */
    suspend fun control(liveKitToken: String): ApiResult<PowerCommand?> = try {
        val (status, o) = post("/api/radio-admin", JSONObject().put("action", "control").put("token", liveKitToken))
        if (o != null && o.optBoolean("ok")) ApiResult.Ok(parseControl(o.optJSONObject("control")))
        else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
    } catch (_: Exception) { ApiResult.Err("unavailable") }

    suspend fun getChat(token: String): JSONObject? = runCatching {
        get("$base/api/radio-chat?token=" + java.net.URLEncoder.encode(token, "UTF-8"))
    }.getOrNull()

    suspend fun postChat(token: String, body: JSONObject): ApiResult<JSONObject> {
        body.put("token", token)
        return try {
            val (status, o) = post("/api/radio-chat", body)
            if (o != null && o.optBoolean("ok")) ApiResult.Ok(o)
            else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
        } catch (_: Exception) { ApiResult.Err("unavailable") }
    }

    suspend fun postChatPhoto(token: String, dataUrl: String, note: String = ""): ApiResult<JSONObject> {
        val body = JSONObject().put("token", token).put("dataUrl", dataUrl)
        if (note.isNotBlank()) body.put("note", note)
        return try {
            val (status, o) = post("/api/radio-chat-photo", body)
            if (o != null && o.optBoolean("ok")) ApiResult.Ok(o)
            else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
        } catch (_: Exception) { ApiResult.Err("unavailable") }
    }

    suspend fun getChatPhoto(token: String, photoId: String): ByteArray? = withContext(Dispatchers.IO) {
        if (token.isEmpty() || photoId.isEmpty()) return@withContext null
        val url = "$base/api/radio-chat-photo?id=" + java.net.URLEncoder.encode(photoId, "UTF-8") +
            "&token=" + java.net.URLEncoder.encode(token, "UTF-8")
        val req = Request.Builder().url(url)
            .header("Authorization", "Bearer $token")
            .header("Accept", "image/jpeg,image/webp,image/*;q=0.8")
            .build()
        runCatching {
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                res.body?.bytes()
            }
        }.getOrNull()
    }

    suspend fun registerFcm(
        liveKitToken: String,
        session: String,
        fcmToken: String,
        allowRemoteWake: Boolean,
        remove: Boolean = false,
        chatMuted: Boolean = false,
    ): ApiResult<JSONObject> {
        val body = JSONObject()
            .put("action", "register-fcm")
            .put("token", liveKitToken)
            .put("session", session)
            .put("fcmToken", fcmToken)
            .put("allowRemoteWake", allowRemoteWake)
            .put("chatMuted", chatMuted)
            .put("remove", remove)
        return try {
            val (status, o) = post("/api/radio-admin", body)
            if (o != null && o.optBoolean("ok")) ApiResult.Ok(o)
            else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
        } catch (_: Exception) { ApiResult.Err("unavailable") }
    }

    suspend fun ai(action: String, liveKitToken: String, fields: Map<String, Any?> = emptyMap()): ApiResult<JSONObject> {
        val body = JSONObject().put("action", action).put("token", liveKitToken).put("pin", "")
        fields.forEach { (k, v) -> body.put(k, v ?: JSONObject.NULL) }
        return try {
            val (status, o) = post("/api/radio-ai", body)
            if (o != null && o.optBoolean("ok")) ApiResult.Ok(o)
            else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
        } catch (_: Exception) { ApiResult.Err("unavailable") }
    }

    suspend fun admin(action: String, liveKitToken: String, fields: Map<String, Any?> = emptyMap()): ApiResult<JSONObject> {
        val body = JSONObject().put("action", action).put("token", liveKitToken).put("pin", "")
        fields.forEach { (k, v) -> body.put(k, v ?: JSONObject.NULL) }
        return try {
            val (status, o) = post("/api/radio-admin", body)
            if (o != null && o.optBoolean("ok")) ApiResult.Ok(o)
            else ApiResult.Err(o?.optString("error")?.ifEmpty { null } ?: "unavailable", status)
        } catch (_: Exception) { ApiResult.Err("unavailable") }
    }

    private suspend fun token(path: String, body: JSONObject): ApiResult<TokenResult> {
        val (status, o) = try { post(path, body) } catch (_: Exception) { return ApiResult.Err("unavailable") }
        if (o == null) return ApiResult.Err("unavailable", status)
        if (o.optBoolean("ok") && o.opt("token") is String && o.opt("url") is String &&
            o.opt("room") is String && o.opt("identity") is String
        ) {
            return ApiResult.Ok(TokenResult(
                token = o.getString("token"), url = o.getString("url"), room = o.getString("room"),
                identity = o.getString("identity"), role = RadioRole.fromWire(o.optString("role")),
                admin = o.optBoolean("admin"), session = o.optString("session").ifEmpty { null },
                control = parseControl(o.optJSONObject("control")),
            ))
        }
        return ApiResult.Err(o.optString("error").ifEmpty { "unavailable" }, status)
    }

    suspend fun postDispatch(token: String, event: String, fields: Map<String, Any?> = emptyMap()): JSONObject? {
        val body = JSONObject().put("token", token).put("event", event)
        fields.forEach { (k, v) -> if (v != null) body.put(k, v) }
        return runCatching { post("/api/radio-dispatch", body).second }.getOrNull()
    }

    suspend fun getDispatch(token: String): JSONObject? = runCatching {
        get("$base/api/radio-dispatch?token=" + java.net.URLEncoder.encode(token, "UTF-8"))
    }.getOrNull()

    suspend fun getProfiles(token: String): JSONObject? = runCatching {
        get("$base/api/radio-profile?all=1&token=" + java.net.URLEncoder.encode(token, "UTF-8"))
    }.getOrNull()

    suspend fun updateProfile(token: String, fields: Map<String, Any?> = emptyMap()): JSONObject? {
        val body = JSONObject().put("token", token).put("event", "update")
        fields.forEach { (k, v) -> if (v != null) body.put(k, v) }
        return runCatching { post("/api/radio-profile", body).second }.getOrNull()
    }

    suspend fun ackAnnouncement(token: String, announcementId: String): JSONObject? =
        postDispatch(token, "ack", mapOf("announcementId" to announcementId))

    private suspend fun post(path: String, body: JSONObject): Pair<Int, JSONObject?> = postAbs(base + path, body)

    private suspend fun postAbs(url: String, body: JSONObject): Pair<Int, JSONObject?> = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).header("accept", "application/json")
            .post(body.toString().toRequestBody(json)).build()
        client.newCall(req).execute().use { res ->
            val text = res.body?.string().orEmpty()
            res.code to runCatching { JSONObject(text) }.getOrNull()
        }
    }

    suspend fun getProfilePhoto(token: String, identity: String, version: Int): ByteArray? = withContext(Dispatchers.IO) {
        if (token.isEmpty() || identity.isEmpty() || version <= 0) return@withContext null
        val url = "$base/api/radio-profile?photo=" + java.net.URLEncoder.encode(identity, "UTF-8") +
            "&token=" + java.net.URLEncoder.encode(token, "UTF-8") + "&v=$version"
        val req = Request.Builder().url(url)
            .header("Authorization", "Bearer $token")
            .header("Accept", "image/jpeg,image/webp,image/*;q=0.8")
            .header("Cache-Control", "no-cache")
            .header("Pragma", "no-cache")
            .build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return@use null
            val bytes = res.body?.bytes() ?: return@use null
            val mime = res.header("content-type").orEmpty().substringBefore(';').trim()
            if (bytes.size < 12) return@use null
            val jpeg = bytes.size >= 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte()
            val webp = bytes.size >= 4 && bytes[0] == 'R'.code.toByte() && bytes[1] == 'I'.code.toByte() &&
                bytes[2] == 'F'.code.toByte() && bytes[3] == 'F'.code.toByte()
            if (mime.startsWith("image/") || jpeg || webp) bytes else null
        }
    }

    private suspend fun get(url: String): JSONObject? = withContext(Dispatchers.IO) {
        client.newCall(Request.Builder().url(url).header("accept", "application/json").build()).execute()
            .use { res -> runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrNull() }
    }

    companion object {
        val defaultClient: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS).build()

        fun parseControl(o: JSONObject?): PowerCommand? {
            if (o == null) return null
            val id = o.optString("id"); val power = o.optString("power")
            if (id.isEmpty() || (power != "on" && power != "off")) return null
            return PowerCommand(id, power == "on", o.optLong("at"))
        }

        /** {"t":"power","on":false,"id":"..."} on data topic "control", only trusted when sent by the server. */
        fun parseControlPacket(payload: ByteArray): PowerCommand? = try {
            val o = JSONObject(String(payload, Charsets.UTF_8))
            val id = o.optString("id")
            if (o.optString("t") != "power" || id.isEmpty() || !o.has("on")) null
            else PowerCommand(id, o.optBoolean("on"), o.optLong("at"))
        } catch (_: Exception) { null }
    }
}
