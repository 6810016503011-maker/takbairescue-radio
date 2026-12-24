package th.takbairescue.radio

import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.core.*
import th.takbairescue.radio.net.RadioApi
import th.takbairescue.radio.ptt.HardwareInputs

class CodecAndParsingTest {
    @Test fun `eot round trip and web format`() {
        val e = EndOfTransmission("unit-1", "unit-1-abc-xyz")
        assertEquals("""{"t":"eot","i":"unit-1","id":"unit-1-abc-xyz"}""".length, String(Eot.encode(e)).length)
        assertEquals(e, Eot.decode(Eot.encode(e)))
        assertEquals(e, Eot.decode("""{"t":"eot","i":"unit-1","id":"unit-1-abc-xyz"}""".toByteArray()))
        assertNull(Eot.decode("""{"t":"x","i":"a","id":"b"}""".toByteArray()))
        assertNull(Eot.decode("""{"t":"eot","i":"","id":"b"}""".toByteArray()))
        assertNull(Eot.decode("garbage".toByteArray()))
        assertTrue(Eot.newTransmission("u", 1000).transmissionId.startsWith("u-rs-"))
    }

    @Test fun `mulaw matches G711 and frame layout`() {
        assertEquals(0xFF, MuLaw.linearToMulaw(0))
        assertEquals(0, MuLaw.mulawToLinear(0xFF))
        for (s in listOf(-32000, -1000, -10, 10, 1000, 32000)) {
            val back = MuLaw.mulawToLinear(MuLaw.linearToMulaw(s))
            assertTrue("$s -> $back", kotlin.math.abs(back - s) <= kotlin.math.max(16, kotlin.math.abs(s) / 16))
        }
        val pcm = ShortArray(160) { (it * 100).toShort() }
        val frame = MuLaw.encodeFrame(0x01020304, 0xA0B0C0D0, pcm)
        assertEquals(168, frame.size)
        assertEquals(listOf(1, 2, 3, 4), frame.take(4).map { it.toInt() })
        assertEquals(0xA0, frame[4].toInt() and 255)
        assertEquals(160, MuLaw.decodeFrame(frame)!!.size)
        assertNull(MuLaw.decodeFrame(ByteArray(100)))
    }

    @Test fun `meter scale and colours same as web`() {
        assertEquals(0.0, LevelMeter.rmsToDisplay(0.001), 0.0)
        assertEquals(1.0, LevelMeter.rmsToDisplay(1.0), 1e-9)
        assertEquals(0.5, LevelMeter.rmsToDisplay(0.001 * 31.6227766), 1e-3)
        assertEquals(listOf("GREEN", "GREEN", "GREEN", "GREEN", "GREEN", "YELLOW", "YELLOW", "ORANGE", "ORANGE", "RED"),
            (0 until 10).map { LevelMeter.segmentColor(it).name })
        assertEquals(0, LevelMeter.litSegments(0.0)); assertEquals(10, LevelMeter.litSegments(1.2)); assertEquals(5, LevelMeter.litSegments(0.5))
        assertEquals(0.8, LevelMeter.smoothLevel(0.2, 0.8), 0.0)
        assertEquals(0.82, LevelMeter.smoothLevel(1.0, 0.0), 1e-9)
        assertEquals(0.0, LevelMeter.smoothLevel(0.01, 0.0), 0.0)
        val shorts = ShortArray(100) { 16384 }
        assertEquals(0.5, LevelMeter.rmsShorts(shorts), 1e-6)
    }

    @Test fun `member roles same as web`() {
        assertEquals(MemberRole.ADMIN, memberRoleOf("a", null, mapOf("radioAdmin" to "1", "radioRole" to "priority")))
        assertEquals(MemberRole.ZELLO, memberRoleOf("Zello", "Zello", emptyMap()))
        assertEquals(MemberRole.USER, memberRoleOf("Zello", "Zello", mapOf("radioRole" to "regular")))
        assertEquals(MemberRole.USER, memberRoleOf("unit", null, mapOf("radioAdmin" to "0")))
        assertEquals("แอดมิน", MemberRole.ADMIN.label); assertEquals("ผู้ใช้ทั่วไป", MemberRole.USER.label)
    }

    @Test fun `callsign rule same as web`() {
        assertEquals("กู้ภัย 1", normalizeCallsign("  กู้ภัย   1 "))
        assertEquals("unit_2.a-b", normalizeCallsign("unit_2.a-b"))
        assertNull(normalizeCallsign("-bad"))
        assertNull(normalizeCallsign("x".repeat(33)))
        assertNull(normalizeCallsign("a/b"))
    }

    @Test fun `server control packets`() {
        val off = RadioApi.parseControlPacket("""{"t":"power","on":false,"id":"c1","at":5}""".toByteArray())!!
        assertFalse(off.on); assertEquals("c1", off.id)
        assertNull(RadioApi.parseControlPacket("""{"t":"eot","i":"a","id":"b"}""".toByteArray()))
        assertNull(RadioApi.parseControlPacket("""{"t":"power","id":"c1"}""".toByteArray()))
        assertNull(RadioApi.parseControl(org.json.JSONObject("""{"power":"maybe","id":"x"}""")))
        assertTrue(RadioApi.parseControl(org.json.JSONObject("""{"power":"on","id":"x","at":1}"""))!!.on)
        val backup = RadioApi.parseControlPacket("""{"type":"power","t":"power","on":true,"id":"p2","at":9}""".toByteArray())!!
        assertTrue(backup.on); assertEquals("p2", backup.id)
    }

    @Test fun `zello status text`() {
        val s = ZelloBridgeStatus.parse("""{"ok":true,"connected":true,"busy":true,"speaker":"Somchai","channel":"ch","livekit":"connected","zello":"online","floor":"zello"}""")
        assertEquals("ช่องไม่ว่าง · Somchai กำลังพูด", zelloStatusText(s, true))
        assertEquals("พร้อมเชื่อม Zello · ch", zelloStatusText(s.copy(busy = false), true))
        assertEquals("สะพานยังไม่ต่อ Zello", zelloStatusText(s.copy(zello = "offline"), true))
        assertEquals("ยังไม่ได้ตั้งค่า", zelloStatusText(s, false))
    }

    @Test fun `side key and hfp direction parsing`() {
        assertEquals(true, HardwareInputs.actionDirection("android.intent.action.PTT.down"))
        assertEquals(false, HardwareInputs.actionDirection("com.zello.ptt.up"))
        assertEquals(true, HardwareInputs.actionDirection("com.sonim.intent.action.PTT_KEY_DOWN"))
        assertEquals(false, HardwareInputs.actionDirection("android.intent.action.PTT_UP"))
        assertNull(HardwareInputs.actionDirection("com.kyocera.android.intent.action.PTT_BUTTON"))
        assertNull(HardwareInputs.actionDirection("com.zello.ptt.toggle"))
        assertEquals(true, HardwareInputs.hfpDirection("+XEVENT", "TALK,1"))
        assertEquals(false, HardwareInputs.hfpDirection("+XEVENT", "TALK,0"))
        assertNull(HardwareInputs.hfpDirection("+XEVENT", "BATTERY,3"))
    }
}
