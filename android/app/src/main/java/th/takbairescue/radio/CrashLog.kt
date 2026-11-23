package th.takbairescue.radio

import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService
import th.takbairescue.radio.radio.RadioUiState
import java.io.File
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Persistent uncaught-exception + process-exit logger. Never writes tokens or sessions. */
object CrashLog {
    private const val TAG = "CrashLog"
    private const val CRASH_FILE = "crash-log.txt"
    private const val EXIT_FILE = "exit-reasons.json"
    private const val MAX_BYTES = 24_000

    private var installed = false
    private lateinit var app: Application

    fun install(application: Application) {
        if (installed) return
        installed = true
        app = application
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            record(error, fatal = true, where = "uncaught:${thread.name}")
            previous?.uncaughtException(thread, error)
        }
    }

    fun note(where: String, message: String) {
        runCatching {
            val dir = logsDir() ?: return
            val file = File(dir, CRASH_FILE)
            val block = "----- ${bangkokNow()} fatal=false where=$where -----\n$message\n"
            FileOutputStream(file, true).use { out ->
                out.write(block.toByteArray(Charsets.UTF_8))
                out.fd.sync()
            }
            trim(file)
            Log.w(TAG, "$where $message")
        }.onFailure { Log.w(TAG, "note failed", it) }
    }

    fun record(error: Throwable, fatal: Boolean, where: String) {
        runCatching {
            val dir = logsDir() ?: return
            val file = File(dir, CRASH_FILE)
            val stamp = bangkokNow()
            val sw = StringWriter()
            error.printStackTrace(PrintWriter(sw))
            val block = buildString {
                appendLine("----- $stamp fatal=$fatal where=$where -----")
                appendLine(error.javaClass.name + ": " + (error.message ?: ""))
                appendLine(sw.toString())
            }
            FileOutputStream(file, true).use { out ->
                out.write(block.toByteArray(Charsets.UTF_8))
                out.fd.sync()
            }
            trim(file)
        }.onFailure { Log.w(TAG, "record failed", it) }
    }

    fun captureExitReasons(context: Context) {
        if (Build.VERSION.SDK_INT < 30) return
        runCatching {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val exits = am.getHistoricalProcessExitReasons(null, 0, 8)
            val arr = JSONArray()
            for (info in exits) arr.put(exitJson(info))
            val file = File(logsDir() ?: return, EXIT_FILE)
            FileOutputStream(file, false).use { out ->
                out.write(JSONObject().put("at", bangkokNow()).put("exits", arr).toString(2).toByteArray(Charsets.UTF_8))
                out.fd.sync()
            }
        }.onFailure { Log.w(TAG, "exit reasons failed", it) }
    }

    fun buildReport(context: Context, ui: RadioUiState? = RadioController.ui.value): JSONObject {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val report = JSONObject()
            .put("at", bangkokNow())
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("versionCode", BuildConfig.VERSION_CODE)
            .put("brand", Build.BRAND)
            .put("manufacturer", Build.MANUFACTURER)
            .put("model", Build.MODEL)
            .put("device", Build.DEVICE)
            .put("sdk", Build.VERSION.SDK_INT)
            .put("release", Build.VERSION.RELEASE)
            .put("ignoringBattery", runCatching { pm.isIgnoringBatteryOptimizations(context.packageName) }.getOrDefault(false))
            .put("backgroundRestricted", if (Build.VERSION.SDK_INT >= 28) am?.isBackgroundRestricted == true else false)
            .put("notifications", notificationAllowed(context))
            .put("serviceRunning", RadioService.running)
            .put("micTypeActive", RadioService.micActive)
            .put("wantOn", runCatching { RadioController.prefs.wantOn }.getOrDefault(false))
            .put("preferBackup", runCatching { RadioController.prefs.preferBackup }.getOrDefault(false))
            .put("linkUp", ui?.linkUp == true)
            .put("useBackup", ui?.useBackup == true)
            .put("connection", ui?.connection?.name)
            .put("transportLabel", ui?.transportLabel)
            .put("powered", ui?.powered == true)
            .put("crashLog", readText(CRASH_FILE))
        val exits = readText(EXIT_FILE)
        if (exits != null) report.put("exits", runCatching { JSONObject(exits) }.getOrDefault(exits))
        return report
    }

    private fun notificationAllowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 33) return true
        return androidx.core.content.ContextCompat.checkSelfPermission(
            context, android.Manifest.permission.POST_NOTIFICATIONS,
        ) == android.content.pm.PackageManager.PERMISSION_GRANTED
    }

    private fun exitJson(info: ApplicationExitInfo): JSONObject {
        val o = JSONObject()
            .put("timestamp", info.timestamp)
            .put("at", bangkok(info.timestamp))
            .put("reason", reasonName(info.reason))
            .put("reasonCode", info.reason)
            .put("status", info.status)
            .put("importance", info.importance)
            .put("description", info.description)
            .put("pssKb", info.pss)
            .put("rssKb", info.rss)
        if (Build.VERSION.SDK_INT >= 31) {
            runCatching {
                info.traceInputStream?.use { stream ->
                    o.put("trace", stream.readBytes().toString(Charsets.UTF_8).take(4_000))
                }
            }
        }
        return o
    }

    private fun reasonName(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_EXIT_SELF -> "EXIT_SELF"
        ApplicationExitInfo.REASON_SIGNALED -> "SIGNALED"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
        ApplicationExitInfo.REASON_CRASH -> "CRASH"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE"
        ApplicationExitInfo.REASON_ANR -> "ANR"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INITIALIZATION_FAILURE"
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_CHANGE"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED"
        ApplicationExitInfo.REASON_USER_STOPPED -> "USER_STOPPED"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "DEPENDENCY_DIED"
        ApplicationExitInfo.REASON_OTHER -> "OTHER"
        else -> if (Build.VERSION.SDK_INT >= 33 && reason == ApplicationExitInfo.REASON_FREEZER) "FREEZER" else "UNKNOWN_$reason"
    }

    private fun logsDir(): File? = runCatching {
        File(app.filesDir, "logs").also { it.mkdirs() }
    }.getOrNull()

    private fun readText(name: String): String? = runCatching {
        val file = File(logsDir() ?: return null, name)
        if (!file.isFile) return null
        file.readText().take(MAX_BYTES)
    }.getOrNull()

    private fun trim(file: File) {
        if (!file.isFile || file.length() <= MAX_BYTES * 2L) return
        val text = file.readText()
        file.writeText(text.takeLast(MAX_BYTES))
    }

    private fun bangkokNow() = bangkok(System.currentTimeMillis())

    private fun bangkok(ms: Long): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("Asia/Bangkok")
        return fmt.format(Date(ms)) + " Asia/Bangkok"
    }
}
