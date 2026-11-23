package th.takbairescue.radio.radio

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import th.takbairescue.radio.net.RadioApi
import java.net.URLEncoder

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

    fun get(identity: String?): PublicProfile? {
        if (identity.isNullOrEmpty()) return null
        return _profiles.value[identity] ?: _mine.value?.takeIf { it.identity == identity }
    }

    private var lastBase = ""
    private var lastToken = ""

    fun photoUrl(base: String, identity: String, version: Int, token: String): String {
        return "$base/api/radio-profile?photo=${enc(identity)}&token=${enc(token)}&v=$version"
    }

    fun photoUrl(identity: String, version: Int): String? {
        if (lastBase.isEmpty() || lastToken.isEmpty() || version <= 0) return null
        return photoUrl(lastBase, identity, version, lastToken)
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
        _profiles.value = _profiles.value + (identity to profile)
        if (_mine.value?.identity == identity) _mine.value = profile
    }

    suspend fun refresh(api: RadioApi, token: String) {
        if (token.isEmpty()) return
        lastBase = api.base
        lastToken = token
        val body = api.getProfiles(token) ?: return
        val mine = body.optJSONObject("profile")?.let { parse(it) }
        val map = LinkedHashMap<String, PublicProfile>()
        val arr = body.optJSONArray("profiles")
        if (arr != null) for (i in 0 until arr.length()) {
            val row = parse(arr.optJSONObject(i) ?: continue)
            map[row.identity] = row
        }
        if (mine != null) {
            map[mine.identity] = mine
            _mine.value = mine
        }
        _profiles.value = map
    }

    suspend fun save(api: RadioApi, token: String, fields: Map<String, Any?>): Result<PublicProfile> {
        val body = api.updateProfile(token, fields) ?: return Result.failure(IllegalStateException("save"))
        if (!body.optBoolean("ok")) {
            return Result.failure(IllegalStateException(body.optString("error").ifEmpty { "save" }))
        }
        val profile = parse(body.optJSONObject("profile") ?: return Result.failure(IllegalStateException("save")))
        _mine.value = if (_mine.value?.identity == profile.identity || _mine.value == null) profile else _mine.value
        _profiles.value = _profiles.value + (profile.identity to profile)
        return Result.success(profile)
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
