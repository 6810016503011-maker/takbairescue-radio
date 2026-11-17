package th.takbairescue.radio

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import th.takbairescue.radio.core.Vox

class VoxTest {
    private val t = Vox.threshold("medium")

    @Test fun opensAfterActivationAndClosesAfterQuiet() {
        var m = Vox.step(Vox.Moment(), 0, 0.2, t, canTransmit = true)
        assertFalse(m.transmitting)
        m = Vox.step(m, 150, 0.2, t, canTransmit = true); assertFalse(m.transmitting)
        m = Vox.step(m, 210, 0.2, t, canTransmit = true); assertTrue(m.transmitting)
        m = Vox.step(m, 400, 0.0, t, canTransmit = true); assertTrue(m.transmitting)
        m = Vox.step(m, 1100, 0.0, t, canTransmit = true); assertTrue(m.transmitting)
        m = Vox.step(m, 1201, 0.0, t, canTransmit = true); assertFalse(m.transmitting)
    }

    @Test fun shortNoiseDoesNotOpen() {
        var m = Vox.step(Vox.Moment(), 0, 0.2, t, canTransmit = true)
        m = Vox.step(m, 100, 0.0, t, canTransmit = true)
        m = Vox.step(m, 250, 0.2, t, canTransmit = true)
        assertFalse(m.transmitting)
    }

    @Test fun busyChannelResets() {
        val open = Vox.Moment(true, 0, null)
        assertFalse(Vox.step(open, 10, 0.5, t, canTransmit = false).transmitting)
    }

    @Test fun unknownSensitivityFallsBackToMedium() {
        assertTrue(Vox.threshold("x") == 0.06)
    }
}
