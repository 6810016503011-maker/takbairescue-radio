package th.takbairescue.radio.ptt

import android.accessibilityservice.AccessibilityService
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import th.takbairescue.radio.radio.RadioController

/**
 * Optional. Lets learned HID keys (BT / USB keyboards, game pads, some side keys) work while the
 * app is in the background or the screen is off. It only looks at key events and consumes
 * nothing except the keys the user set as PTT.
 */
class PttAccessibilityService : AccessibilityService() {
    override fun onServiceConnected() {
        RadioController.init(this)
        enabled = true
    }

    override fun onKeyEvent(event: KeyEvent): Boolean {
        if (!RadioController.ui.value.wantOn && PttKeys.learner == null) return false
        return PttKeys.handle(event, fromAccessibility = true)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
    override fun onDestroy() { enabled = false; super.onDestroy() }

    companion object { @Volatile var enabled = false }
}
