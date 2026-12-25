package th.takbairescue.radio.overlay

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.os.SystemClock
import android.view.View
import th.takbairescue.radio.R

/**
 * Draws the Takbai Rescue shield, state glow, TX/RX wave arcs, speaker pill,
 * and the optional mini control cluster. Animation runs only while TX/RX.
 */
class FloatingPttOverlayView(context: Context) : View(context) {
    var visual: OverlayVisual = OverlayVisual.IDLE
        set(v) { field = v; syncAnim(); invalidate() }
    var speaker: String? = null
        set(v) { field = v; invalidate() }
    var minimized: Boolean = false
        set(v) { field = v; requestLayout(); invalidate() }
    var clusterOpen: Boolean = false
        set(v) { field = v; requestLayout(); invalidate() }
    var settingsOpen: Boolean = false
        set(v) { field = v; requestLayout(); invalidate() }
    var size: OverlaySize = OverlaySize.MEDIUM
        set(v) { field = v; shieldBmp = null; requestLayout(); invalidate() }
    var opacityPercent: Int = FloatingPttRules.DEFAULT_OPACITY
        set(v) { field = FloatingPttRules.clampOpacity(v); applyAlpha(); invalidate() }
    var clusterOnLeft: Boolean = false
        set(v) { field = v; requestLayout(); invalidate() }

    /**
     * True for the separate quick-menu window: draws only the -, gear, X row (and settings
     * panel). The shield lives in its own fixed window and never shares this view's bounds.
     */
    var menuOnly: Boolean = false
        set(v) { field = v; requestLayout(); invalidate() }

    var layoutSpec: OverlayLayout = FloatingPttRules.layout(resources.displayMetrics.density, size, minimized, clusterOpen, settingsOpen, visual, speaker, clusterOnLeft)
        private set

