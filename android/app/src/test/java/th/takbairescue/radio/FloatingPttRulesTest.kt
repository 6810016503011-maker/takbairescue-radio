package th.takbairescue.radio

import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.overlay.FloatingPttRules
import th.takbairescue.radio.overlay.OverlayHit
import th.takbairescue.radio.overlay.OverlaySize
import th.takbairescue.radio.overlay.OverlayVisual

class FloatingPttRulesTest {
    @Test fun `tx wins over rx and idle`() {
        assertEquals(OverlayVisual.TX, FloatingPttRules.visual(true, "สมชาย", true))
        assertEquals(OverlayVisual.RX, FloatingPttRules.visual(false, "สมชาย", true))
        assertEquals(OverlayVisual.IDLE, FloatingPttRules.visual(false, null, true))
        assertEquals(OverlayVisual.IDLE, FloatingPttRules.visual(true, "สมชาย", false))
    }

    @Test fun `overlay shows only while radio is live, enabled, visible, and permitted`() {
        assertTrue(FloatingPttRules.shouldShow(true, false, true, false, true))
        assertFalse(FloatingPttRules.shouldShow(true, true, true, false, true))
        assertFalse(FloatingPttRules.shouldShow(true, false, false, false, true))
        assertFalse(FloatingPttRules.shouldShow(true, false, true, true, true))
        assertFalse(FloatingPttRules.shouldShow(true, false, true, false, false))
        assertFalse(FloatingPttRules.shouldShow(false, false, true, false, true))
        assertFalse(FloatingPttRules.shouldShow(true, false, true, false, true, appInForeground = true))
        assertTrue(FloatingPttRules.shouldShow(true, false, true, false, true, appInForeground = false))
        assertTrue(FloatingPttRules.autoEnableAfterPermission(true, userDisabled = false, currentlyEnabled = false))
        assertFalse(FloatingPttRules.autoEnableAfterPermission(true, userDisabled = true, currentlyEnabled = false))
        assertTrue(FloatingPttRules.autoEnableAfterPermission(true, userDisabled = true, currentlyEnabled = true))
        assertFalse(FloatingPttRules.hiddenAfterReturningToApp(temporaryHidden = true, appInForeground = true))
        assertTrue(FloatingPttRules.hiddenAfterReturningToApp(temporaryHidden = true, appInForeground = false))
        val hiddenThisSession = FloatingPttRules.hiddenAfterReturningToApp(true, appInForeground = false)
        assertFalse(
            FloatingPttRules.shouldShow(
                enabled = true, hidden = hiddenThisSession,
                wantOn = true, remoteOff = false, canDrawOverlays = true, appInForeground = false,
            ),
        )
        val hiddenAfterReopen = FloatingPttRules.hiddenAfterReturningToApp(true, appInForeground = true)
        assertTrue(
            FloatingPttRules.shouldShow(
                enabled = true, hidden = hiddenAfterReopen,
                wantOn = true, remoteOff = false, canDrawOverlays = true, appInForeground = false,
            ),
        )
    }

    @Test fun `notification restore appears only when enabled but temporarily hidden`() {
        assertTrue(FloatingPttRules.notificationRestoreVisible(true, true, true, false))
        assertFalse(FloatingPttRules.notificationRestoreVisible(true, false, true, false))
        assertFalse(FloatingPttRules.notificationRestoreVisible(true, true, true, true))
        assertFalse(FloatingPttRules.notificationRestoreVisible(false, true, true, false))
    }

    @Test fun `minimized idle uses smaller shield and lower opacity, rx stays fully visible`() {
        val full = FloatingPttRules.shieldPx(OverlaySize.MEDIUM, minimized = false, density = 2f)
        val mini = FloatingPttRules.shieldPx(OverlaySize.MEDIUM, minimized = true, density = 2f)
        assertTrue(mini < full)
        val idleMini = FloatingPttRules.viewAlpha(OverlayVisual.IDLE, 80, minimized = true)
        val idleFull = FloatingPttRules.viewAlpha(OverlayVisual.IDLE, 80, minimized = false)
        assertTrue(idleMini < idleFull)
        assertEquals(1f, FloatingPttRules.viewAlpha(OverlayVisual.RX, 40, minimized = true), 0.001f)
        assertEquals(1f, FloatingPttRules.viewAlpha(OverlayVisual.TX, 40, minimized = true), 0.001f)
    }

