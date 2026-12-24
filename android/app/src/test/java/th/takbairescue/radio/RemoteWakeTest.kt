package th.takbairescue.radio

import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.core.AdminRoster
import th.takbairescue.radio.core.KnownMember
import th.takbairescue.radio.core.MemberRole
import th.takbairescue.radio.core.MemberStatus
import th.takbairescue.radio.core.RadioMember
import th.takbairescue.radio.core.RemoteWake
import th.takbairescue.radio.net.RadioApi

class RemoteWakeTest {
    @Test fun `allowRemoteWake false ignores wake after the user turned the radio off`() {
        assertTrue(RemoteWake.honorOn(wantOn = true, allowRemoteWake = false))
        assertTrue(RemoteWake.honorOn(wantOn = false, allowRemoteWake = true))
        assertFalse(RemoteWake.honorOn(wantOn = false, allowRemoteWake = false))
    }

    @Test fun `standby and remote-off poll faster than the old 60s loop`() {
        assertEquals(10_000L, RemoteWake.pollDelayMs(true, remoteOff = true, "sess", true))
        assertEquals(30_000L, RemoteWake.pollDelayMs(false, remoteOff = false, "sess", true))
        assertEquals(15_000L, RemoteWake.pollDelayMs(true, remoteOff = false, "sess", true))
        assertNull(RemoteWake.pollDelayMs(false, remoteOff = false, "sess", false))
        assertNull(RemoteWake.pollDelayMs(true, remoteOff = false, "", true))
        assertTrue(RemoteWake.watchWanted(false, "sess", true))
        assertFalse(RemoteWake.watchWanted(false, "sess", false))
    }

    @Test fun `parses FCM radio-power data and existing PowerCommand packets`() {
        val wake = RemoteWake.parseFcm(
            mapOf("type" to "radio-power", "enabled" to "true", "id" to "p-1", "callsign" to "unit-1", "ts" to "9"),
        )!!
        assertTrue(wake.on)
        assertEquals("p-1", wake.id)
        assertEquals(9L, wake.at)
        assertNull(RemoteWake.parseFcm(mapOf("type" to "radio-power", "enabled" to "false", "id" to "p-1")))
        assertNull(RemoteWake.parseFcm(mapOf("type" to "other", "enabled" to "true", "id" to "p-1")))
        assertTrue(RadioApi.parseControlPacket("""{"t":"power","on":true,"id":"p2","at":9}""".toByteArray())!!.on)
        assertFalse(RadioApi.parseControl(org.json.JSONObject("""{"power":"off","id":"x","at":1}"""))!!.on)
    }

    @Test fun `admin roster puts online members first and sorts Thai callsigns`() {
        val live = listOf(
            RadioMember("สมชาย", MemberStatus.ONLINE, MemberRole.USER, isLocal = false),
            RadioMember("boss", MemberStatus.ONLINE, MemberRole.ADMIN, isLocal = true),
            RadioMember("Zello", MemberStatus.ONLINE, MemberRole.ZELLO, isLocal = false),
        )
        val known = listOf(
            KnownMember("กู้ภัย 2"),
            KnownMember("unit-1"),
            KnownMember("สมชาย"),
            KnownMember("boss"),
        )
        val rows = AdminRoster.merge(live, known, "boss")
        val thai = java.text.Collator.getInstance(java.util.Locale.forLanguageTag("th-TH"))
        val offline = listOf("กู้ภัย 2", "unit-1").sortedWith(thai)
        assertEquals(listOf("สมชาย") + offline, rows.map { it.callsign })
        assertEquals("ออนไลน์", rows[0].statusLabel)
        assertEquals("ออฟไลน์ / ปิดวิทยุ", rows[1].statusLabel)
        assertTrue(rows[0].online)
        assertFalse(rows[1].online)
        assertFalse(rows[2].online)
    }
}
