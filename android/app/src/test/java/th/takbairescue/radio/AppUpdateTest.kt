package th.takbairescue.radio

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import th.takbairescue.radio.radio.AppUpdate

class AppUpdateTest {
    private val base = "https://takbairescue-radio.takbairescue.workers.dev"

    @Test fun `versionCode 17 is offered to both 1_0_14 and 1_0_15`() {
        val from14 = AppUpdate.offer(15, "1.0.14", 17, "TAKBAIRESCUEPOC-1.0.16.apk", "1.0.16", false, base, null)
        val from15 = AppUpdate.offer(16, "1.0.15", 17, "TAKBAIRESCUEPOC-1.0.16.apk", "1.0.16", false, base, null)
        assertEquals("1.0.16", from14?.version)
        assertEquals("1.0.16", from15?.version)
        assertEquals("$base/app/TAKBAIRESCUEPOC-1.0.16.apk", from14?.url)
        assertFalse(from14!!.mandatory)
    }

    @Test fun `same or older versionCode is not offered`() {
        assertNull(AppUpdate.offer(17, "1.0.16", 17, "TAKBAIRESCUEPOC-1.0.16.apk", "1.0.16", false, base, null))
        assertNull(AppUpdate.offer(17, "1.0.16", 16, "TAKBAIRESCUEPOC-1.0.15.apk", "1.0.15", false, base, null))
    }

    @Test fun `dismissed version stays hidden until dismiss is cleared`() {
        val hidden = AppUpdate.offer(15, "1.0.14", 17, "TAKBAIRESCUEPOC-1.0.16.apk", "1.0.16", true, base, "1.0.16")
        assertNull(hidden)
        val again = AppUpdate.offer(15, "1.0.14", 17, "TAKBAIRESCUEPOC-1.0.16.apk", "1.0.16", true, base, null)
        assertEquals("1.0.16", again?.version)
        assertTrue(again!!.mandatory)
    }

    @Test fun `dispatch poll JSON is enough to offer immediately`() {
        val body = JSONObject()
            .put("ok", true)
            .put("inbox", true)
            .put("latestVersionCode", 17)
            .put("latestVersion", "1.0.16")
            .put("latestApk", "TAKBAIRESCUEPOC-1.0.16.apk")
            .put("mandatory", false)
        val offer = AppUpdate.offerFrom(body, 15, "1.0.14", base, null)
        assertNotNull(offer)
        assertEquals("1.0.16", offer!!.version)
        assertEquals("$base/app/TAKBAIRESCUEPOC-1.0.16.apk", offer.url)
    }

    @Test fun `falls back to the APK filename when versionCode is missing`() {
        val newer = AppUpdate.offer(15, "1.0.14", 0, "TAKBAIRESCUEPOC-1.0.16.apk", null, false, base, null)
        assertEquals("1.0.16", newer?.version)
        val same = AppUpdate.offer(15, "1.0.14", 0, "TAKBAIRESCUEPOC-1.0.14.apk", null, false, base, null)
        assertNull(same)
    }
}
