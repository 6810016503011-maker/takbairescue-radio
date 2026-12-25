package th.takbairescue.radio.overlay

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** Visual radio state painted on the floating shield. */
enum class OverlayVisual { IDLE, TX, RX }

enum class OverlaySize(val key: String, val shieldDp: Int) {
    SMALL("small", 56),
    MEDIUM("medium", 76),
    LARGE("large", 96);

    companion object {
        fun fromKey(key: String?): OverlaySize = entries.firstOrNull { it.key == key } ?: MEDIUM
    }
}

enum class OverlayHit {
    NONE, SHIELD, MINIMIZE, SETTINGS, HIDE,
    SIZE_SMALL, SIZE_MEDIUM, SIZE_LARGE, OPACITY, OPEN_APP_SETTINGS,
}

data class OverlayBox(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width: Int get() = right - left
    val height: Int get() = bottom - top
    fun contains(x: Int, y: Int): Boolean = x in left until right && y in top until bottom
    fun inset(d: Int) = OverlayBox(left + d, top + d, right - d, bottom - d)
}

data class OverlayLayout(
    val width: Int,
    val height: Int,
    val shield: OverlayBox,
    val minimize: OverlayBox?,
    val settings: OverlayBox?,
    val hide: OverlayBox?,
    val panel: OverlayBox?,
    val sizeSmall: OverlayBox?,
    val sizeMedium: OverlayBox?,
    val sizeLarge: OverlayBox?,
    val opacity: OverlayBox?,
    val openAppSettings: OverlayBox?,
    val pill: OverlayBox?,
    val clusterOnLeft: Boolean,
)

/**
 * Pure overlay rules: visibility, radio visual state, clamp, layout, and gesture decisions.
 * Kept free of Android framework types so unit tests can cover the safety cases
 * (stuck mic on cancel, hide when radio is off, RX glow while minimized).
 */
object FloatingPttRules {
    const val HOLD_MS = 140L
    const val TAP_MAX_MS = 280L
    const val MIN_OPACITY = 40
    const val MAX_OPACITY = 100
    const val DEFAULT_OPACITY = 88
    const val MINIMIZED_SCALE = 0.72f
    const val MINIMIZED_OPACITY_FACTOR = 0.78f
    /** Official shield PNG is 169×256; never squash it into a square. */
    const val SHIELD_ASPECT = 169f / 256f

    fun visual(transmitting: Boolean, activeSpeaker: String?, radioLive: Boolean): OverlayVisual = when {
        !radioLive -> OverlayVisual.IDLE
        transmitting -> OverlayVisual.TX
        !activeSpeaker.isNullOrBlank() -> OverlayVisual.RX
        else -> OverlayVisual.IDLE
    }

    fun radioLive(wantOn: Boolean, remoteOff: Boolean): Boolean = wantOn && !remoteOff

    fun shouldShow(
        enabled: Boolean,
        hidden: Boolean,
        wantOn: Boolean,
        remoteOff: Boolean,
        canDrawOverlays: Boolean,
        appInForeground: Boolean = false,
    ): Boolean = enabled && !hidden && radioLive(wantOn, remoteOff) && canDrawOverlays && !appInForeground

    /** After overlay permission is granted, auto-show stays on unless the user turned it off. */
    fun autoEnableAfterPermission(
        permissionGranted: Boolean,
        userDisabled: Boolean,
        currentlyEnabled: Boolean,
    ): Boolean = currentlyEnabled || (permissionGranted && !userDisabled)

    /** Temporary ✕ hide lasts only for the current background session. */
    fun hiddenAfterReturningToApp(temporaryHidden: Boolean, appInForeground: Boolean): Boolean =
        if (appInForeground) false else temporaryHidden

    fun notificationRestoreVisible(
        enabled: Boolean,
        hidden: Boolean,
        wantOn: Boolean,
        remoteOff: Boolean,
    ): Boolean = enabled && hidden && radioLive(wantOn, remoteOff)

    fun clampOpacity(percent: Int): Int = percent.coerceIn(MIN_OPACITY, MAX_OPACITY)

    fun shieldPx(size: OverlaySize, minimized: Boolean, density: Float): Int {
        val base = (size.shieldDp * density).toInt().coerceAtLeast(1)
        return if (minimized) (base * MINIMIZED_SCALE).toInt().coerceAtLeast(1) else base
    }

    fun shieldWidthPx(size: OverlaySize, minimized: Boolean, density: Float): Int =
        (shieldPx(size, minimized, density) * SHIELD_ASPECT).toInt().coerceAtLeast(1)

