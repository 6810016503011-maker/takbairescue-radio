package th.takbairescue.radio

import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.core.ChatFcm
import th.takbairescue.radio.core.ChatModels
import th.takbairescue.radio.core.RemoteWake

class ChatTest {
    @Test fun `chat FCM never parses as a radio power command`() {
        val data = mapOf(
            "type" to "chat-message",
            "id" to "c1",
            "from" to "อาสา 1",
            "kind" to "text",
            "preview" to "ถึงจุดเกิดเหตุ",
            "ts" to "9",
        )
        val chat = ChatFcm.parse(data)!!
        assertEquals("c1", chat.id)
        assertEquals("อาสา 1", chat.from)
        assertNull(RemoteWake.parseFcm(data))
        assertNull(ChatFcm.parse(mapOf("type" to "radio-power", "enabled" to "true", "id" to "p-1")))
    }

    @Test fun `off-duty and muted members skip chat notifications`() {
        assertTrue(ChatFcm.shouldNotify(allowRemoteWake = true, chatMuted = false, session = "sess"))
        assertFalse(ChatFcm.shouldNotify(allowRemoteWake = false, chatMuted = false, session = "sess"))
        assertFalse(ChatFcm.shouldNotify(allowRemoteWake = true, chatMuted = true, session = "sess"))
        assertFalse(ChatFcm.shouldNotify(allowRemoteWake = true, chatMuted = false, session = ""))
    }

    @Test fun `unread badge hides at zero and caps at 99 plus`() {
        assertNull(ChatModels.unreadLabel(0))
        assertEquals("21", ChatModels.unreadLabel(21))
        assertEquals("99+", ChatModels.unreadLabel(120))
        assertEquals("https://maps.google.com/?q=6.2592,102.0546", ChatModels.mapsUrl(6.2592, 102.0546))
    }

    @Test fun `voice chat messages parse duration and expiry`() {
        val json = org.json.JSONObject()
            .put("id", "c-voice")
            .put("kind", "voice")
            .put("from", "ตากใบ 01")
            .put("at", 9)
            .put("voiceId", "v1")
            .put("durationSec", 8)
            .put("expiresAt", System.currentTimeMillis() + 86_400_000)
        val message = ChatModels.parseMessage(json)!!
        assertEquals("voice", message.kind)
        assertEquals("v1", message.voiceId)
        assertEquals(8.0, message.durationSec!!, 0.01)
        assertFalse(message.voiceExpired)
    }
}
