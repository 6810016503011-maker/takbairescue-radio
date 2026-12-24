package th.takbairescue.radio

import android.app.Application
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioFirebaseMessagingService
import th.takbairescue.radio.radio.RadioService
import th.takbairescue.radio.radio.WatchdogReceiver

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashLog.install(this)
        RadioController.init(this)
        RadioService.createChannels(this)
        CrashLog.captureExitReasons(this)
        RadioFirebaseMessagingService.refreshToken(this)
        if (RadioController.prefs.wantOn && RadioController.prefs.session.isNotEmpty()) {
            runCatching { RadioService.startBackground(this) }
                .onFailure { CrashLog.record(it, fatal = false, where = "App.onCreate") }
            WatchdogReceiver.schedule(this)
        }
    }
}
