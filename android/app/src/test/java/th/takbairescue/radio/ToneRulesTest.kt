package th.takbairescue.radio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import th.takbairescue.radio.core.ToneRules

class ToneRulesTest {
    @Test fun acceptsShortAudio() {
        assertNull(ToneRules.fileProblem("beep.mp3", "audio/mpeg", 3806, 235))
        assertNull(ToneRules.fileProblem("x.m4a", null, 50_000, 2_900))
    }

    @Test fun rejectsBadFiles() {
        assertNotNull(ToneRules.fileProblem("a.pdf", "application/pdf", 100, 200))
        assertNotNull(ToneRules.fileProblem("a.mp3", "audio/mpeg", ToneRules.MAX_BYTES + 1, 200))
        assertNotNull(ToneRules.fileProblem("a.mp3", "audio/mpeg", 100, 3_500))
        assertNotNull(ToneRules.fileProblem("a.mp3", "audio/mpeg", 100, null))
        assertNotNull(ToneRules.fileProblem("a.mp3", "audio/mpeg", 0, 200))
    }

    @Test fun startToneNeverWaitsMoreThanOneSecond() {
        assertEquals(235, ToneRules.startWaitMs(235))
        assertEquals(1_000, ToneRules.startWaitMs(2_800))
        assertEquals(0, ToneRules.startWaitMs(null))
    }
}
