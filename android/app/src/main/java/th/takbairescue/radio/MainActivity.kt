package th.takbairescue.radio

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.ContextCompat
import th.takbairescue.radio.ptt.PttKeys
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService
import th.takbairescue.radio.ui.RadioApp

class MainActivity : ComponentActivity() {
    val confirmOff = mutableStateOf(false)
    private var permissionCallback: (() -> Unit)? = null
    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        permissionCallback?.invoke(); permissionCallback = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        RadioController.init(this)
        handleIntent(intent)
        setContent { RadioApp(this) }
        if (!RadioController.prefs.readinessSeen) requestCorePermissions {}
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
        }
    }

    override fun onResume() {
        super.onResume()
        RadioController.uiVisible = true
        // Re-promote the service with the microphone type now that we are in the foreground
        // (after a boot / sticky restart it was listen-only).
        if (RadioService.running && !RadioService.micActive) RadioService.start(this)
    }

    override fun onPause() {
        RadioController.uiVisible = false
        super.onPause()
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
        const val ACTION_CONFIRM_OFF = "th.takbairescue.radio.CONFIRM_OFF"
        const val ACTION_POWER_ON = "th.takbairescue.radio.POWER_ON"
    }
}
