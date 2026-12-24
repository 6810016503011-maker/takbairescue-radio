package th.takbairescue.radio.ptt

import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothHeadset
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.input.InputManager
import android.hardware.usb.UsbManager
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.telephony.PhoneStateListener
import android.telephony.TelephonyManager
import android.util.Log
import android.view.KeyEvent
import androidx.core.content.ContextCompat
import th.takbairescue.radio.core.PttArbiter
import th.takbairescue.radio.radio.RadioController

/**
 * All background PTT sources, registered while the radio service runs:
 *  - rugged side-key broadcasts (known names + user-added names)
 *  - MediaSession buttons (headset / BT media keys)
 *  - Bluetooth HFP vendor AT events (e.g. +XEVENT=TALK,1 / 0)
 * and the stuck-mic safety nets: BT ACL / headset disconnect, USB detach, HID removal,
 * headphones unplugged (BECOMING_NOISY) and phone calls → stop TX.
 */
class HardwareInputs(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    private var session: MediaSessionCompat? = null
    private val receivers = mutableListOf<BroadcastReceiver>()
    private var inputListener: InputManager.InputDeviceListener? = null
    private var phoneListener: Any? = null
    private var modeListener: Any? = null

    fun start() {
        val prefs = RadioController.prefs
        if (prefs.sideKeyBroadcasts) registerSideKeys(prefs.customActions)
        if (prefs.mediaButtonPtt) startMediaSession()
        registerHfp()
        registerSafety()
    }

    fun stop() {
        receivers.forEach { runCatching { context.unregisterReceiver(it) } }
        receivers.clear()
        session?.run { isActive = false; release() }; session = null
        inputListener?.let { (context.getSystemService(Context.INPUT_SERVICE) as InputManager).unregisterInputDeviceListener(it) }
        inputListener = null
        stopCallWatch()
    }

    // ------------------------------------------------------------------ side keys

    private fun registerSideKeys(custom: List<String>) {
        val filter = IntentFilter()
        (KNOWN_SIDE_KEY_ACTIONS + custom).distinct().forEach { filter.addAction(it) }
        val r = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val action = intent.action ?: return
                val dir = sideKeyDirection(action, intent)
                PttKeys.report("broadcast", "$action → ${dir ?: "toggle"}")
                if (PttKeys.learner != null) return
                when (dir) {
                    true -> RadioController.pttDown("side", PttArbiter.Mode.HOLD, "side")
                    false -> RadioController.pttUp("side")
                    null -> RadioController.pttDown("side-toggle", PttArbiter.Mode.TOGGLE, "side")
                }
            }
        }
        register(r, filter, exported = true)
    }

    // ------------------------------------------------------------------ media session

    private fun startMediaSession() {
        val s = MediaSessionCompat(context, "TAKBAIRESCUEPOC-PTT")
        s.setCallback(object : MediaSessionCompat.Callback() {
            override fun onMediaButtonEvent(mediaButtonEvent: Intent): Boolean {
                @Suppress("DEPRECATION")
                val ev: KeyEvent = (if (Build.VERSION.SDK_INT >= 33)
                    mediaButtonEvent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
                else mediaButtonEvent.getParcelableExtra(Intent.EXTRA_KEY_EVENT)) ?: return false
                if (PttKeys.learner != null && ev.action == KeyEvent.ACTION_DOWN) {
                    PttKeys.report("media", KeyEvent.keyCodeToString(ev.keyCode)); return true
                }
                return PttKeys.handleMedia(ev) || super.onMediaButtonEvent(mediaButtonEvent)
            }
        })
        s.setPlaybackState(PlaybackStateCompat.Builder()
            .setActions(PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE)
            .setState(PlaybackStateCompat.STATE_PLAYING, 0, 1f).build())
        s.isActive = true
        session = s
    }

    // ------------------------------------------------------------------ HFP vendor events

    private fun registerHfp() {
        if (!RadioController.prefs.hfpVendorPtt) return
        val filter = IntentFilter(BluetoothHeadset.ACTION_VENDOR_SPECIFIC_HEADSET_EVENT)
        HFP_COMPANY_IDS.forEach { filter.addCategory("${BluetoothHeadset.VENDOR_SPECIFIC_HEADSET_EVENT_COMPANY_ID_CATEGORY}.$it") }
        val r = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val cmd = intent.getStringExtra(BluetoothHeadset.EXTRA_VENDOR_SPECIFIC_HEADSET_EVENT_CMD) ?: return
                @Suppress("DEPRECATION")
                val args = intent.extras?.get(BluetoothHeadset.EXTRA_VENDOR_SPECIFIC_HEADSET_EVENT_ARGS) as? Array<*>
                val joined = args?.joinToString(",") ?: ""
                PttKeys.report("hfp", "$cmd=$joined")
                if (PttKeys.learner != null) return
                when (hfpDirection(cmd, joined)) {
                    true -> RadioController.pttDown("hfp", PttArbiter.Mode.HOLD, "bt")
                    false -> RadioController.pttUp("hfp")
                    null -> Unit
                }
            }
        }
        register(r, filter, exported = true)
    }

    // ------------------------------------------------------------------ safety nets

    private fun registerSafety() {
        val lost = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val action = intent.action ?: return
                if (action == BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED &&
                    intent.getIntExtra(BluetoothProfile.EXTRA_STATE, -1) != BluetoothProfile.STATE_DISCONNECTED) return
                Log.i(TAG, "device lost: $action")
                PttKeys.report("safety", action.substringAfterLast('.'))
                RadioController.ptt.deviceLost(null)
            }
        }
        val f = IntentFilter().apply {
            addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED)
            addAction(BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        }
        register(lost, f, exported = true)

        val im = context.getSystemService(Context.INPUT_SERVICE) as InputManager
        val l = object : InputManager.InputDeviceListener {
            override fun onInputDeviceAdded(deviceId: Int) = Unit
            override fun onInputDeviceChanged(deviceId: Int) = Unit
            override fun onInputDeviceRemoved(deviceId: Int) {
                PttKeys.report("safety", "input device removed")
                RadioController.ptt.deviceLost(null)
            }
        }
        im.registerInputDeviceListener(l, main)
        inputListener = l
        startCallWatch()
    }

    private fun startCallWatch() {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (Build.VERSION.SDK_INT >= 31) {
            val ml = AudioManager.OnModeChangedListener { mode ->
                if (mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_CALL_SCREENING) {
                    RadioController.ptt.releaseAll("call")
                }
            }
            runCatching { am.addOnModeChangedListener(ContextCompat.getMainExecutor(context), ml) }.onSuccess { modeListener = ml }
        } else {
            val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            @Suppress("DEPRECATION")
            val pl = object : PhoneStateListener() {
                @Deprecated("old API")
                override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                    if (state != TelephonyManager.CALL_STATE_IDLE) RadioController.ptt.releaseAll("call")
                }
            }
            @Suppress("DEPRECATION")
            runCatching { tm.listen(pl, PhoneStateListener.LISTEN_CALL_STATE) }.onSuccess { phoneListener = pl }
        }
    }

    private fun stopCallWatch() {
        if (Build.VERSION.SDK_INT >= 31) {
            (modeListener as? AudioManager.OnModeChangedListener)?.let {
                runCatching { (context.getSystemService(Context.AUDIO_SERVICE) as AudioManager).removeOnModeChangedListener(it) }
            }
        } else {
            @Suppress("DEPRECATION")
            (phoneListener as? PhoneStateListener)?.let {
                runCatching { (context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager).listen(it, PhoneStateListener.LISTEN_NONE) }
            }
        }
        modeListener = null; phoneListener = null
    }

    private fun register(r: BroadcastReceiver, f: IntentFilter, exported: Boolean) {
        val flag = if (exported) ContextCompat.RECEIVER_EXPORTED else ContextCompat.RECEIVER_NOT_EXPORTED
        runCatching { ContextCompat.registerReceiver(context, r, f, flag) }.onSuccess { receivers.add(r) }
            .onFailure { Log.w(TAG, "register failed", it) }
    }

    companion object {
        private const val TAG = "HardwareInputs"

        /** Public names reported for rugged PTT phones; all must be confirmed on the real device. */
        val KNOWN_SIDE_KEY_ACTIONS = listOf(
            "android.intent.action.PTT.down", "android.intent.action.PTT.up",
            "android.intent.action.PTT_DOWN", "android.intent.action.PTT_UP",
            "com.zello.ptt.down", "com.zello.ptt.up", "com.zello.ptt.toggle",
            "com.kyocera.android.intent.action.PTT_BUTTON", "com.kodiak.intent.action.PTT_BUTTON",
            "com.sonim.intent.action.PTT_KEY_DOWN", "com.sonim.intent.action.PTT_KEY_UP",
            "android.intent.action.PTT_KEY_DOWN", "android.intent.action.PTT_KEY_UP",
            "com.runbo.ptt.key.down", "com.runbo.ptt.key.up",
            "android.intent.action.ACTION_PTT_KEY_DOWN", "android.intent.action.ACTION_PTT_KEY_UP",
            "com.android.action.ptt.down", "com.android.action.ptt.up",
            "android.intent.action.SIDE_KEY_DOWN", "android.intent.action.SIDE_KEY_UP",
            "com.ruggear.intent.action.PTT_DOWN", "com.ruggear.intent.action.PTT_UP",
            "com.agold.intent.action.PTT_DOWN", "com.agold.intent.action.PTT_UP",
            "android.intent.action.XCOVER_KEY", "com.samsung.android.knox.intent.action.HARD_KEY_REPORT",
        )

        val HFP_COMPANY_IDS = listOf(85, 76, 224, 10, 15, 29, 1, 2, 117, 1447)

        /** true = down, false = up, null = toggle (no direction in the broadcast). */
        fun sideKeyDirection(action: String, intent: Intent?): Boolean? {
            @Suppress("DEPRECATION")
            val ke = intent?.extras?.get(Intent.EXTRA_KEY_EVENT) as? KeyEvent
            if (ke != null) return ke.action == KeyEvent.ACTION_DOWN
            intent?.extras?.let { ex ->
                for (k in listOf("state", "key_state", "ptt_state", "keyState", "action")) {
                    when (val v = ex.get(k)) {
                        is Boolean -> return v
                        is Int -> if (v == 0 || v == 1) return v == 1
                        is String -> if (v.equals("down", true) || v == "1") return true
                            else if (v.equals("up", true) || v == "0") return false
                    }
                }
                if (ex.containsKey("report")) return ex.getInt("report", 0) == 1 // Samsung Knox hard key: 1 down, 2 up
            }
            return actionDirection(action)
        }

        fun actionDirection(action: String): Boolean? {
            val a = action.lowercase()
            return when {
                a.endsWith(".down") || a.endsWith("_down") || a.contains("key_down") || a.endsWith(".press") -> true
                a.endsWith(".up") || a.endsWith("_up") || a.contains("key_up") || a.endsWith(".release") -> false
                else -> null
            }
        }

        /** +XEVENT=TALK,1 / +XEVENT=TALK,0 and similar. */
        fun hfpDirection(cmd: String, args: String): Boolean? {
            val text = "$cmd=$args".uppercase()
            if (!text.contains("TALK") && !text.contains("PTT")) return null
            return when {
                Regex("(TALK|PTT)\\D*,?\\s*1\\b").containsMatchIn(text) || text.contains("DOWN") || text.contains("PRESS") -> true
                Regex("(TALK|PTT)\\D*,?\\s*0\\b").containsMatchIn(text) || text.contains("UP") || text.contains("RELEASE") -> false
                else -> null
            }
        }
    }
}
