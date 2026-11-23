package th.takbairescue.radio.ptt

import android.accessibilityservice.AccessibilityService
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.os.Handler
import android.os.Looper
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService

/**
 * Optional. Lets learned HID keys (BT / USB keyboards, game pads, some side keys) work while the
 * app is in the background or the screen is off. It only looks at key events and consumes
 * nothing except the keys the user set as PTT.
 */
class PttAccessibilityService : AccessibilityService() {
    private val handler = Handler(Looper.getMainLooper())
    private val keepAlive = object : Runnable {
        override fun run() {
            if (!enabled) return
            if (RadioController.prefs.wantOn && RadioController.prefs.session.isNotEmpty() && !RadioService.running) {
                runCatching { RadioService.startBackground(this@PttAccessibilityService) }
            }
            handler.postDelayed(this, 120_000)
        }
    }

    override fun onServiceConnected() {
        RadioController.init(this)
        enabled = true
        handler.post(keepAlive)
    }

    override fun onKeyEvent(event: KeyEvent): Boolean {
        if (!RadioController.ui.value.wantOn && PttKeys.learner == null) return false
        return PttKeys.handle(event, fromAccessibility = true)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
    override fun onDestroy() { enabled = false; handler.removeCallbacks(keepAlive); super.onDestroy() }

    companion object { @Volatile var enabled = false }
}
