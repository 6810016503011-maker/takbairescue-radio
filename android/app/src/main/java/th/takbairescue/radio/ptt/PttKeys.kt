package th.takbairescue.radio.ptt

import android.view.InputDevice
import android.view.KeyEvent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import th.takbairescue.radio.core.PttArbiter
import th.takbairescue.radio.radio.RadioController

/** Something a PTT source sent — shown live in "PTT ขั้นสูง" (test / sniff mode). */
data class PttEventInfo(val source: String, val detail: String, val at: Long = System.currentTimeMillis())

/**
 * Central router for key events (from the Activity while on screen, or from the optional
 * AccessibilityService while in background / screen off).
 */
object PttKeys {
    private val _last = MutableStateFlow<PttEventInfo?>(null)
    val last: StateFlow<PttEventInfo?> = _last

    /** Non-null while "กำหนดปุ่ม PTT" waits for a key. */
    @Volatile var learner: ((LearnedKey) -> Unit)? = null

    private val MEDIA = setOf(
        KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
        KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE,
    )
    private val VOLUME = setOf(KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN)

    fun report(source: String, detail: String) { _last.value = PttEventInfo(source, detail) }

    /** @return true if the event was a PTT key and must be consumed. */
    fun handle(event: KeyEvent, fromAccessibility: Boolean = false): Boolean {
        val code = event.keyCode
        if (code in LearnedKey.FORBIDDEN) return false
        val device: InputDevice? = event.device
        val descriptor = device?.descriptor
        learner?.let { learn ->
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                report("key", "${KeyEvent.keyCodeToString(code)} scan=${event.scanCode} · ${device?.name ?: "-"}")
                learn(LearnedKey(code, event.scanCode, device?.name ?: "", descriptor ?: ""))
            }
            return true
        }
        val prefs = RadioController.prefs
        val learned = prefs.learnedKeys.firstOrNull { it.matches(code, event.scanCode, descriptor) }
        if (learned != null) {
            val src = "key:${learned.keyCode}:${learned.scanCode}"
            route(event, src, if (learned.toggle) PttArbiter.Mode.TOGGLE else PttArbiter.Mode.HOLD, descriptor ?: "hid")
            return true
        }
        if (code in VOLUME && prefs.volumeKeyPtt) {
            route(event, "volume", PttArbiter.Mode.HOLD, null)
            return true
        }
        if (code in MEDIA && prefs.mediaButtonPtt && !fromAccessibility) {
            return handleMedia(event)
        }
        return false
    }

    /** Headset / BT media buttons. Usually only "taps" arrive, so default is tap-to-toggle. */
    fun handleMedia(event: KeyEvent): Boolean {
        val prefs = RadioController.prefs
        if (!prefs.mediaButtonPtt || event.keyCode !in MEDIA) return false
        val hold = prefs.headsetHookHold && event.keyCode == KeyEvent.KEYCODE_HEADSETHOOK
        if (hold) {
            route(event, "media-hook", PttArbiter.Mode.HOLD, "media")
        } else if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            report("media", KeyEvent.keyCodeToString(event.keyCode))
            RadioController.pttDown("media", PttArbiter.Mode.TOGGLE, "media")
        }
        return true
    }

    private fun route(event: KeyEvent, source: String, mode: PttArbiter.Mode, deviceId: String?) {
        when (event.action) {
            KeyEvent.ACTION_DOWN -> if (event.repeatCount == 0) {
                report(source, "กด ${KeyEvent.keyCodeToString(event.keyCode)}")
                RadioController.pttDown(source, mode, deviceId)
            }
            KeyEvent.ACTION_UP -> if (mode == PttArbiter.Mode.HOLD) {
                report(source, "ปล่อย ${KeyEvent.keyCodeToString(event.keyCode)}")
                RadioController.pttUp(source)
            }
        }
    }
}
