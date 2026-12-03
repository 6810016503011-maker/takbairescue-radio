package th.takbairescue.radio

import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.core.*
import th.takbairescue.radio.core.ConnectionState.*
import th.takbairescue.radio.core.RadioRole.*

class FloorRulesTest {
    private fun t(id: String, r: RadioRole = REGULAR) = FloorTalker(id, r)

    @Test fun `same cases as web radio-api test`() {
        assertEquals("a", FloorRules.chooseFloorHolder(listOf(t("b"), t("a"))))
        assertEquals("z", FloorRules.chooseFloorHolder(listOf(t("a"), t("z", PRIORITY))))
        assertFalse(FloorRules.localMayTransmit(true, CONNECTED, true, "unit-2", REGULAR, false, listOf(t("unit-1"))))
        assertTrue(FloorRules.localMayTransmit(true, CONNECTED, true, "lead", PRIORITY, false, listOf(t("unit-1"))))
    }

    @Test fun `free channel lets anyone talk, offline or not powered never`() {
        assertTrue(FloorRules.localMayTransmit(true, CONNECTED, true, "u1", REGULAR, false, emptyList()))
        assertFalse(FloorRules.localMayTransmit(false, CONNECTED, true, "u1", REGULAR, false, emptyList()))
        assertFalse(FloorRules.localMayTransmit(true, RECONNECTING, true, "u1", REGULAR, false, emptyList()))
        assertFalse(FloorRules.localMayTransmit(true, CONNECTED, false, "u1", REGULAR, false, emptyList()))
        assertFalse(FloorRules.localMayTransmit(true, CONNECTED, true, "", REGULAR, false, emptyList()))
    }

    @Test fun `collision - already live regular keeps floor only if it sorts first`() {
        assertTrue(FloorRules.localMayTransmit(true, CONNECTED, true, "a", REGULAR, true, listOf(t("b"))))
        assertFalse(FloorRules.localMayTransmit(true, CONNECTED, true, "b", REGULAR, true, listOf(t("a"))))
    }

    @Test fun `priority loses to another priority that sorts first`() {
        assertFalse(FloorRules.localMayTransmit(true, CONNECTED, true, "z", PRIORITY, false, listOf(t("a", PRIORITY))))
    }

    @Test fun `Zello bridge counts as a regular talker`() {
        assertFalse(FloorRules.localMayTransmit(true, CONNECTED, true, "unit", REGULAR, false, listOf(t("Zello"))))
        assertTrue(FloorRules.localMayTransmit(true, CONNECTED, true, "lead", PRIORITY, false, listOf(t("Zello"))))
    }

    @Test fun `own identity and duplicates in remote list are ignored`() {
        assertTrue(FloorRules.localMayTransmit(true, CONNECTED, true, "me", REGULAR, false, listOf(t("me"), t(""))))
        assertEquals("x", FloorRules.busyIdentity("me", REGULAR, false, listOf(t("x"), t("x"))))
    }

    @Test fun `busy identity`() {
        assertNull(FloorRules.busyIdentity("me", REGULAR, false, emptyList()))
        assertEquals("other", FloorRules.busyIdentity("me", REGULAR, false, listOf(t("other"))))
        assertNull(FloorRules.busyIdentity("a", REGULAR, true, listOf(t("b"))))
        assertEquals("boss", FloorRules.busyIdentity("a", REGULAR, true, listOf(t("boss", PRIORITY))))
    }

    @Test fun `ptt allowed`() {
        assertTrue(FloorRules.pttAllowed(true, true, REGULAR, null, false))
        assertFalse(FloorRules.pttAllowed(true, true, REGULAR, "x", false))
        assertTrue(FloorRules.pttAllowed(true, true, REGULAR, "x", true))
        assertTrue(FloorRules.pttAllowed(true, true, PRIORITY, "x", false))
        assertFalse(FloorRules.pttAllowed(false, true, PRIORITY, null, false))
        assertFalse(FloorRules.pttAllowed(true, false, PRIORITY, null, false))
    }

    @Test fun `held floor release`() {
        assertFalse(FloorRules.shouldReleaseHeldFloor(null, false, true, false, null, 0))
        assertTrue(FloorRules.shouldReleaseHeldFloor("a", true, true, false, null, 0))
        assertTrue(FloorRules.shouldReleaseHeldFloor("a", true, false, true, null, 0))
        assertFalse(FloorRules.shouldReleaseHeldFloor("a", false, false, false, 1000, 3000))
        assertTrue(FloorRules.shouldReleaseHeldFloor("a", false, false, false, 1000, 3500))
    }

    @Test fun `livekit state mapping`() {
        assertEquals(CONNECTED, mapLiveKitConnection("connected", true))
        assertEquals(RECONNECTING, mapLiveKitConnection("RECONNECTING", true))
        assertEquals(OFFLINE, mapLiveKitConnection("connected", false))
        assertEquals(OFFLINE, mapLiveKitConnection("disconnected", true))
    }
}