    @Test fun `hold starts after slop window, short tap does not, drag cancels both`() {
        assertFalse(FloatingPttRules.shouldStartHold(80, movedBeyondSlop = false, alreadyHolding = false))
        assertTrue(FloatingPttRules.shouldStartHold(FloatingPttRules.HOLD_MS, movedBeyondSlop = false, alreadyHolding = false))
        assertFalse(FloatingPttRules.shouldStartHold(200, movedBeyondSlop = true, alreadyHolding = false))
        assertTrue(FloatingPttRules.isShortTap(90, movedBeyondSlop = false, holdStarted = false))
        assertFalse(FloatingPttRules.isShortTap(90, movedBeyondSlop = false, holdStarted = true))
        assertFalse(FloatingPttRules.isShortTap(90, movedBeyondSlop = true, holdStarted = false))
        assertTrue(FloatingPttRules.movedBeyondSlop(20f, 0f, 12f))
        assertFalse(FloatingPttRules.movedBeyondSlop(4f, 4f, 12f))
    }

    @Test fun `position stays inside status and nav insets`() {
        val (x, y) = FloatingPttRules.clampPosition(
            x = -40, y = 5000, viewW = 120, viewH = 140,
            screenW = 1080, screenH = 1920,
            insetLeft = 0, insetTop = 48, insetRight = 0, insetBottom = 96,
        )
        assertEquals(0, x)
        assertEquals(1920 - 96 - 140, y)
        val def = FloatingPttRules.defaultPosition(120, 140, 1080, 1920, 0, 48, 0, 96, 16)
        assertTrue(def.first + 120 <= 1080)
        assertTrue(def.second >= 48)
    }