    fun fitCenterDest(
        srcW: Int,
        srcH: Int,
        boxLeft: Float,
        boxTop: Float,
        boxRight: Float,
        boxBottom: Float,
    ): FloatArray {
        val boxW = (boxRight - boxLeft).coerceAtLeast(1f)
        val boxH = (boxBottom - boxTop).coerceAtLeast(1f)
        val scale = min(boxW / srcW.coerceAtLeast(1), boxH / srcH.coerceAtLeast(1))
        val dw = srcW * scale
        val dh = srcH * scale
        val left = boxLeft + (boxW - dw) / 2f
        val top = boxTop + (boxH - dh) / 2f
        return floatArrayOf(left, top, left + dw, top + dh)
    }

    fun clusterOnLeft(shieldCenterX: Int, screenW: Int): Boolean = shieldCenterX > screenW / 2

    fun windowOriginForShield(shieldX: Int, shieldY: Int, layout: OverlayLayout): Pair<Int, Int> =
        (shieldX - layout.shield.left) to (shieldY - layout.shield.top)

    fun shieldOriginFromWindow(windowX: Int, windowY: Int, layout: OverlayLayout): Pair<Int, Int> =
        (windowX + layout.shield.left) to (windowY + layout.shield.top)

    fun clampShieldPosition(
        shieldX: Int,
        shieldY: Int,
        shieldW: Int,
        shieldH: Int,
        screenW: Int,
        screenH: Int,
        insetLeft: Int,
        insetTop: Int,
        insetRight: Int,
        insetBottom: Int,
    ): Pair<Int, Int> = clampPosition(
        shieldX, shieldY, shieldW, shieldH, screenW, screenH, insetLeft, insetTop, insetRight, insetBottom,
    )

    fun viewAlpha(visual: OverlayVisual, opacityPercent: Int, minimized: Boolean): Float {
        if (visual != OverlayVisual.IDLE) return 1f
        val idle = clampOpacity(opacityPercent) / 100f
        return if (minimized) (idle * MINIMIZED_OPACITY_FACTOR).coerceAtLeast(MIN_OPACITY / 100f) else idle
    }

    fun speakerLabel(activeSpeaker: String?): String? =
        activeSpeaker?.trim()?.takeIf { it.isNotEmpty() }

    fun movedBeyondSlop(dx: Float, dy: Float, slop: Float): Boolean = hypot(dx, dy) > slop

    fun shouldStartHold(elapsedMs: Long, movedBeyondSlop: Boolean, alreadyHolding: Boolean): Boolean =
        !alreadyHolding && !movedBeyondSlop && elapsedMs >= HOLD_MS

    fun isShortTap(elapsedMs: Long, movedBeyondSlop: Boolean, holdStarted: Boolean): Boolean =
        !movedBeyondSlop && !holdStarted && elapsedMs <= TAP_MAX_MS

    fun clampPosition(
        x: Int,
        y: Int,
        viewW: Int,
        viewH: Int,
        screenW: Int,
        screenH: Int,
        insetLeft: Int,
        insetTop: Int,
        insetRight: Int,
        insetBottom: Int,
    ): Pair<Int, Int> {
        val minX = insetLeft
        val minY = insetTop
        val maxX = max(minX, screenW - insetRight - viewW)
        val maxY = max(minY, screenH - insetBottom - viewH)
        return x.coerceIn(minX, maxX) to y.coerceIn(minY, maxY)
    }

    fun defaultPosition(
        viewW: Int,
        viewH: Int,
        screenW: Int,
        screenH: Int,
        insetLeft: Int,
        insetTop: Int,
        insetRight: Int,
        insetBottom: Int,
        margin: Int,
    ): Pair<Int, Int> {
        val x = screenW - insetRight - viewW - margin
        val y = insetTop + ((screenH - insetTop - insetBottom - viewH) * 0.32f).toInt()
        return clampPosition(x, y, viewW, viewH, screenW, screenH, insetLeft, insetTop, insetRight, insetBottom)
    }

