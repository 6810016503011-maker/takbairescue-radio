package th.takbairescue.radio.core

import org.json.JSONObject

/** Port of src/lib/radio-labels.ts */
enum class RadioChannel { MAIN, ZELLO, BACKUP }

data class ChannelCopy(val title: String, val detail: String)

fun channelCopy(channel: RadioChannel): ChannelCopy = when (channel) {
    RadioChannel.BACKUP -> ChannelCopy("ห้องสื่อสารภายใน", "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ(สำรอง)")
    RadioChannel.ZELLO -> ChannelCopy("Zello", "สะพาน Zello · ช่องหลัก")
    RadioChannel.MAIN -> ChannelCopy("ห้องสื่อสารภายใน", "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ")
}

data class ZelloBridgeStatus(
    val connected: Boolean = false,
    val busy: Boolean = false,
    val speaker: String? = null,
    val channel: String? = null,
    val livekit: String? = null,
    val zello: String? = null,
    val floor: String? = null,
    val livekitSpeaker: String? = null,
) {
    companion object {
        fun parse(body: String?): ZelloBridgeStatus = try {
            val o = JSONObject(body ?: "")
            fun t(k: String): String? = (o.opt(k) as? String)?.takeIf { it.isNotBlank() }
            ZelloBridgeStatus(
                connected = o.opt("connected") == true, busy = o.opt("busy") == true,
                speaker = t("speaker"), channel = t("channel"), livekit = t("livekit"), zello = t("zello"),
                floor = t("floor"), livekitSpeaker = t("livekitSpeaker"),
            )
        } catch (_: Exception) { ZelloBridgeStatus() }
    }
}

fun zelloStatusText(status: ZelloBridgeStatus, enabled: Boolean): String {
    if (!enabled) return "ยังไม่ได้ตั้งค่า"
    if (status.livekit == "disconnected") return "สะพานยังไม่ต่อห้อง LiveKit"
    if (status.zello == "disconnected" || status.zello == "offline") return "สะพานยังไม่ต่อ Zello"
    if (!status.connected) return "กำลังเชื่อมต่อสะพาน Zello"
    if (status.floor == "livekit" && status.livekitSpeaker != null) return "กำลังส่งเข้า Zello · ${status.livekitSpeaker}"
    if (status.busy) return if (status.speaker != null) "ช่องไม่ว่าง · ${status.speaker} กำลังพูด" else "ช่องไม่ว่าง"
    return if (status.channel != null) "พร้อมเชื่อม Zello · ${status.channel}" else "พร้อมเชื่อม Zello"
}

/** radioLoginErrorMessage from radio-access.ts */
fun loginErrorMessage(error: String): String = when (error) {
    "invalid_callsign" -> "ชื่อเรียกใช้ตัวอักษร ตัวเลข ช่องว่าง . _ - ได้ และยาวไม่เกิน 32 ตัว"
    "invalid_code" -> "รหัสเข้าเครื่องไม่ถูกต้อง"
    "invalid_priority" -> "รหัสสิทธิ์พิเศษไม่ถูกต้อง"
    "banned" -> "ชื่อเรียกนี้ถูกระงับ ไม่สามารถเข้าห้องวิทยุได้"
    "wrong_pin" -> "รหัสผู้ดูแลไม่ถูกต้อง"
    "not_configured" -> "ระบบวิทยุยังไม่ได้ตั้งค่า ผู้ดูแลเปิดหน้าตั้งค่า /setup"
    "invalid_request" -> "ข้อมูลเข้าสู่ระบบไม่ถูกต้อง"
    "rate_limited" -> "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่"
    "login_required" -> "กรุณาเข้าสู่ระบบหรือสมัครสมาชิกใหม่"
    "pending_approval" -> "บัญชียังรอผู้ดูแลอนุมัติ"
    "account_rejected" -> "บัญชีนี้ถูกปฏิเสธ กรุณาติดต่อผู้ดูแล"
    "account_suspended" -> "บัญชีนี้ถูกระงับการใช้งาน"
    "profile_incomplete" -> "กรุณากรอกโปรไฟล์ของฉันให้ครบก่อน"
    "invalid_credentials" -> "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"
    else -> "เชื่อมต่อเซิร์ฟเวอร์วิทยุไม่สำเร็จ"
}

/** Same pattern as normalizeCallsign in radio-access.ts. */
private val CALLSIGN = Regex("^[\\p{L}\\p{N}][\\p{L}\\p{N}\\p{M} ._-]{0,31}$")
fun normalizeCallsign(input: String): String? {
    val trimmed = input.trim().replace(Regex("\\s+"), " ")
    return if (CALLSIGN.matches(trimmed)) trimmed else null
}


const val MINUTES_QUOTA_MESSAGE = "โควตาเสียงหลักของเดือนนี้เต็มแล้ว ระบบจะใช้ได้อีกครั้งวันที่ 1 ของเดือนหน้า"
const val CONNECT_FAILED_MESSAGE = "เชื่อมต่อระบบวิทยุไม่สำเร็จ"
const val LINK_LOST_MESSAGE = "การเชื่อมต่อวิทยุขาด"
const val RECONNECTING_MESSAGE = "กำลังเชื่อมต่อวิทยุใหม่..."

private val QUOTA = Regex("429|too many requests|minutes limit exceeded|connection minutes", RegexOption.IGNORE_CASE)

fun isMinutesQuotaError(error: String?): Boolean = error?.let { QUOTA.containsMatchIn(it) } == true

fun connectErrorMessage(error: String?): String =
    if (isMinutesQuotaError(error)) MINUTES_QUOTA_MESSAGE else CONNECT_FAILED_MESSAGE

fun disconnectErrorMessage(error: String?): String =
    if (isMinutesQuotaError(error)) MINUTES_QUOTA_MESSAGE else LINK_LOST_MESSAGE


const val RADIO_UNUSABLE_MESSAGE = "ยังเชื่อมต่อวิทยุไม่ได้ กำลังลองใหม่..."

fun isQuotaStatusMessage(message: String?): Boolean = message?.contains("โควตา") == true

fun isFatalAuthError(error: String?): Boolean =
    error == "banned" || error == "unauthorized" || error == "invalid_request" ||
        error == "login_required" || error == "pending_approval" ||
        error == "account_rejected" || error == "account_suspended"

/** Normal users should not see quota / transport diagnostics while any path works. */
fun userFacingStatusMessage(isAdmin: Boolean, linkUp: Boolean, statusMessage: String?): String? {
    if (linkUp) return if (isAdmin) statusMessage else null
    if (isAdmin) return statusMessage ?: RADIO_UNUSABLE_MESSAGE
    if (statusMessage != null && !isQuotaStatusMessage(statusMessage)) return statusMessage
    return RADIO_UNUSABLE_MESSAGE
}
