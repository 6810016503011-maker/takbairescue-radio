package th.takbairescue.radio.overlay

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService

/** Starts / stops the overlay from radio power, settings, and the notification restore action. */
object FloatingPttController {
    @Volatile var appInForeground: Boolean = true
        private set

    fun canDrawOverlays(context: Context): Boolean =
        Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context)

    fun permissionIntent(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun radioLive(): Boolean {
        if (!prefsReady) return false
        val p = RadioController.prefs
        return FloatingPttRules.radioLive(p.wantOn, p.remoteOff)
    }

    private val prefsReady: Boolean
        get() = runCatching { RadioController.prefs; true }.getOrDefault(false)

    fun shouldShow(context: Context): Boolean {
        if (!prefsReady) return false
        val p = RadioController.prefs
        return FloatingPttRules.shouldShow(
            enabled = p.overlayEnabled,
            hidden = p.overlayHidden,
            wantOn = p.wantOn,
            remoteOff = p.remoteOff,
            canDrawOverlays = canDrawOverlays(context),
            appInForeground = appInForeground,
        )
    }

    fun notificationRestoreVisible(): Boolean {
        if (!prefsReady) return false
        val p = RadioController.prefs
        return FloatingPttRules.notificationRestoreVisible(
            enabled = p.overlayEnabled,
            hidden = p.overlayHidden,
            wantOn = p.wantOn,
            remoteOff = p.remoteOff,
        )
    }

    fun sync(context: Context) {
        val app = context.applicationContext
        if (shouldShow(app)) FloatingPttService.start(app) else FloatingPttService.stop(app)
        RadioService.refreshNotification()
    }

    fun setEnabled(context: Context, on: Boolean) {
        if (!prefsReady) return
        val p = RadioController.prefs
        if (on && !canDrawOverlays(context)) {
            p.overlayPendingEnable = true
            p.overlayEnabled = false
            p.overlayUserDisabled = false
            runCatching { context.startActivity(permissionIntent(context)) }
            sync(context)
            return
        }
        p.overlayPendingEnable = false
        p.overlayEnabled = on
        p.overlayUserDisabled = !on
        if (on) p.overlayHidden = false
        sync(context)
    }

    fun enableAfterPermission(context: Context) {
        if (!prefsReady) return
        val p = RadioController.prefs
        if (!canDrawOverlays(context)) return
        p.overlayPendingEnable = false
        if (FloatingPttRules.autoEnableAfterPermission(true, p.overlayUserDisabled, p.overlayEnabled)) {
            p.overlayEnabled = true
            p.overlayHidden = false
        }
        sync(context)
    }

    fun onAppResume(context: Context) {
        appInForeground = true
        if (!prefsReady) return
        val p = RadioController.prefs
        p.overlayHidden = FloatingPttRules.hiddenAfterReturningToApp(p.overlayHidden, appInForeground = true)
        if (canDrawOverlays(context) && (p.overlayPendingEnable || !p.overlayUserDisabled)) {
            enableAfterPermission(context)
            return
        }
        sync(context)
    }

    fun onAppBackground(context: Context) {
        appInForeground = false
        if (!prefsReady) return
        if (canDrawOverlays(context) && !RadioController.prefs.overlayUserDisabled) {
            enableAfterPermission(context)
            return
        }
        sync(context)
    }

    fun hideTemporarily(context: Context) {
        if (!prefsReady) return
        RadioController.prefs.overlayHidden = true
        RadioController.pttUp("overlay")
        sync(context)
    }

    fun showFromNotification(context: Context) {
        if (!prefsReady) return
        RadioController.prefs.overlayHidden = false
        sync(context)
    }

    fun resetPosition(context: Context) {
        if (!prefsReady) return
        RadioController.prefs.overlayX = Int.MIN_VALUE
        RadioController.prefs.overlayY = Int.MIN_VALUE
        FloatingPttService.resetPosition(context)
        sync(context)
    }
}