    fun layout(
        density: Float,
        size: OverlaySize,
        minimized: Boolean,
        clusterOpen: Boolean,
        settingsOpen: Boolean,
        visual: OverlayVisual,
        speaker: String?,
        clusterOnLeft: Boolean,
    ): OverlayLayout {
        fun dp(v: Int) = (v * density).toInt().coerceAtLeast(1)
        val shieldH = shieldPx(size, minimized, density)
        val shieldW = shieldWidthPx(size, minimized, density)
        val glow = dp(if (visual == OverlayVisual.IDLE) 10 else 16)
        val wave = if (visual == OverlayVisual.IDLE) 0 else dp(14)
        val shieldBoxW = shieldW + glow * 2 + wave * 2
        val shieldBoxH = shieldH + glow * 2 + wave * 2
        val pillH = if (visual == OverlayVisual.RX && speakerLabel(speaker) != null) dp(26) else 0
        val pillGap = if (pillH > 0) dp(6) else 0
        val clusterBtn = dp(48)
        val clusterGap = dp(8)
        val clusterW = if (clusterOpen) clusterBtn * 3 + clusterGap * 2 + dp(10) else 0
        val panelH = if (settingsOpen) dp(118) else 0
        val panelGap = if (settingsOpen) dp(8) else 0

        val contentH = max(shieldBoxH, if (clusterOpen) clusterBtn else 0)
        val width = shieldBoxW + clusterW
        val height = contentH + pillGap + pillH + panelGap + panelH

        val shieldLeft = if (clusterOpen && clusterOnLeft) clusterW else 0
        val shieldTop = ((contentH - shieldBoxH) / 2).coerceAtLeast(0)
        val shieldRect = OverlayBox(shieldLeft, shieldTop, shieldLeft + shieldBoxW, shieldTop + shieldBoxH)

        var minimize: OverlayBox? = null
        var settings: OverlayBox? = null
        var hide: OverlayBox? = null
        if (clusterOpen) {
            val clusterLeft = if (clusterOnLeft) 0 else shieldBoxW + dp(10)
            val clusterTop = ((contentH - clusterBtn) / 2).coerceAtLeast(0)
            minimize = OverlayBox(clusterLeft, clusterTop, clusterLeft + clusterBtn, clusterTop + clusterBtn)
            settings = OverlayBox(clusterLeft + clusterBtn + clusterGap, clusterTop, clusterLeft + clusterBtn * 2 + clusterGap, clusterTop + clusterBtn)
            hide = OverlayBox(clusterLeft + (clusterBtn + clusterGap) * 2, clusterTop, clusterLeft + clusterBtn * 3 + clusterGap * 2, clusterTop + clusterBtn)
        }

        val pill = if (pillH > 0) {
            val pillW = min(width, max(shieldBoxW, dp(96)))
            val pillLeft = shieldLeft + (shieldBoxW - pillW) / 2
            OverlayBox(pillLeft, contentH + pillGap, pillLeft + pillW, contentH + pillGap + pillH)
        } else null

        var panel: OverlayBox? = null
        var sizeSmall: OverlayBox? = null
        var sizeMedium: OverlayBox? = null
        var sizeLarge: OverlayBox? = null
        var opacity: OverlayBox? = null
        var openApp: OverlayBox? = null
        if (settingsOpen) {
            val top = contentH + pillGap + pillH + panelGap
            panel = OverlayBox(0, top, width, top + panelH)
            val pad = dp(8)
            val chipH = dp(28)
            val chipTop = top + pad + dp(18)
            val chipW = ((width - pad * 2 - dp(8) * 2) / 3).coerceAtLeast(dp(36))
            sizeSmall = OverlayBox(pad, chipTop, pad + chipW, chipTop + chipH)
            sizeMedium = OverlayBox(pad + chipW + dp(8), chipTop, pad + chipW * 2 + dp(8), chipTop + chipH)
            sizeLarge = OverlayBox(pad + (chipW + dp(8)) * 2, chipTop, pad + chipW * 3 + dp(16), chipTop + chipH)
            val opacityTop = chipTop + chipH + dp(10)
            opacity = OverlayBox(pad, opacityTop, width - pad, opacityTop + dp(22))
            val openTop = opacityTop + dp(28)
            openApp = OverlayBox(pad, openTop, width - pad, openTop + dp(24))
        }

        return OverlayLayout(
            width = width,
            height = height,
            shield = shieldRect,
            minimize = minimize,
            settings = settings,
            hide = hide,
            panel = panel,
            sizeSmall = sizeSmall,
            sizeMedium = sizeMedium,
            sizeLarge = sizeLarge,
            opacity = opacity,
            openAppSettings = openApp,
            pill = pill,
            clusterOnLeft = clusterOnLeft,
        )
    }

