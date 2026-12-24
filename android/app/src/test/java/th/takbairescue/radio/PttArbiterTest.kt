package th.takbairescue.radio

import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.core.PttArbiter
import th.takbairescue.radio.core.PttArbiter.Mode
import th.takbairescue.radio.core.ReconnectPolicy

class PttArbiterTest {
    private var now = 0L
    private val events = mutableListOf<Pair<Boolean, String>>()
    private val arb = PttArbiter(maxTalkMs = 90_000, clock = { now }) { held, reason -> events += held to reason }

    @Test fun `hold press and release`() {
        arb.press("screen"); assertTrue(arb.held)
        arb.release("screen"); assertFalse(arb.held)
        assertEquals(listOf(true to "press:screen", false to "release:screen"), events)
    }

    @Test fun `two sources keep the key until both are released`() {
        arb.press("screen"); arb.press("side")
        arb.release("screen"); assertTrue(arb.held)
        arb.release("side"); assertFalse(arb.held)
        assertEquals(2, events.size)
    }

    @Test fun `repeated down is idempotent`() {
        arb.press("key:1"); arb.press("key:1"); arb.release("key:1")
        assertEquals(2, events.size); assertFalse(arb.held)
    }

    @Test fun `toggle tap starts and next tap stops`() {
        arb.press("media", Mode.TOGGLE); assertTrue(arb.held)
        arb.release("media"); assertTrue("release ignored for toggle", arb.held)
        arb.press("media", Mode.TOGGLE); assertFalse(arb.held)
    }

    @Test fun `device lost stops tx`() {
        arb.press("key:42", Mode.HOLD, "bt-1")
        arb.deviceLost("bt-1"); assertFalse(arb.held)
        arb.press("hfp", Mode.HOLD, "bt"); arb.press("screen")
        arb.deviceLost(null); assertTrue("screen has no device", arb.held)
        arb.release("screen"); assertFalse(arb.held)
        arb.press("media", Mode.TOGGLE, "media"); arb.deviceLost(null); assertFalse(arb.held)
    }

    @Test fun `stuck key is cut at max talk time`() {
        arb.press("side"); now = 89_000
        assertEquals(1_000L, arb.tick())
        now = 90_000
        assertEquals(0L, arb.tick()); assertFalse(arb.held)
        assertEquals(false to "timeout", events.last())
        assertNull(arb.tick())
    }

    @Test fun `timer restarts per transmission`() {
        arb.press("side"); now = 80_000; arb.release("side")
        arb.press("side"); now = 120_000
        assertEquals(50_000L, arb.tick())
    }

    @Test fun `release all`() {
        arb.press("a"); arb.press("b", Mode.TOGGLE)
        arb.releaseAll("call"); assertFalse(arb.held)
        assertEquals(false to "call", events.last())
        arb.releaseAll("again"); assertEquals(2, events.size)
    }

    @Test fun `reconnect backoff never stops`() {
        assertEquals(listOf(1000L, 2000L, 4000L, 8000L, 15000L, 30000L, 30000L), (0..6).map { ReconnectPolicy.delayFor(it) })
        assertEquals(30000L, ReconnectPolicy.delayFor(10_000))
        assertEquals(listOf(500L, 1000L, 2000L, 4000L, 8000L, 8000L), (0..5).map { ReconnectPolicy.backupDelay(it) })
    }
}
