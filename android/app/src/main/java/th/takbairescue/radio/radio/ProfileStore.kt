package th.takbairescue.radio.radio

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import org.json.JSONObject
import th.takbairescue.radio.net.RadioApi
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

data class PublicProfile(
    val identity: String,
    val callsign: String,
    val displayName: String,
    val phone: String = "",
    val unit: String = "",
    val emergencyNote: String = "",
    val photoVersion: Int = 0,
)

object ProfileStore {
    private val _profiles = MutableStateFlow<Map<String, PublicProfile>>(emptyMap())
    val profiles: StateFlow<Map<String, PublicProfile>> = _profiles
    private val _mine = MutableStateFlow<PublicProfile?>(null)
    val mine: StateFlow<PublicProfile?> = _mine

    private var lastBase = ""
    private var lastToken = ""
    private val photoCache = ConcurrentHashMap<String, Bitmap>()

    fun configure(base: String, token: String) {
        if (base.isNotBlank()) lastBase = base.trimEnd('/')
        if (token.isNotBlank()) lastToken = token
    }

    fun get(identity: String?): PublicProfile? {
        if (identity.isNullOrEmpty()) return null
        _profiles.value[identity]?.let { return it }
        _mine.value?.takeIf { it.identity == identity }?.let { return it }
        return _profiles.value.values.firstOrNull {
            it.identity.equals(identity, ignoreCase = true) || it.callsign.equals(identity, ignoreCase = true)
        } ?: _mine.value?.takeIf {
            it.identity.equals(identity, ignoreCase = true) || it.callsign.equals(identity, ignoreCase = true)
        }
    }

    fun photoUrl(base: String, identity: String, version: Int, token: String): String {
        return "$base/api/radio-profile?photo=${enc(identity)}&token=${enc(token)}&v=$version"
    }

    fun photoUrl(identity: String, version: Int): String? {
        if (lastBase.isEmpty() || lastToken.isEmpty() || version <= 0) return null
        return photoUrl(lastBase, identity, version, lastToken)
    }

    fun decodeDataUrl(data: String): Bitmap? {
        val comma = data.indexOf(',')
        if (comma < 0 || !data.startsWith("data:image/")) return null
        return runCatching {
            val bytes = Base64.decode(data.substring(comma + 1), Base64.DEFAULT)
            if (bytes.size < 12) return@runCatching null
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.getOrNull()
    }

    suspend fun loadPhoto(identity: String, version: Int, api: RadioApi? = null): Bitmap? {
        if (identity.isEmpty() || version <= 0) return null
        val key = "$identity@$version"
        photoCache[key]?.let { return it }
        val token = lastToken
        val client = api ?: if (lastBase.isNotEmpty()) RadioApi(lastBase) else return null
        if (token.isEmpty()) return null
        val bytes = runCatching { client.getProfilePhoto(token, identity, version) }.getOrNull() ?: return null
        val bitmap = withContext(Dispatchers.IO) {
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } ?: return null
        photoCache[key] = bitmap
        return bitmap
    }

    fun applyUpdate(o: JSONObject) {
        val identity = o.optString("identity")
        if (identity.isEmpty()) return
        val previous = get(identity)
        val profile = PublicProfile(
            identity = identity,
            callsign = o.optString("callsign").ifBlank { previous?.callsign ?: identity },
            displayName = o.optString("displayName").ifBlank { previous?.displayName ?: "" },
            phone = previous?.phone ?: "",
            unit = o.optString("unit").ifBlank { previous?.unit ?: "" },
            emergencyNote = previous?.emergencyNote ?: "",
            photoVersion = if (o.has("photoVersion")) o.optInt("photoVersion") else previous?.photoVersion ?: 0,
        )
        val merged = mergePhotoVersion(profile)
        _profiles.value = _profiles.value + (identity to merged)
        if (_mine.value?.identity == identity) _mine.value = merged
    }

    suspend fun refresh(api: RadioApi, token: String) {
        if (token.isEmpty()) return
        configure(api.base, token)
        val body = api.getProfiles(token) ?: return
        val mine = body.optJSONObject("profile")?.let { parse(it) }
        val map = LinkedHashMap<String, PublicProfile>()
        val arr = body.optJSONArray("profiles")
        if (arr != null) for (i in 0 until arr.length()) {
            val row = mergePhotoVersion(parse(arr.optJSONObject(i) ?: continue))
            map[row.identity] = row
        }
        if (mine != null) {
            val merged = mergePhotoVersion(mine)
            map[merged.identity] = merged
            _mine.value = merged
        }
        _profiles.value = map
    }

    suspend fun save(api: RadioApi, token: String, fields: Map<String, Any?>): Result<PublicProfile> {
        configure(api.base, token)
        val body = api.updateProfile(token, fields) ?: return Result.failure(IllegalStateException("save"))
        if (!body.optBoolean("ok")) {
            return Result.failure(IllegalStateException(body.optString("error").ifEmpty { "save" }))
        }
        val profile = parse(body.optJSONObject("profile") ?: return Result.failure(IllegalStateException("save")))
        _mine.value = if (_mine.value?.identity == profile.identity || _mine.value == null) profile else _mine.value
        _profiles.value = _profiles.value + (profile.identity to profile)
        return Result.success(profile)
    }

    /** Never let a stale poll or isolate overwrite a newer photoVersion we already hold. */
    private fun mergePhotoVersion(incoming: PublicProfile): PublicProfile {
        val previous = _profiles.value[incoming.identity] ?: _mine.value?.takeIf { it.identity == incoming.identity }
        return if (previous != null && previous.photoVersion > incoming.photoVersion) {
            incoming.copy(photoVersion = previous.photoVersion)
        } else incoming
    }

    private fun parse(o: JSONObject) = PublicProfile(

        identity = o.optString("identity"),
        callsign = o.optString("callsign"),
        displayName = o.optString("displayName"),
        phone = o.optString("phone"),
        unit = o.optString("unit"),
        emergencyNote = o.optString("emergencyNote"),
        photoVersion = o.optInt("photoVersion"),
    )

    private fun enc(value: String) = URLEncoder.encode(value, "UTF-8")
}
