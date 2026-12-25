package th.takbairescue.radio

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import th.takbairescue.radio.ptt.LearnedKey

/** App-private settings (sandboxed storage; session is a server token, never the access code). */
class Prefs(context: Context) {
    private val p: SharedPreferences = context.applicationContext.getSharedPreferences("radio", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = p.getString("server", null)?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_SERVER
        set(v) = p.edit().putString("server", v.trim().trimEnd('/')).apply()

    var session: String
        get() = p.getString("session", "") ?: ""
        set(v) { p.edit().putString("session", v).commit() }

    var memberStatus: String
        get() = p.getString("memberStatus", "") ?: ""
        set(v) { p.edit().putString("memberStatus", v).apply() }

    var memberUsername: String
        get() = p.getString("memberUsername", "") ?: ""
        set(v) { p.edit().putString("memberUsername", v).apply() }

    var memberFullName: String
        get() = p.getString("memberFullName", "") ?: ""
        set(v) { p.edit().putString("memberFullName", v).apply() }

    var memberRadioId: String
        get() = p.getString("memberRadioId", "") ?: ""
        set(v) { p.edit().putString("memberRadioId", v).apply() }

    var memberPhone: String
        get() = p.getString("memberPhone", "") ?: ""
        set(v) { p.edit().putString("memberPhone", v).apply() }

    var memberProfileComplete: Boolean
        get() = p.getBoolean("memberProfileComplete", false)
        set(v) { p.edit().putBoolean("memberProfileComplete", v).apply() }

    var adminPin: String
        get() = p.getString("adminPin", "") ?: ""
        set(v) { p.edit().putString("adminPin", v).apply() }

    var lastCallsign: String
        get() = p.getString("callsign", "") ?: ""
        set(v) = p.edit().putString("callsign", v).apply()

    /** True while the user wants the radio on (survives process death / reboot). */
    var wantOn: Boolean
        get() = p.getBoolean("wantOn", false)
        set(v) { p.edit().putBoolean("wantOn", v).commit() }

    var minutesQuotaUntil: Long
        get() = p.getLong("minutesQuotaUntil", 0L)
        set(v) { p.edit().putLong("minutesQuotaUntil", v).commit() }

    var lastBackupUrl: String
        get() = p.getString("lastBackupUrl", "") ?: ""
        set(v) = p.edit().putString("lastBackupUrl", v).apply()

    var preferBackup: Boolean
        get() = p.getBoolean("preferBackup", false)
        set(v) { p.edit().putBoolean("preferBackup", v).commit() }

    var noiseSuppression: Boolean
        get() = p.getBoolean("noise", true)
        set(v) = p.edit().putBoolean("noise", v).apply()

    /** "เปิดพูดอัตโนมัติ" (VOX), off by default like the web. */
    var vox: Boolean
        get() = p.getBoolean("vox", false)
        set(v) = p.edit().putBoolean("vox", v).apply()

    var voxSensitivity: String
        get() = p.getString("voxSensitivity", "medium") ?: "medium"
        set(v) = p.edit().putString("voxSensitivity", v).apply()

    /** Night (dark navy + gold card) or day theme, the header sun/moon button. */
    var nightMode: Boolean
        get() = p.getBoolean("night", true)
        set(v) = p.edit().putBoolean("night", v).apply()

    var endTone: Boolean
        get() = p.getBoolean("endTone", true)
        set(v) = p.edit().putBoolean("endTone", v).apply()

    var startTone: Boolean
        get() = p.getBoolean("startTone", true)
        set(v) = p.edit().putBoolean("startTone", v).apply()

    /** kind = "START" / "END" (TonePlayer.Kind.name). */
    fun toneEnabled(kind: String): Boolean = if (kind == "START") startTone else endTone
    fun setToneEnabled(kind: String, on: Boolean) { if (kind == "START") startTone = on else endTone = on }

    /** Custom tone file name shown in settings; null = built-in tone. */
    fun toneFileName(kind: String): String? = p.getString("toneFile_$kind", null)
    fun toneCustom(kind: String): Boolean = toneFileName(kind) != null
    fun setToneCustom(kind: String, displayName: String?) {
        p.edit().apply { if (displayName == null) remove("toneFile_$kind") else putString("toneFile_$kind", displayName) }.apply()
    }

    var volume: Int
        get() = p.getInt("volume", 100)
        set(v) = p.edit().putInt("volume", v.coerceIn(0, 100)).apply()

    var maxTalkSeconds: Int
        get() = p.getInt("maxTalk", 90)
        set(v) = p.edit().putInt("maxTalk", v.coerceIn(10, 600)).apply()

    var channel: String
        get() = p.getString("channel", "MAIN") ?: "MAIN"
        set(v) = p.edit().putString("channel", v).apply()

    var lastAppliedControlId: String
        get() = p.getString("controlId", "") ?: ""
        set(v) = p.edit().putString("controlId", v).apply()

    var remoteOff: Boolean
        get() = p.getBoolean("remoteOff", false)
        set(v) = p.edit().putBoolean("remoteOff", v).apply()

    /** Allow admin remote wake even after the user turned the radio off. Default on. */
    var allowRemoteWake: Boolean
        get() = p.getBoolean("allowRemoteWake", true)
        set(v) { p.edit().putBoolean("allowRemoteWake", v).commit() }

    var chatMuted: Boolean
        get() = p.getBoolean("chatMuted", false)
        set(v) { p.edit().putBoolean("chatMuted", v).commit() }

    /** Floating PTT overlay (ระบบปุ่มกดวิทยุลอย). Off until the volunteer turns it on. */
    var overlayEnabled: Boolean
        get() = p.getBoolean("overlayEnabled", false)
        set(v) { p.edit().putBoolean("overlayEnabled", v).commit() }

    /** True after the user explicitly turns Floating PTT off in settings. */
    var overlayUserDisabled: Boolean
        get() = p.getBoolean("overlayUserDisabled", false)
        set(v) { p.edit().putBoolean("overlayUserDisabled", v).commit() }

    var overlayPendingEnable: Boolean
        get() = p.getBoolean("overlayPendingEnable", false)
        set(v) { p.edit().putBoolean("overlayPendingEnable", v).commit() }

    var overlayHidden: Boolean
        get() = p.getBoolean("overlayHidden", false)
        set(v) { p.edit().putBoolean("overlayHidden", v).commit() }

    var overlayMinimized: Boolean
        get() = p.getBoolean("overlayMinimized", false)
        set(v) { p.edit().putBoolean("overlayMinimized", v).apply() }

    var overlaySize: String
        get() = p.getString("overlaySize", "medium") ?: "medium"
        set(v) = p.edit().putString("overlaySize", v).apply()

    var overlayOpacity: Int
        get() = p.getInt("overlayOpacity", 88)
        set(v) = p.edit().putInt("overlayOpacity", v.coerceIn(40, 100)).apply()

    var overlayX: Int
        get() = p.getInt("overlayX", Int.MIN_VALUE)
        set(v) = p.edit().putInt("overlayX", v).apply()

    var overlayY: Int
        get() = p.getInt("overlayY", Int.MIN_VALUE)
        set(v) = p.edit().putInt("overlayY", v).apply()

    var fcmToken: String
        get() = p.getString("fcmToken", "") ?: ""
        set(v) = p.edit().putString("fcmToken", v).apply()

    var readinessSeen: Boolean
        get() = p.getBoolean("readinessSeen", false)
        set(v) = p.edit().putBoolean("readinessSeen", v).apply()

    /** PTT input sources */
    var mediaButtonPtt: Boolean
        get() = p.getBoolean("mediaPtt", true)
        set(v) = p.edit().putBoolean("mediaPtt", v).apply()

    var headsetHookHold: Boolean
        get() = p.getBoolean("hookHold", false)
        set(v) = p.edit().putBoolean("hookHold", v).apply()

    var sideKeyBroadcasts: Boolean
        get() = p.getBoolean("sideKeys", true)
        set(v) = p.edit().putBoolean("sideKeys", v).apply()

    var hfpVendorPtt: Boolean
        get() = p.getBoolean("hfpPtt", true)
        set(v) = p.edit().putBoolean("hfpPtt", v).apply()

    var volumeKeyPtt: Boolean
        get() = p.getBoolean("volPtt", false)
        set(v) = p.edit().putBoolean("volPtt", v).apply()

    var customActions: List<String>
        get() = runCatching {
            val a = JSONArray(p.getString("customActions", "[]")); (0 until a.length()).map { a.getString(it) }
        }.getOrDefault(emptyList())
        set(v) = p.edit().putString("customActions", JSONArray(v.distinct()).toString()).apply()

    var learnedKeys: List<LearnedKey>
        get() = runCatching {
            val a = JSONArray(p.getString("learned", "[]"))
            (0 until a.length()).mapNotNull { LearnedKey.fromJson(a.getJSONObject(it)) }
        }.getOrDefault(emptyList())
        set(v) = p.edit().putString("learned", JSONArray().apply { v.forEach { put(it.toJson()) } }.toString()).apply()

    fun registerListener(l: SharedPreferences.OnSharedPreferenceChangeListener) = p.registerOnSharedPreferenceChangeListener(l)
    fun unregisterListener(l: SharedPreferences.OnSharedPreferenceChangeListener) = p.unregisterOnSharedPreferenceChangeListener(l)

    @Suppress("unused")
    private fun JSONObject.str(k: String) = optString(k)
}
