package th.takbairescue.radio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService

/**
 * After reboot / app update: Android 15+ forbids starting mic/media foreground services from
 * BOOT_COMPLETED, and no Android version gives the mic to a boot-started service. So on 15+
 * we only post "แตะเพื่อเปิดวิทยุ"; on older versions we resume listen-only and ask for one tap for the mic.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        RadioController.init(context)
        if (!RadioController.prefs.wantOn || RadioController.prefs.session.isEmpty()) return
        if (Build.VERSION.SDK_INT >= 35) {
            RadioService.showTapToOpen(context)
            return
        }
        runCatching { RadioService.startBackground(context) }.onFailure { RadioService.showTapToOpen(context) }
    }
}
