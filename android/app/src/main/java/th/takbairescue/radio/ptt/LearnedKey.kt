package th.takbairescue.radio.ptt

import android.view.KeyEvent
import org.json.JSONObject

/** A hardware key learned in "กำหนดปุ่ม PTT" mode. Matching prefers keyCode+device, falls back to scanCode. */
data class LearnedKey(
    val keyCode: Int,
    val scanCode: Int,
    val deviceName: String,
    val descriptor: String,
    val toggle: Boolean = false,
) {
    val label: String
        get() = "${KeyEvent.keyCodeToString(keyCode).removePrefix("KEYCODE_")} (${deviceName.ifBlank { "อุปกรณ์ไม่ทราบชื่อ" }})"

    fun matches(keyCode: Int, scanCode: Int, descriptor: String?): Boolean {
        val sameDevice = this.descriptor.isEmpty() || descriptor == null || descriptor == this.descriptor
        if (!sameDevice) return false
        if (keyCode != KeyEvent.KEYCODE_UNKNOWN && keyCode == this.keyCode) return true
        return keyCode == KeyEvent.KEYCODE_UNKNOWN && scanCode != 0 && scanCode == this.scanCode
    }

    fun toJson(): JSONObject = JSONObject().put("k", keyCode).put("s", scanCode).put("n", deviceName)
        .put("d", descriptor).put("t", toggle)

    companion object {
        fun fromJson(o: JSONObject): LearnedKey? = runCatching {
            LearnedKey(o.getInt("k"), o.optInt("s"), o.optString("n"), o.optString("d"), o.optBoolean("t"))
        }.getOrNull()

        /** Keys that must never be captured as PTT. */
        val FORBIDDEN = setOf(
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_HOME, KeyEvent.KEYCODE_POWER,
            KeyEvent.KEYCODE_APP_SWITCH, KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_ENDCALL,
        )
    }
}
