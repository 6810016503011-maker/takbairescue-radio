package th.takbairescue.radio

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import th.takbairescue.radio.overlay.FloatingPttController
import th.takbairescue.radio.ptt.PttKeys
import th.takbairescue.radio.net.PowerCommand
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioFirebaseMessagingService
import th.takbairescue.radio.radio.RadioService
import th.takbairescue.radio.ui.IntroScreen
import th.takbairescue.radio.ui.RadioApp

class MainActivity : ComponentActivity() {
    val confirmOff = mutableStateOf(false)
    val openFloatingSettings = mutableStateOf(false)
    private var permissionCallback: (() -> Unit)? = null
    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        permissionCallback?.invoke(); permissionCallback = null
    }

    private val showIntro = mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen() // white + badge system splash (Android 12+ API, compat below) -> no blank flash
        super.onCreate(savedInstanceState)
        // Edge-to-edge like the web console (dark navy page, light system bar icons).
        enableEdgeToEdge(SystemBarStyle.dark(android.graphics.Color.TRANSPARENT), SystemBarStyle.dark(android.graphics.Color.TRANSPARENT))
        // Volume keys change media volume (the radio plays as media, not as a call).
        volumeControlStream = android.media.AudioManager.STREAM_MUSIC
        RadioController.init(this)
        RadioFirebaseMessagingService.refreshToken(this)
        showIntro.value = shouldPlayIntro(savedInstanceState)
        if (showIntro.value) introPlayedThisProcess = true
        handleIntent(intent)
        setContent {
            if (showIntro.value) IntroScreen { showIntro.value = false; afterIntro() }
            else RadioApp(this)
        }
        if (!showIntro.value) afterIntro()
    }

    private fun afterIntro() {
        if (!RadioController.prefs.readinessSeen) requestCorePermissions {}
        resumeRadioIfNeeded()
    }

    private fun resumeRadioIfNeeded() {
        if (RadioController.prefs.session.isEmpty() || !RadioController.prefs.wantOn) return
        RadioService.start(this)
        val s = RadioController.ui.value
        if (!s.linkUp && !s.pending) RadioController.powerOn(fromUser = false)
    }

    /**
     * Intro video only on a true cold launch from the launcher icon: not on recreate, not when the
     * process already runs (service alive / reopened from background), not from the notification,
     * PTT, boot or test intents. The radio service never waits for it.
     */
    private fun shouldPlayIntro(savedInstanceState: Bundle?): Boolean {
        if (savedInstanceState != null || introPlayedThisProcess || RadioService.running) return false
        val i = intent ?: return false
        if (i.action != Intent.ACTION_MAIN || i.hasCategory(Intent.CATEGORY_LAUNCHER).not()) return false
        if ((i.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false
        if (i.hasExtra("test_callsign") || i.hasExtra("server")) return false
        return true
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        // Debug builds only: point the app at the test Worker (adb shell am start ... --es server URL).
        if (BuildConfig.TEST_HOOKS) intent?.getStringExtra("server")?.let { RadioController.prefs.serverUrl = it }
        // Debug builds only: emulator test login (typing through the emulator IME is unreliable).
        if (BuildConfig.TEST_HOOKS) {
            val cs = intent?.getStringExtra("test_callsign"); val code = intent?.getStringExtra("test_code")
            if (!cs.isNullOrBlank() && !code.isNullOrBlank()) RadioController.login(cs, code, "", false)
        }
        when (intent?.action) {
            ACTION_CONFIRM_OFF -> confirmOff.value = true
            ACTION_POWER_ON -> if (!RadioController.ui.value.powered) RadioController.powerOn(fromUser = false)
            ACTION_REMOTE_WAKE -> {
                val id = intent.getStringExtra(EXTRA_REMOTE_WAKE_ID).orEmpty().ifEmpty { "wake-${System.currentTimeMillis()}" }
                RadioController.applyRemotePower(PowerCommand(id, true, System.currentTimeMillis()))
            }
            ACTION_OPEN_CHAT -> th.takbairescue.radio.radio.ChatStore.requestOpen()
            ACTION_OPEN_FLOATING_SETTINGS -> openFloatingSettings.value = true
            ACTION_SHOW_FLOATING_PTT -> FloatingPttController.showFromNotification(this)
        }
    }

    override fun onStart() {
        super.onStart()
        RadioController.onAppOpened()
        FloatingPttController.onAppResume(this)
    }

    override fun onResume() {
        super.onResume()
        RadioController.uiVisible = true
        // Re-promote the service with the microphone type now that we are in the foreground
        // (after a boot / sticky restart it was listen-only).
        if (RadioService.running) RadioService.syncForegroundTypes()
        else if (RadioController.prefs.wantOn) RadioService.start(this)
        resumeRadioIfNeeded()
        FloatingPttController.onAppResume(this)
    }

    override fun onPause() {
        RadioController.uiVisible = false
        super.onPause()
    }

    override fun onStop() {
        FloatingPttController.onAppBackground(this)
        super.onStop()
    }

    /** Learned hardware PTT keys (HID / OTG / side keys sent as KeyEvents) while the app is on screen. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (PttKeys.handle(event)) return true
        return super.dispatchKeyEvent(event)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // The on-screen button can lose its "up" when a dialog / shade steals focus.
        if (!hasFocus) RadioController.pttUp("screen")
    }

    fun requestCorePermissions(done: () -> Unit) {
        val wanted = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
            if (Build.VERSION.SDK_INT >= 31) add(Manifest.permission.BLUETOOTH_CONNECT)
        }.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isEmpty()) { done(); return }
        permissionCallback = done
        permissionLauncher.launch(wanted.toTypedArray())
    }

    fun requestPermission(permission: String, done: () -> Unit) {
        permissionCallback = done
        permissionLauncher.launch(arrayOf(permission))
    }

    companion object {
        /** Process-wide: the intro plays at most once per process (cold start). */
        @Volatile var introPlayedThisProcess = false
        const val ACTION_CONFIRM_OFF = "th.takbairescue.radio.CONFIRM_OFF"
        const val ACTION_POWER_ON = "th.takbairescue.radio.POWER_ON"
        const val ACTION_REMOTE_WAKE = "th.takbairescue.radio.REMOTE_WAKE"
        const val ACTION_OPEN_CHAT = "th.takbairescue.radio.OPEN_CHAT"
        const val ACTION_OPEN_FLOATING_SETTINGS = "th.takbairescue.radio.OPEN_FLOATING_SETTINGS"
        const val ACTION_SHOW_FLOATING_PTT = "th.takbairescue.radio.SHOW_FLOATING_PTT"
        const val EXTRA_REMOTE_WAKE_ID = "remote_wake_id"
    }
}
