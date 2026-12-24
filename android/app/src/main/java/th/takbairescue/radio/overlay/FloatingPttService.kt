package th.takbairescue.radio.overlay

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import th.takbairescue.radio.CrashLog
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.radio.RadioController
import kotlin.math.roundToInt

/**
 * Battery-friendly overlay host. Not a second foreground service: [RadioService] already
 * keeps the process alive while the radio is on. The overlay is removed as soon as the
 * radio is powered off, including admin remote power-off.
 */
class FloatingPttService : Service() {
    private lateinit var wm: WindowManager
    private var view: FloatingPttOverlayView? = null
    private var params: WindowManager.LayoutParams? = null
    private var uiJob: Job? = null
    private var prefsListener: SharedPreferences.OnSharedPreferenceChangeListener? = null

    private var downX = 0f
    private var downY = 0f
    private var downRawX = 0f
    private var downRawY = 0f
    private var startParamX = 0
    private var startParamY = 0
    private var downAt = 0L
    private var dragging = false
    private var holdStarted = false
    private var trackingShield = false
    private var trackingOpacity = false
    private var downHit = OverlayHit.NONE
    private val holdRunnable = Runnable { maybeStartHold() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        RadioController.init(this)
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        instance = this
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_RESET_POSITION -> {
                RadioController.prefs.overlayX = Int.MIN_VALUE
                RadioController.prefs.overlayY = Int.MIN_VALUE
                applyDefaultPosition()
                return START_STICKY
            }
            ACTION_STOP -> {
                stopOverlay()
                return START_NOT_STICKY
            }
        }
        if (!FloatingPttController.shouldShow(this)) {
            stopOverlay()
            return START_NOT_STICKY
        }
        showOverlay()
        observeRadio()
        return START_STICKY
    }

    private fun observeRadio() {
        if (uiJob == null) uiJob = RadioController.scope.launch {
            RadioController.ui.collectLatest { s ->
                if (!FloatingPttController.shouldShow(this@FloatingPttService)) {
                    stopOverlay()
                    return@collectLatest
                }
                val v = view ?: return@collectLatest
                v.visual = FloatingPttRules.visual(s.transmitting, s.activeSpeaker, radioLive = true)
                v.speaker = s.activeSpeaker
                relayout()
            }
        }
        if (prefsListener == null) {
            prefsListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
                if (key != null && key.startsWith("overlay")) {
                    applyPrefsToView()
                    relayout()
                    if (!FloatingPttController.shouldShow(this)) stopOverlay()
                }
            }.also { RadioController.prefs.registerListener(it) }
        }
    }

    private fun showOverlay() {
        if (view != null) {
            applyPrefsToView()
            return
        }
        val overlay = FloatingPttOverlayView(this)
        overlay.setOnTouchListener { _, event -> onTouch(event) }
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            title = "TakbaiFloatingPtt"
        }
        applyPrefsToView(overlay)
        overlay.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED),
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED),
        )
        lp.width = overlay.measuredWidth
        lp.height = overlay.measuredHeight
        val savedX = RadioController.prefs.overlayX
        val savedY = RadioController.prefs.overlayY
        if (savedX != Int.MIN_VALUE && savedY != Int.MIN_VALUE) {
            lp.x = savedX; lp.y = savedY
        } else {
            val def = defaultPos(lp.width, lp.height)
            lp.x = def.first; lp.y = def.second
        }
        applyShieldAnchor(overlay, lp)
        try {
            wm.addView(overlay, lp)
            view = overlay
            params = lp
        } catch (e: Exception) {
            CrashLog.record(e, fatal = false, where = "FloatingPttService.addView")
            stopSelf()
        }
    }

    private fun applyPrefsToView(target: FloatingPttOverlayView? = view) {
        val v = target ?: return
        val p = RadioController.prefs
        v.size = OverlaySize.fromKey(p.overlaySize)
        v.minimized = p.overlayMinimized
        v.opacityPercent = p.overlayOpacity
        val s = RadioController.ui.value
        v.visual = FloatingPttRules.visual(s.transmitting, s.activeSpeaker, FloatingPttController.radioLive())
        v.speaker = s.activeSpeaker
    }

    private fun relayout() {
        val v = view ?: return
        val lp = params ?: return
        val previous = v.currentLayout()
        val shield = FloatingPttRules.shieldOriginFromWindow(lp.x, lp.y, previous)
        v.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED),
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED),
        )
        val screen = screenSize()
        val shieldCenterX = shield.first + previous.shield.width / 2
        v.clusterOnLeft = FloatingPttRules.clusterOnLeft(shieldCenterX, screen.first)
        v.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED),
            android.view.View.MeasureSpec.makeMeasureSpec(0, android.view.View.MeasureSpec.UNSPECIFIED),
        )
        lp.width = v.measuredWidth
        lp.height = v.measuredHeight
        val origin = FloatingPttRules.windowOriginForShield(shield.first, shield.second, v.currentLayout())
        lp.x = origin.first
        lp.y = origin.second
        applyShieldAnchor(v, lp)
        runCatching { wm.updateViewLayout(v, lp) }
        v.invalidate()
    }

    /** Keep the shield at its screen coordinates; only the window origin moves when the menu grows. */
    private fun applyShieldAnchor(v: FloatingPttOverlayView, lp: WindowManager.LayoutParams) {
        val layout = v.currentLayout()
        val screen = screenSize()
        val insets = insets()
        val shield = FloatingPttRules.shieldOriginFromWindow(lp.x, lp.y, layout)
        val clamped = FloatingPttRules.clampShieldPosition(
            shield.first, shield.second, layout.shield.width.coerceAtLeast(1), layout.shield.height.coerceAtLeast(1),
            screen.first, screen.second, insets[0], insets[1], insets[2], insets[3],
        )
        val origin = FloatingPttRules.windowOriginForShield(clamped.first, clamped.second, layout)
        lp.x = origin.first
        lp.y = origin.second
        lp.width = layout.width
        lp.height = layout.height
    }

    private fun onTouch(event: MotionEvent): Boolean {
        val v = view ?: return false
        val lp = params ?: return false
        val hit = FloatingPttRules.hit(v.currentLayout(), event.x.roundToInt(), event.y.roundToInt())
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x; downY = event.y
                downRawX = event.rawX; downRawY = event.rawY
                startParamX = lp.x; startParamY = lp.y
                downAt = event.eventTime
                dragging = false
                holdStarted = false
                downHit = hit
                trackingShield = hit == OverlayHit.SHIELD
                trackingOpacity = hit == OverlayHit.OPACITY
                if (trackingShield) v.postDelayed(holdRunnable, FloatingPttRules.HOLD_MS)
                if (trackingOpacity) {
                    RadioController.prefs.overlayOpacity = FloatingPttRules.opacityFromTouch(v.currentLayout().opacity!!, event.x.roundToInt())
                    v.opacityPercent = RadioController.prefs.overlayOpacity
                }
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (trackingOpacity) {
                    val box = v.currentLayout().opacity ?: return true
                    RadioController.prefs.overlayOpacity = FloatingPttRules.opacityFromTouch(box, event.x.roundToInt())
                    v.opacityPercent = RadioController.prefs.overlayOpacity
                    return true
                }
                if (!trackingShield) return true
                val moved = FloatingPttRules.movedBeyondSlop(event.rawX - downRawX, event.rawY - downRawY, slop())
                if (moved && !holdStarted) {
                    dragging = true
                    v.removeCallbacks(holdRunnable)
                    lp.x = startParamX + (event.rawX - downRawX).roundToInt()
                    lp.y = startParamY + (event.rawY - downRawY).roundToInt()
                    applyShieldAnchor(v, lp)
                    runCatching { wm.updateViewLayout(v, lp) }
                }
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                v.removeCallbacks(holdRunnable)
                val cancel = event.actionMasked == MotionEvent.ACTION_CANCEL
                if (holdStarted) {
                    stopTalk()
                } else if (!cancel && trackingShield && !dragging &&
                    FloatingPttRules.isShortTap(event.eventTime - downAt, dragging, holdStarted)
                ) {
                    v.clusterOpen = !v.clusterOpen
                    if (!v.clusterOpen) v.settingsOpen = false
                    relayout()
                } else if (!cancel && !trackingShield && !trackingOpacity) {
                    handleClusterTap(if (hit == OverlayHit.NONE) downHit else hit)
                }
                if (dragging) persistPosition()
                trackingShield = false
                trackingOpacity = false
                dragging = false
                holdStarted = false
                return true
            }
        }
        return true
    }

    private fun maybeStartHold() {
        if (!trackingShield || dragging || holdStarted) return
        holdStarted = true
        RadioController.pttDown("overlay")
        haptic()
        view?.clusterOpen = false
        view?.settingsOpen = false
        relayout()
    }

    private fun stopTalk() {
        RadioController.pttUp("overlay")
        haptic()
    }

    private fun handleClusterTap(hit: OverlayHit) {
        val v = view ?: return
        when (hit) {
            OverlayHit.MINIMIZE -> {
                RadioController.prefs.overlayMinimized = !RadioController.prefs.overlayMinimized
                v.minimized = RadioController.prefs.overlayMinimized
                relayout()
            }
            OverlayHit.SETTINGS -> {
                v.settingsOpen = !v.settingsOpen
                relayout()
            }
            OverlayHit.HIDE -> FloatingPttController.hideTemporarily(this)
            OverlayHit.SIZE_SMALL -> setSize(OverlaySize.SMALL)
            OverlayHit.SIZE_MEDIUM -> setSize(OverlaySize.MEDIUM)
            OverlayHit.SIZE_LARGE -> setSize(OverlaySize.LARGE)
            OverlayHit.OPEN_APP_SETTINGS -> {
                startActivity(
                    Intent(this, MainActivity::class.java)
                        .setAction(MainActivity.ACTION_OPEN_FLOATING_SETTINGS)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                )
            }
            else -> Unit
        }
    }

    private fun setSize(size: OverlaySize) {
        RadioController.prefs.overlaySize = size.key
        view?.size = size
        relayout()
    }

    private fun persistPosition() {
        val lp = params ?: return
        val v = view ?: return
        val shield = FloatingPttRules.shieldOriginFromWindow(lp.x, lp.y, v.currentLayout())
        RadioController.prefs.overlayX = shield.first
        RadioController.prefs.overlayY = shield.second
    }

    private fun applyDefaultPosition() {
        val lp = params ?: return
        val v = view ?: return
        val def = defaultPos(lp.width, lp.height)
        lp.x = def.first; lp.y = def.second
        applyShieldAnchor(v, lp)
        runCatching { wm.updateViewLayout(v, lp) }
    }

    private fun defaultPos(w: Int, h: Int): Pair<Int, Int> {
        val screen = screenSize()
        val insets = insets()
        val margin = (16 * resources.displayMetrics.density).roundToInt()
        return FloatingPttRules.defaultPosition(w, h, screen.first, screen.second, insets[0], insets[1], insets[2], insets[3], margin)
    }

    private fun clamp(lp: WindowManager.LayoutParams) {
        val screen = screenSize()
        val insets = insets()
        val (x, y) = FloatingPttRules.clampPosition(
            lp.x, lp.y, lp.width.coerceAtLeast(1), lp.height.coerceAtLeast(1),
            screen.first, screen.second, insets[0], insets[1], insets[2], insets[3],
        )
        lp.x = x; lp.y = y
    }

    private fun screenSize(): Pair<Int, Int> {
        return if (Build.VERSION.SDK_INT >= 30) {
            val b = wm.currentWindowMetrics.bounds
            b.width() to b.height()
        } else {
            val m = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealMetrics(m)
            m.widthPixels to m.heightPixels
        }
    }

    private fun insets(): IntArray {
        if (Build.VERSION.SDK_INT >= 30) {
            val i = wm.currentWindowMetrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars() or WindowInsets.Type.displayCutout(),
            )
            return intArrayOf(i.left, i.top, i.right, i.bottom)
        }
        val res = resources
        val status = res.getIdentifier("status_bar_height", "dimen", "android").let { if (it > 0) res.getDimensionPixelSize(it) else 0 }
        val navId = res.getIdentifier("navigation_bar_height", "dimen", "android")
        val nav = if (navId > 0) res.getDimensionPixelSize(navId) else 0
        return intArrayOf(0, status, 0, nav)
    }

    private fun slop(): Float = ViewConfiguration.get(this).scaledTouchSlop.toFloat()

    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

    private fun haptic() {
        runCatching {
            val vibrator = if (Build.VERSION.SDK_INT >= 31) {
                (getSystemService(VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(VIBRATOR_SERVICE) as Vibrator
            }
            if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createOneShot(28, VibrationEffect.DEFAULT_AMPLITUDE))
            else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(28)
            }
        }
    }

    private fun stopOverlay() {
        RadioController.pttUp("overlay")
        view?.removeCallbacks(holdRunnable)
        view?.let { runCatching { wm.removeView(it) } }
        view = null
        params = null
        uiJob?.cancel(); uiJob = null
        prefsListener?.let { RadioController.prefs.unregisterListener(it) }
        prefsListener = null
        running = false
        stopSelf()
    }

    override fun onDestroy() {
        RadioController.pttUp("overlay")
        view?.removeCallbacks(holdRunnable)
        view?.let { runCatching { wm.removeView(it) } }
        view = null
        uiJob?.cancel()
        prefsListener?.let { runCatching { RadioController.prefs.unregisterListener(it) } }
        prefsListener = null
        running = false
        if (instance === this) instance = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "th.takbairescue.radio.FLOATING_PTT_STOP"
        const val ACTION_RESET_POSITION = "th.takbairescue.radio.FLOATING_PTT_RESET"
        @Volatile var running = false
            private set
        @Volatile private var instance: FloatingPttService? = null

        fun start(context: Context) {
            runCatching { context.startService(Intent(context, FloatingPttService::class.java)) }
                .onFailure { CrashLog.record(it, fatal = false, where = "FloatingPttService.start") }
        }

        fun stop(context: Context) {
            if (!running && instance == null) return
            runCatching { context.startService(Intent(context, FloatingPttService::class.java).setAction(ACTION_STOP)) }
                .onFailure { context.stopService(Intent(context, FloatingPttService::class.java)) }
        }

        fun resetPosition(context: Context) {
            if (!running) return
            runCatching { context.startService(Intent(context, FloatingPttService::class.java).setAction(ACTION_RESET_POSITION)) }
        }
    }
}