    /**
     * Layout of the separate quick-menu window (black pill -, gear, X + optional settings panel).
     * It lives in its own WindowManager window, so opening it never resizes the shield window.
     */
    fun menuLayout(density: Float, settingsOpen: Boolean): OverlayLayout {
        fun dp(v: Int) = (v * density).toInt().coerceAtLeast(1)
        val pad = dp(8)
        val clusterBtn = dp(48)
        val clusterGap = dp(8)
        val rowW = clusterBtn * 3 + clusterGap * 2
        val rowTop = pad
        val minimize = OverlayBox(pad, rowTop, pad + clusterBtn, rowTop + clusterBtn)
        val settings = OverlayBox(pad + clusterBtn + clusterGap, rowTop, pad + clusterBtn * 2 + clusterGap, rowTop + clusterBtn)
        val hide = OverlayBox(pad + (clusterBtn + clusterGap) * 2, rowTop, pad + rowW, rowTop + clusterBtn)
        val rowBottom = rowTop + clusterBtn
        var width = rowW + pad * 2
        var height = rowBottom + pad

        var panel: OverlayBox? = null
        var sizeSmall: OverlayBox? = null
        var sizeMedium: OverlayBox? = null
        var sizeLarge: OverlayBox? = null
        var opacity: OverlayBox? = null
        var openApp: OverlayBox? = null
        if (settingsOpen) {
            width = max(width, dp(220))
            val top = rowBottom + dp(8)
            val panelH = dp(118)
            panel = OverlayBox(pad, top, width - pad, top + panelH)
            val chipH = dp(28)
            val chipTop = top + pad + dp(18)
            val chipW = ((panel.width - pad * 2 - dp(8) * 2) / 3).coerceAtLeast(dp(36))
            sizeSmall = OverlayBox(panel.left + pad, chipTop, panel.left + pad + chipW, chipTop + chipH)
            sizeMedium = OverlayBox(panel.left + pad + chipW + dp(8), chipTop, panel.left + pad + chipW * 2 + dp(8), chipTop + chipH)
            sizeLarge = OverlayBox(panel.left + pad + (chipW + dp(8)) * 2, chipTop, panel.left + pad + chipW * 3 + dp(16), chipTop + chipH)
            val opacityTop = chipTop + chipH + dp(10)
            opacity = OverlayBox(panel.left + pad, opacityTop, panel.right - pad, opacityTop + dp(22))
            val openTop = opacityTop + dp(28)
            openApp = OverlayBox(panel.left + pad, openTop, panel.right - pad, openTop + dp(24))
            height = top + panelH + pad
        }
        return OverlayLayout(
            width = width,
            height = height,
            shield = OverlayBox(0, 0, 0, 0),
            minimize = minimize,
            settings = settings,
            hide = hide,
            panel = panel,
            sizeSmall = sizeSmall,
            sizeMedium = sizeMedium,
            sizeLarge = sizeLarge,
            opacity = opacity,
            openAppSettings = openApp,
            pill = null,
            clusterOnLeft = false,
        )
    }

    /**
     * Screen position of the menu window next to the shield window: to the left when the shield is
     * on the right half, to the right otherwise, flipped if it would not fit, clamped on screen.
     * The row of buttons is vertically centred on the shield. [rowCenterOffsetY] is the distance
     * from the menu window top to the centre of its button row.
     */
    fun menuWindowPosition(
        shieldX: Int,
        shieldY: Int,
        shieldW: Int,
        shieldH: Int,
        menuW: Int,
        menuH: Int,
        rowCenterOffsetY: Int,
        menuOnLeft: Boolean,
        gap: Int,
        screenW: Int,
        screenH: Int,
        insetLeft: Int,
        insetTop: Int,
        insetRight: Int,
        insetBottom: Int,
    ): Pair<Int, Int> {
        val leftX = shieldX - gap - menuW
        val rightX = shieldX + shieldW + gap
        val minX = insetLeft
        val maxRight = screenW - insetRight
        var x = if (menuOnLeft) leftX else rightX
        if (menuOnLeft && leftX < minX && rightX + menuW <= maxRight) x = rightX
        if (!menuOnLeft && rightX + menuW > maxRight && leftX >= minX) x = leftX
        val y = shieldY + shieldH / 2 - rowCenterOffsetY
        return clampPosition(x, y, menuW, menuH, screenW, screenH, insetLeft, insetTop, insetRight, insetBottom)
    }

    fun hit(layout: OverlayLayout, x: Int, y: Int): OverlayHit = when {
        layout.minimize?.contains(x, y) == true -> OverlayHit.MINIMIZE
        layout.settings?.contains(x, y) == true -> OverlayHit.SETTINGS
        layout.hide?.contains(x, y) == true -> OverlayHit.HIDE
        layout.sizeSmall?.contains(x, y) == true -> OverlayHit.SIZE_SMALL
        layout.sizeMedium?.contains(x, y) == true -> OverlayHit.SIZE_MEDIUM
        layout.sizeLarge?.contains(x, y) == true -> OverlayHit.SIZE_LARGE
        layout.opacity?.contains(x, y) == true -> OverlayHit.OPACITY
        layout.openAppSettings?.contains(x, y) == true -> OverlayHit.OPEN_APP_SETTINGS
        layout.shield.contains(x, y) -> OverlayHit.SHIELD
        else -> OverlayHit.NONE
    }

    fun opacityFromTouch(box: OverlayBox, x: Int): Int {
        val span = (box.width - 1).coerceAtLeast(1)
        val t = ((x - box.left).toFloat() / span).coerceIn(0f, 1f)
        return clampOpacity((MIN_OPACITY + t * (MAX_OPACITY - MIN_OPACITY)).toInt())
    }
}