    private val density = resources.displayMetrics.density
    private var shieldBmp: Bitmap? = null
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val wavePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
    }
    private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val shieldPath = Path()
    private val tmpRect = RectF()
    private var animating = false

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
        applyAlpha()
    }

    fun currentLayout(): OverlayLayout {
        if (menuOnly) {
            layoutSpec = FloatingPttRules.menuLayout(density, settingsOpen)
            return layoutSpec
        }
        layoutSpec = FloatingPttRules.layout(density, size, minimized, clusterOpen, settingsOpen, visual, speaker, clusterOnLeft)
        return layoutSpec
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val spec = currentLayout()
        setMeasuredDimension(spec.width, spec.height)
    }

    override fun onDraw(canvas: Canvas) {
        val spec = currentLayout()
        applyAlpha()
        if (menuOnly) {
            spec.minimize?.let { b ->
                tmpRect.set(0f, 0f, spec.width.toFloat(), spec.height.toFloat())
                fillPaint.color = Color.parseColor("#66101826")
                canvas.drawRoundRect(tmpRect, 22 * density, 22 * density, fillPaint)
            }
            spec.minimize?.let { drawClusterButton(canvas, it, ClusterIcon.MINIMIZE, glow = Color.parseColor("#3D8BFF")) }
            spec.settings?.let { drawClusterButton(canvas, it, ClusterIcon.SETTINGS, glow = Color.parseColor("#3D8BFF")) }
            spec.hide?.let { drawClusterButton(canvas, it, ClusterIcon.HIDE, glow = Color.parseColor("#E8EEF8")) }
            spec.panel?.let { drawSettingsPanel(canvas, spec, it) }
            return
        }
        drawShield(canvas, spec)
        spec.pill?.let { drawPill(canvas, it) }
        if (clusterOpen) {
            spec.minimize?.let { drawClusterButton(canvas, it, ClusterIcon.MINIMIZE, glow = Color.parseColor("#3D8BFF")) }
            spec.settings?.let { drawClusterButton(canvas, it, ClusterIcon.SETTINGS, glow = Color.parseColor("#3D8BFF")) }
            spec.hide?.let { drawClusterButton(canvas, it, ClusterIcon.HIDE, glow = Color.parseColor("#E8EEF8")) }
        }
        spec.panel?.let { drawSettingsPanel(canvas, spec, it) }
        if (animating) postInvalidateOnAnimation()
    }

    private fun applyAlpha() {
        alpha = FloatingPttRules.viewAlpha(visual, opacityPercent, minimized)
    }

    private fun syncAnim() {
        animating = visual == OverlayVisual.TX || visual == OverlayVisual.RX
        if (animating) postInvalidateOnAnimation()
    }

    private fun drawShield(canvas: Canvas, spec: OverlayLayout) {
        val box = spec.shield
        val glowPad = (if (visual == OverlayVisual.IDLE) 10 else 16) * density
        val wavePad = if (visual == OverlayVisual.IDLE) 0f else 14 * density
        val left = box.left + glowPad + wavePad
        val top = box.top + glowPad + wavePad
        val right = box.right - glowPad - wavePad
        val bottom = box.bottom - glowPad - wavePad
        buildShieldPath(left, top, right, bottom)

        val color = when (visual) {
            OverlayVisual.IDLE -> Color.parseColor("#3D8BFF")
            OverlayVisual.TX -> Color.parseColor("#FF3B3B")
            OverlayVisual.RX -> Color.parseColor("#22C55E")
        }
        val pulse = if (visual == OverlayVisual.IDLE) 1f else 0.72f + 0.28f * wavePulse()
        glowPaint.color = color
        glowPaint.maskFilter = BlurMaskFilter(10 * density * pulse, BlurMaskFilter.Blur.NORMAL)
        glowPaint.strokeWidth = 7 * density
        glowPaint.alpha = (210 * pulse).toInt().coerceIn(80, 255)
        canvas.drawPath(shieldPath, glowPaint)
        glowPaint.maskFilter = BlurMaskFilter(4 * density, BlurMaskFilter.Blur.NORMAL)
        glowPaint.strokeWidth = 3.2f * density
        glowPaint.alpha = 255
        canvas.drawPath(shieldPath, glowPaint)
        glowPaint.maskFilter = null

        val bmp = shieldBitmap()
        val dest = FloatingPttRules.fitCenterDest(bmp.width, bmp.height, left, top, right, bottom)
        canvas.drawBitmap(
            bmp,
            null,
            Rect(dest[0].toInt(), dest[1].toInt(), dest[2].toInt(), dest[3].toInt()),
            bitmapPaint,
        )

        if (visual == OverlayVisual.TX || visual == OverlayVisual.RX) {
            drawWaves(canvas, left, top, right, bottom, color)
        }
        if (minimized && visual == OverlayVisual.IDLE) {
            drawMinusBadge(canvas, right, top)
        }
    }

    private fun drawWaves(canvas: Canvas, left: Float, top: Float, right: Float, bottom: Float, color: Int) {
        val cy = (top + bottom) / 2f
        val h = (bottom - top)
        val phase = wavePulse()
        wavePaint.color = color
        for (i in 0..1) {
            val spread = (10 + i * 8) * density + phase * 5 * density
            wavePaint.strokeWidth = (2.4f - i * 0.4f) * density
            wavePaint.alpha = ((200 - i * 50) * (0.55f + 0.45f * (1f - phase))).toInt().coerceIn(40, 255)
            tmpRect.set(left - spread - 8 * density, cy - h * 0.28f, left - spread + 10 * density, cy + h * 0.28f)
            canvas.drawArc(tmpRect, 120f, 120f, false, wavePaint)
            tmpRect.set(right + spread - 10 * density, cy - h * 0.28f, right + spread + 8 * density, cy + h * 0.28f)
            canvas.drawArc(tmpRect, -60f, 120f, false, wavePaint)
        }
        wavePaint.alpha = 255
    }

    private fun drawMinusBadge(canvas: Canvas, right: Float, top: Float) {
        val r = 9 * density
        fillPaint.color = Color.parseColor("#2F80FF")
        canvas.drawCircle(right - r * 0.2f, top + r * 0.2f, r, fillPaint)
        iconPaint.color = Color.WHITE
        iconPaint.strokeWidth = 2.2f * density
        val cx = right - r * 0.2f
        val cy = top + r * 0.2f
        canvas.drawLine(cx - r * 0.45f, cy, cx + r * 0.45f, cy, iconPaint)
    }

    private fun drawPill(canvas: Canvas, box: OverlayBox) {
        val label = FloatingPttRules.speakerLabel(speaker) ?: return
        tmpRect.set(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat())
        fillPaint.color = Color.parseColor("#CC101826")
        canvas.drawRoundRect(tmpRect, box.height / 2f, box.height / 2f, fillPaint)
        textPaint.textSize = 11 * density
        textPaint.color = Color.parseColor("#D1FAE5")
        val y = box.top + box.height / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(label, box.left + box.width / 2f, y, textPaint)
    }

    private enum class ClusterIcon { MINIMIZE, SETTINGS, HIDE }

    private fun drawClusterButton(canvas: Canvas, box: OverlayBox, icon: ClusterIcon, glow: Int) {
        tmpRect.set(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat())
        fillPaint.color = glow
        fillPaint.maskFilter = BlurMaskFilter(6 * density, BlurMaskFilter.Blur.NORMAL)
        fillPaint.alpha = 140
        canvas.drawRoundRect(tmpRect, 14 * density, 14 * density, fillPaint)
        fillPaint.maskFilter = null
        fillPaint.alpha = 255
        fillPaint.color = Color.parseColor("#E6121A2B")
        canvas.drawRoundRect(tmpRect, 14 * density, 14 * density, fillPaint)
        iconPaint.color = Color.WHITE
        iconPaint.strokeWidth = 2.4f * density
        val cx = box.left + box.width / 2f
        val cy = box.top + box.height / 2f
        when (icon) {
            ClusterIcon.MINIMIZE -> canvas.drawLine(cx - 8 * density, cy, cx + 8 * density, cy, iconPaint)
            ClusterIcon.HIDE -> {
                canvas.drawLine(cx - 7 * density, cy - 7 * density, cx + 7 * density, cy + 7 * density, iconPaint)
                canvas.drawLine(cx + 7 * density, cy - 7 * density, cx - 7 * density, cy + 7 * density, iconPaint)
            }
            ClusterIcon.SETTINGS -> drawGear(canvas, cx, cy)
        }
    }

    private fun drawGear(canvas: Canvas, cx: Float, cy: Float) {
        iconPaint.style = Paint.Style.STROKE
        canvas.drawCircle(cx, cy, 5.2f * density, iconPaint)
        canvas.drawCircle(cx, cy, 2.1f * density, iconPaint)
        for (i in 0 until 6) {
            val a = Math.toRadians((i * 60).toDouble())
            val x1 = cx + (6.4f * density * Math.cos(a)).toFloat()
            val y1 = cy + (6.4f * density * Math.sin(a)).toFloat()
            val x2 = cx + (9.2f * density * Math.cos(a)).toFloat()
            val y2 = cy + (9.2f * density * Math.sin(a)).toFloat()
            canvas.drawLine(x1, y1, x2, y2, iconPaint)
        }
    }

    private fun drawSettingsPanel(canvas: Canvas, spec: OverlayLayout, panel: OverlayBox) {
        tmpRect.set(panel.left.toFloat(), panel.top.toFloat(), panel.right.toFloat(), panel.bottom.toFloat())
        fillPaint.color = Color.parseColor("#F0121A2B")
        canvas.drawRoundRect(tmpRect, 14 * density, 14 * density, fillPaint)
        textPaint.textSize = 11 * density
        textPaint.color = Color.parseColor("#F5C542")
        canvas.drawText("ขนาด / ความโปร่งใส", panel.left + panel.width / 2f, panel.top + 14 * density, textPaint)
        drawChip(canvas, spec.sizeSmall, "เล็ก", size == OverlaySize.SMALL)
        drawChip(canvas, spec.sizeMedium, "กลาง", size == OverlaySize.MEDIUM)
        drawChip(canvas, spec.sizeLarge, "ใหญ่", size == OverlaySize.LARGE)
        spec.opacity?.let { bar ->
            val track = RectF(bar.left.toFloat(), bar.top + bar.height / 2f - 3 * density, bar.right.toFloat(), bar.top + bar.height / 2f + 3 * density)
            fillPaint.color = Color.parseColor("#334155")
            canvas.drawRoundRect(track, 4 * density, 4 * density, fillPaint)
            val t = (opacityPercent - FloatingPttRules.MIN_OPACITY).toFloat() / (FloatingPttRules.MAX_OPACITY - FloatingPttRules.MIN_OPACITY)
            fillPaint.color = Color.parseColor("#3D8BFF")
            canvas.drawRoundRect(RectF(track.left, track.top, track.left + track.width() * t, track.bottom), 4 * density, 4 * density, fillPaint)
            canvas.drawCircle(track.left + track.width() * t, bar.top + bar.height / 2f, 7 * density, fillPaint)
        }
        spec.openAppSettings?.let { open ->
            textPaint.color = Color.WHITE
            textPaint.textSize = 11 * density
            val y = open.top + open.height / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
            canvas.drawText("เปิดหน้าตั้งค่าปุ่มลอย", open.left + open.width / 2f, y, textPaint)
        }
    }

    private fun drawChip(canvas: Canvas, box: OverlayBox?, label: String, selected: Boolean) {
        if (box == null) return
        tmpRect.set(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat())
        fillPaint.color = if (selected) Color.parseColor("#F5C542") else Color.parseColor("#1E293B")
        canvas.drawRoundRect(tmpRect, 8 * density, 8 * density, fillPaint)
        textPaint.color = if (selected) Color.parseColor("#1A1408") else Color.WHITE
        textPaint.textSize = 11 * density
        val y = box.top + box.height / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(label, box.left + box.width / 2f, y, textPaint)
    }

    private fun shieldBitmap(): Bitmap {
        val cached = shieldBmp
        if (cached != null && !cached.isRecycled) return cached
        val src = BitmapFactory.decodeResource(resources, R.drawable.logo_shield)
            ?: BitmapFactory.decodeResource(resources, R.drawable.logo)
        shieldBmp = src
        return src
    }

    private fun buildShieldPath(left: Float, top: Float, right: Float, bottom: Float) {
        val w = right - left
        val h = bottom - top
        shieldPath.reset()
        shieldPath.moveTo(left + w * 0.50f, top + h * 0.02f)
        shieldPath.cubicTo(left + w * 0.78f, top + h * 0.02f, left + w * 0.96f, top + h * 0.10f, left + w * 0.96f, top + h * 0.28f)
        shieldPath.cubicTo(left + w * 0.96f, top + h * 0.58f, left + w * 0.78f, top + h * 0.82f, left + w * 0.50f, top + h * 0.98f)
        shieldPath.cubicTo(left + w * 0.22f, top + h * 0.82f, left + w * 0.04f, top + h * 0.58f, left + w * 0.04f, top + h * 0.28f)
        shieldPath.cubicTo(left + w * 0.04f, top + h * 0.10f, left + w * 0.22f, top + h * 0.02f, left + w * 0.50f, top + h * 0.02f)
        shieldPath.close()
    }

    private fun wavePulse(): Float {
        val t = (SystemClock.uptimeMillis() % 900L) / 900f
        return if (t < 0.5f) t * 2f else (1f - t) * 2f
    }

    override fun onDetachedFromWindow() {
        animating = false
        shieldBmp?.recycle()
        shieldBmp = null
        super.onDetachedFromWindow()
    }
}