    @Test fun `cluster hits map to minimize settings and hide`() {
        val layout = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.MEDIUM, minimized = false,
            clusterOpen = true, settingsOpen = false, visual = OverlayVisual.IDLE,
            speaker = null, clusterOnLeft = false,
        )
        val min = layout.minimize!!
        val set = layout.settings!!
        val hide = layout.hide!!
        assertEquals(OverlayHit.MINIMIZE, FloatingPttRules.hit(layout, min.left + 2, min.top + 2))
        assertEquals(OverlayHit.SETTINGS, FloatingPttRules.hit(layout, set.left + 2, set.top + 2))
        assertEquals(OverlayHit.HIDE, FloatingPttRules.hit(layout, hide.left + 2, hide.top + 2))
        assertEquals(OverlayHit.SHIELD, FloatingPttRules.hit(layout, layout.shield.left + 4, layout.shield.top + 4))
    }

    @Test fun `rx layout includes speaker pill`() {
        val layout = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.LARGE, minimized = true,
            clusterOpen = false, settingsOpen = false, visual = OverlayVisual.RX,
            speaker = "ตากใบ 01", clusterOnLeft = false,
        )
        assertNotNull(layout.pill)
        assertEquals("ตากใบ 01", FloatingPttRules.speakerLabel(" ตากใบ 01 "))
        assertNull(FloatingPttRules.speakerLabel("  "))
    }

    @Test fun `shield keeps the official 169 by 256 aspect and is never a square`() {
        val height = FloatingPttRules.shieldPx(OverlaySize.MEDIUM, minimized = false, density = 2f)
        val width = FloatingPttRules.shieldWidthPx(OverlaySize.MEDIUM, minimized = false, density = 2f)
        assertTrue(width < height)
        assertEquals(169f / 256f, width.toFloat() / height.toFloat(), 0.02f)
        val dest = FloatingPttRules.fitCenterDest(169, 256, 0f, 0f, 100f, 100f)
        val destW = dest[2] - dest[0]
        val destH = dest[3] - dest[1]
        assertEquals(169f / 256f, destW / destH, 0.01f)
        assertTrue(destH <= 100.01f)
        val layout = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.LARGE, minimized = false,
            clusterOpen = false, settingsOpen = false, visual = OverlayVisual.IDLE,
            speaker = null, clusterOnLeft = false,
        )
        assertTrue(layout.shield.width < layout.shield.height)
    }

    @Test fun `opening or closing the cluster keeps the shield screen origin still`() {
        val collapsed = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.MEDIUM, minimized = false,
            clusterOpen = false, settingsOpen = false, visual = OverlayVisual.IDLE,
            speaker = null, clusterOnLeft = false,
        )
        val shieldX = 820
        val shieldY = 540
        val expanded = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.MEDIUM, minimized = false,
            clusterOpen = true, settingsOpen = true, visual = OverlayVisual.IDLE,
            speaker = null, clusterOnLeft = true,
        )
        val origin = FloatingPttRules.windowOriginForShield(shieldX, shieldY, expanded)
        val restored = FloatingPttRules.shieldOriginFromWindow(origin.first, origin.second, expanded)
        assertEquals(shieldX, restored.first)
        assertEquals(shieldY, restored.second)
        val closedOrigin = FloatingPttRules.windowOriginForShield(shieldX, shieldY, collapsed)
        val closedShield = FloatingPttRules.shieldOriginFromWindow(closedOrigin.first, closedOrigin.second, collapsed)
        assertEquals(shieldX, closedShield.first)
        assertEquals(shieldY, closedShield.second)
        assertTrue(FloatingPttRules.clusterOnLeft(900, 1080))
        assertFalse(FloatingPttRules.clusterOnLeft(80, 1080))
    }

    @Test fun `opacity slider maps left to 40 and right to 100`() {
        val layout = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.MEDIUM, minimized = false,
            clusterOpen = true, settingsOpen = true, visual = OverlayVisual.IDLE,
            speaker = null, clusterOnLeft = false,
        )
        val box = layout.opacity!!
        assertEquals(40, FloatingPttRules.opacityFromTouch(box, box.left))
        assertEquals(100, FloatingPttRules.opacityFromTouch(box, box.right - 1))
        assertEquals(OverlayHit.OPEN_APP_SETTINGS, FloatingPttRules.hit(layout, layout.openAppSettings!!.left + 2, layout.openAppSettings!!.top + 2))
    }

    @Test fun `separate menu window sits beside the shield and never moves it`() {
        val closed = FloatingPttRules.menuLayout(density = 2f, settingsOpen = false)
        val open = FloatingPttRules.menuLayout(density = 2f, settingsOpen = true)
        assertNotNull(closed.minimize)
        assertNotNull(closed.settings)
        assertNotNull(closed.hide)
        assertNull(closed.panel)
        assertNotNull(open.panel)
        assertTrue(open.height > closed.height)
        assertEquals(OverlayHit.MINIMIZE, FloatingPttRules.hit(closed, closed.minimize!!.left + 2, closed.minimize!!.top + 2))
        assertEquals(OverlayHit.SETTINGS, FloatingPttRules.hit(closed, closed.settings!!.left + 2, closed.settings!!.top + 2))
        assertEquals(OverlayHit.HIDE, FloatingPttRules.hit(closed, closed.hide!!.left + 2, closed.hide!!.top + 2))
        assertEquals(OverlayHit.SIZE_MEDIUM, FloatingPttRules.hit(open, open.sizeMedium!!.left + 2, open.sizeMedium!!.top + 2))
        assertEquals(40, FloatingPttRules.opacityFromTouch(open.opacity!!, open.opacity!!.left))
        assertEquals(100, FloatingPttRules.opacityFromTouch(open.opacity!!, open.opacity!!.right - 1))

        val shield = FloatingPttRules.layout(
            density = 2f, size = OverlaySize.MEDIUM, minimized = false,
            clusterOpen = false, settingsOpen = false, visual = OverlayVisual.IDLE,
            speaker = null, clusterOnLeft = false,
        )
        val row = closed.minimize!!
        val rowCenter = (row.top + row.bottom) / 2
        // Shield on the right edge: menu goes to its left with a tight gap.
        val shieldX = 1080 - shield.width
        val shieldY = 600
        val right = FloatingPttRules.menuWindowPosition(
            shieldX, shieldY, shield.width, shield.height, closed.width, closed.height, rowCenter,
            menuOnLeft = FloatingPttRules.clusterOnLeft(shieldX + shield.width / 2, 1080), gap = 8,
            screenW = 1080, screenH = 2400, insetLeft = 0, insetTop = 48, insetRight = 0, insetBottom = 96,
        )
        assertEquals(shieldX - 8 - closed.width, right.first)
        assertEquals(shieldY + shield.height / 2 - rowCenter, right.second)
        // Opening the settings panel keeps the menu's left edge and the button row where they were.
        val rightOpen = FloatingPttRules.menuWindowPosition(
            shieldX, shieldY, shield.width, shield.height, open.width, open.height, rowCenter,
            menuOnLeft = true, gap = 8,
            screenW = 1080, screenH = 2400, insetLeft = 0, insetTop = 48, insetRight = 0, insetBottom = 96,
        )
        assertEquals(right.second, rightOpen.second)
        // Shield on the left edge: menu goes to its right.
        val left = FloatingPttRules.menuWindowPosition(
            0, shieldY, shield.width, shield.height, closed.width, closed.height, rowCenter,
            menuOnLeft = FloatingPttRules.clusterOnLeft(shield.width / 2, 1080), gap = 8,
            screenW = 1080, screenH = 2400, insetLeft = 0, insetTop = 48, insetRight = 0, insetBottom = 96,
        )
        assertEquals(shield.width + 8, left.first)
        // Repeated open/close cycles: the menu position is a pure function of the shield position.
        repeat(6) {
            val again = FloatingPttRules.menuWindowPosition(
                shieldX, shieldY, shield.width, shield.height, closed.width, closed.height, rowCenter,
                menuOnLeft = true, gap = 8,
                screenW = 1080, screenH = 2400, insetLeft = 0, insetTop = 48, insetRight = 0, insetBottom = 96,
            )
            assertEquals(right, again)
        }
    }
}
