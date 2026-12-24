package th.takbairescue.radio.radio

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.media.AudioAttributes
import android.os.Build
import android.provider.Settings
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.R
import th.takbairescue.radio.core.ChatFcm
import th.takbairescue.radio.core.ConnectionState
import th.takbairescue.radio.core.PttArbiter
import th.takbairescue.radio.core.channelCopy
import th.takbairescue.radio.CrashLog
import th.takbairescue.radio.overlay.FloatingPttController
import th.takbairescue.radio.ptt.HardwareInputs

/**
 * Foreground service that owns the radio connection (RX keeps running on Home / app switch /
 * lock / screen off). Types: microphone + mediaPlayback (mic only if the permission is granted
 * and we were started from the foreground — Android 14+ rule).
 */
class RadioService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var netCallback: ConnectivityManager.NetworkCallback? = null
    private var notifyJob: Job? = null
    private var inputs: HardwareInputs? = null
    private var micType = false
    private var mediaHold: SilentMediaHold? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        RadioController.init(this)
        createChannels(this)
        instance = this
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PTT_TOGGLE -> { RadioController.pttDown("notification", PttArbiter.Mode.TOGGLE); return START_STICKY }
            ACTION_STOP -> { stopRadioService(); return START_NOT_STICKY }
            ACTION_RELOAD_INPUTS -> { inputs?.stop(); inputs = HardwareInputs(this).also { it.start() }; return START_STICKY }
            ACTION_SHOW_OVERLAY -> { FloatingPttController.showFromNotification(this); return START_STICKY }
        }
        val background = intent == null || intent.getBooleanExtra(EXTRA_BACKGROUND, false)
        goForeground(background)
        acquireLocks()
        if (mediaHold == null) mediaHold = SilentMediaHold(this).also { it.start() }
        WatchdogReceiver.schedule(this)
        watchNetwork()
        if (inputs == null) inputs = HardwareInputs(this).also { it.start() }
        if (notifyJob == null) notifyJob = RadioController.scope.launch {
            RadioController.ui.map { notificationKey(it) }.distinctUntilChanged().collect {
                updateNotification()
                FloatingPttController.sync(this@RadioService)
            }
        }
        FloatingPttController.sync(this)
        // Sticky restart after the process was killed: resume listening on our own.
        if (background && RadioController.prefs.wantOn && !RadioController.ui.value.linkUp && !RadioController.ui.value.powered) {
            RadioController.powerOn(fromUser = false)
        }
        return START_STICKY
    }

    private fun goForeground(background: Boolean) {
        val n = buildNotification()
        // Microphone type is only legal while the UI is visible (Android 11+ while-in-use).
        // Never request it from a sticky restart, watchdog, or a delayed retry, or the
        // system/vivo may crash the process with ForegroundServiceStartNotAllowedException.
        val wantMic = RadioController.micGranted() && RadioController.uiVisible && !background && Build.VERSION.SDK_INT >= 30
        var types = 0
        if (Build.VERSION.SDK_INT >= 29) types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        if (wantMic) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, n, types)
            micType = wantMic
            micActive = wantMic || Build.VERSION.SDK_INT < 30
        } catch (e: Exception) {
            Log.w(TAG, "mic FGS refused, mediaPlayback only", e)
            CrashLog.record(e, fatal = false, where = "goForeground-mic")
            micType = false
            micActive = Build.VERSION.SDK_INT < 30
            try {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, n,
                    if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0)
            } catch (e2: Exception) {
                Log.w(TAG, "FGS refused", e2)
                CrashLog.record(e2, fatal = false, where = "goForeground-media")
                showTapToOpen(this)
                if (!RadioController.prefs.wantOn) {
                    stopSelf()
                } else {
                    RadioController.scope.launch {
                        delay(2_000)
                        if (RadioController.prefs.wantOn && running) goForeground(true)
                    }
                }
            }
        }
    }

    fun syncForegroundTypes() {
        if (!running) return
        goForeground(background = !RadioController.uiVisible)
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireLocks() {
        if (wakeLock == null) {
            val pm = getSystemService(POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TAKBAIRESCUEPOC:radio").apply {
                setReferenceCounted(false); acquire()
            }
        }
        if (wifiLock == null) {
            val wm = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
            @Suppress("DEPRECATION")
            val mode = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF
            wifiLock = wm.createWifiLock(mode, "TAKBAIRESCUEPOC:radio").apply { setReferenceCounted(false); acquire() }
        }
    }

    private fun watchNetwork() {
        if (netCallback != null) return
        val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            private var last: Network? = null
            override fun onAvailable(network: Network) {
                RadioController.scope.launch {
                    if (last != null && last != network) delay(500)
                    last = network
                    RadioController.onNetworkAvailable()
                }
            }
        }
        val req = NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
        runCatching { cm.registerNetworkCallback(req, cb) }.onSuccess { netCallback = cb }
    }

    private fun notificationKey(s: RadioUiState) = listOf(s.connection, s.transmitting, s.activeSpeaker, s.channel,
        s.remoteOff, s.reconnectAttempt, s.wantOn, s.busyMessage,
        RadioController.prefs.overlayEnabled, RadioController.prefs.overlayHidden)

    private fun updateNotification() {
        if (!running) return
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        runCatching { nm.notify(NOTIFICATION_ID, buildNotification()) }
    }

    private fun buildNotification(): Notification {
        val s = RadioController.ui.value
        val text = when {
            s.remoteOff -> "ผู้ดูแลสั่งปิดวิทยุ · รอคำสั่งเปิด"
            s.transmitting -> "กำลังส่งเสียง…"
            s.activeSpeaker != null -> "กำลังรับเสียงจาก ${s.activeSpeaker}"
            s.linkUp || s.connection == ConnectionState.CONNECTED -> "สแตนด์บาย · พร้อมรับฟัง" + if (!micType && RadioController.micGranted()) " (แตะเพื่อเปิดไมค์)" else ""
            s.connection == ConnectionState.CONNECTING -> "กำลังเชื่อมต่อ…"
            s.reconnectAttempt > 0 -> "กำลังต่อใหม่ (ครั้งที่ ${s.reconnectAttempt})"
            else -> "กำลังเชื่อมต่อ…"
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val toggle = PendingIntent.getService(this, 1, Intent(this, RadioService::class.java).setAction(ACTION_PTT_TOGGLE),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val off = PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java)
            .setAction(MainActivity.ACTION_CONFIRM_OFF).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, CHANNEL_RADIO)
            .setSmallIcon(R.drawable.ic_stat_radio)
            .setContentTitle("TAKBAIRESCUEPOC · ${channelCopy(s.channel).title}" + (s.callsign?.let { " · $it" } ?: ""))
            .setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open)
            .addAction(0, if (s.transmitting) "หยุดส่ง" else "กดพูด (แตะสลับ)", toggle)
            .addAction(0, "ปิดวิทยุ", off)
            .also { builder ->
                if (FloatingPttController.notificationRestoreVisible()) {
                    val show = PendingIntent.getService(
                        this, 4, Intent(this, RadioService::class.java).setAction(ACTION_SHOW_OVERLAY),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                    )
                    builder.addAction(0, "แสดงปุ่มลอย", show)
                }
            }
            .build()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (!RadioController.prefs.wantOn) return
        WatchdogReceiver.schedule(this)
        runCatching {
            startForegroundService(Intent(this, RadioService::class.java).putExtra(EXTRA_BACKGROUND, true))
        }.onFailure {
            CrashLog.record(it, fatal = false, where = "onTaskRemoved")
            runCatching { startService(Intent(this, RadioService::class.java).putExtra(EXTRA_BACKGROUND, true)) }
        }
    }

    private fun stopRadioService() {
        running = false
        micActive = false
        FloatingPttController.sync(this)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        notifyJob?.cancel(); notifyJob = null
        inputs?.stop(); inputs = null
        netCallback?.let { runCatching { (getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(it) } }
        netCallback = null
        runCatching { wakeLock?.release() }; wakeLock = null
        runCatching { wifiLock?.release() }; wifiLock = null
        mediaHold?.stop(); mediaHold = null
        if (RadioController.prefs.wantOn) WatchdogReceiver.schedule(this)
        if (instance === this) instance = null
        FloatingPttController.sync(this)
        super.onDestroy()
    }

    companion object {
        private const val TAG = "RadioService"
        const val CHANNEL_RADIO = "radio"
        const val CHANNEL_ALERT = "radio-alert"
        const val CHANNEL_ANNOUNCE = "radio-announce"
        const val CHANNEL_WAKE = "radio-wake"
        const val CHANNEL_CHAT = "radio-chat"
        const val NOTIFICATION_ID = 7
        const val WAKE_NOTIFICATION_ID = 22
        const val ACTION_PTT_TOGGLE = "th.takbairescue.radio.PTT_TOGGLE"
        const val ACTION_STOP = "th.takbairescue.radio.STOP"
        const val ACTION_RELOAD_INPUTS = "th.takbairescue.radio.RELOAD_INPUTS"
        const val ACTION_SHOW_OVERLAY = "th.takbairescue.radio.SHOW_OVERLAY"
        const val EXTRA_BACKGROUND = "background"
        @Volatile var running = false
            private set
        @Volatile private var instance: RadioService? = null
        fun syncForegroundTypes() { instance?.syncForegroundTypes() }
        fun refreshNotification() { instance?.updateNotification() }
        /** False after a background (boot / sticky) start until the user opens the app once. */
        @Volatile var micActive = false
            private set

        fun startBackground(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, RadioService::class.java).putExtra(EXTRA_BACKGROUND, true))
        }

        fun reloadInputs(context: Context) {
            if (running) runCatching { context.startService(Intent(context, RadioService::class.java).setAction(ACTION_RELOAD_INPUTS)) }
        }

        fun start(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, RadioService::class.java))
        }

        fun stop(context: Context) {
            if (!running) return
            runCatching { context.startService(Intent(context, RadioService::class.java).setAction(ACTION_STOP)) }
                .onFailure { context.stopService(Intent(context, RadioService::class.java)) }
        }

        fun createChannels(context: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = context.getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(NotificationChannel(CHANNEL_RADIO, "วิทยุทำงานอยู่", NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false); description = "แจ้งเตือนค้างขณะเปิดวิทยุ"
            })
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ALERT, "แจ้งเตือนวิทยุ", NotificationManager.IMPORTANCE_HIGH))
            nm.createNotificationChannel(NotificationChannel(CHANNEL_WAKE, "ปลุกวิทยุฉุกเฉิน", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "ผู้ดูแลสั่งเปิดวิทยุขณะแอปปิดอยู่"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 500, 200, 500, 200, 500)
                setSound(
                    Settings.System.DEFAULT_NOTIFICATION_URI,
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            })
            nm.createNotificationChannel(NotificationChannel(CHANNEL_CHAT, "แชทกลุ่ม", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "ข้อความ พิกัด และรูปหน้างานจากทีมกู้ภัย"
                enableVibration(true)
            })
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ANNOUNCE, "ประกาศด่วน", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "ประกาศจากผู้ดูแล แม้หน้าจอปิดอยู่"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 400)
                setSound(
                    Settings.System.DEFAULT_NOTIFICATION_URI,
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            })
        }

        fun notifyAnnouncement(context: Context, item: PendingAnnouncement) {
            createChannels(context)
            val open = PendingIntent.getActivity(
                context, 11,
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val n = NotificationCompat.Builder(context, CHANNEL_ANNOUNCE)
                .setSmallIcon(R.drawable.ic_stat_radio)
                .setContentTitle(if (item.priority) "ประกาศด่วน" else "ประกาศ")
                .setContentText(item.text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(item.text))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setAutoCancel(true)
                .setContentIntent(open)
                .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
                .build()
            runCatching { (context.getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(21, n) }
        }

        /** Android 12+ may refuse a background foreground-service start; ask for one tap to power on. */
        fun notifyRemoteWake(context: Context, commandId: String = "") {
            createChannels(context)
            val open = PendingIntent.getActivity(
                context, 12,
                Intent(context, MainActivity::class.java)
                    .setAction(MainActivity.ACTION_REMOTE_WAKE)
                    .putExtra(MainActivity.EXTRA_REMOTE_WAKE_ID, commandId)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val n = NotificationCompat.Builder(context, CHANNEL_WAKE)
                .setSmallIcon(R.drawable.ic_stat_radio)
                .setContentTitle("ผู้ดูแลสั่งเปิดวิทยุ")
                .setContentText("แตะเพื่อเปิดวิทยุทันที")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setAutoCancel(true)
                .setContentIntent(open)
                .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
                .build()
            runCatching { (context.getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(WAKE_NOTIFICATION_ID, n) }
        }

        fun notifyChat(context: Context, notice: ChatFcm.Notice) {
            createChannels(context)
            val open = PendingIntent.getActivity(
                context, 13,
                Intent(context, MainActivity::class.java)
                    .setAction(MainActivity.ACTION_OPEN_CHAT)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val n = NotificationCompat.Builder(context, CHANNEL_CHAT)
                .setSmallIcon(R.drawable.ic_stat_radio)
                .setContentTitle("แชท · ${notice.from}")
                .setContentText(notice.preview)
                .setStyle(NotificationCompat.BigTextStyle().bigText(notice.preview))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build()
            runCatching { (context.getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(23, n) }
        }

        /** Boot / refused start: Android 15 blocks mic/media FGS from BOOT_COMPLETED, so ask for one tap. */
        fun showTapToOpen(context: Context) {
            createChannels(context)
            val open = PendingIntent.getActivity(context, 3, Intent(context, MainActivity::class.java)
                .setAction(MainActivity.ACTION_POWER_ON).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val n = NotificationCompat.Builder(context, CHANNEL_ALERT).setSmallIcon(R.drawable.ic_stat_radio)
                .setContentTitle("TAKBAIRESCUEPOC").setContentText("แตะเพื่อเปิดวิทยุ")
                .setAutoCancel(true).setContentIntent(open).build()
            runCatching { (context.getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(8, n) }
        }
    }
}
