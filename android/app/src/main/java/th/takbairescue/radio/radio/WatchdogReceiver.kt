package th.takbairescue.radio.radio

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import th.takbairescue.radio.CrashLog

class WatchdogReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        RadioController.init(context)
        if (!RadioController.prefs.wantOn || RadioController.prefs.session.isEmpty()) return
        schedule(context)
        if (!RadioService.running) {
            runCatching { RadioService.startBackground(context) }
                .onFailure {
                    CrashLog.record(it, fatal = false, where = "watchdog-start")
                    RadioService.showTapToOpen(context)
                }
        } else if (!RadioController.ui.value.linkUp) {
            RadioController.powerOn(fromUser = false)
        }
    }

    companion object {
        private const val INTERVAL_MS = 3 * 60 * 1000L

        fun schedule(context: Context) {
            if (!RadioController.prefs.wantOn) return
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pi = pending(context)
            runCatching {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + INTERVAL_MS, pi)
            }.onFailure {
                runCatching { am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + INTERVAL_MS, pi) }
            }
        }

        fun cancel(context: Context) {
            runCatching { (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(pending(context)) }
        }

        private fun pending(context: Context): PendingIntent {
            val intent = Intent(context, WatchdogReceiver::class.java)
            return PendingIntent.getBroadcast(context, 40, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}
