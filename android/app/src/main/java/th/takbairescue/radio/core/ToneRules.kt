package th.takbairescue.radio.core

/** Same limits as the web (src/lib/ptt-tones.ts). Pure, unit-tested. */
object ToneRules {
    const val MAX_BYTES = 2_000_000L
    const val MAX_DURATION_MS = 3_000L
    /** The start tone never holds TX back longer than this. */
    const val START_MAX_WAIT_MS = 1_000L

    private val EXTENSIONS = setOf("mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "webm", "3gp", "amr", "flac")

    /** Thai error message, or null if the picked file is usable. */
    fun fileProblem(name: String, mime: String?, size: Long, durationMs: Long?): String? {
        val ext = name.substringAfterLast('.', "").lowercase()
        val audio = (mime?.lowercase()?.startsWith("audio/") == true) || ext in EXTENSIONS
        if (!audio) return "ใช้ไฟล์เสียงเท่านั้น (mp3, wav, m4a, ogg)"
        if (size <= 0) return "ไฟล์ว่างเปล่า"
        if (size > MAX_BYTES) return "ไฟล์ต้องไม่เกิน 2 MB"
        if (durationMs == null || durationMs <= 0) return "เปิดไฟล์เสียงนี้ไม่ได้ ลองไฟล์อื่น"
        if (durationMs > MAX_DURATION_MS + 50) return "เสียงต้องยาวไม่เกิน 3 วินาที"
        return null
    }

    /** How long TX waits for the start tone: its length, capped at 1 s. */
    fun startWaitMs(durationMs: Long?): Long =
        if (durationMs == null || durationMs <= 0) 0 else durationMs.coerceAtMost(START_MAX_WAIT_MS)
}
