package th.takbairescue.radio

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import th.takbairescue.radio.core.Vox
import th.takbairescue.radio.core.VoxLevel
import kotlin.math.PI
import kotlin.math.sin
import kotlin.random.Random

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
        assertTrue(Vox.threshold("x") == Vox.threshold("medium"))
    }

    /** Vowel-like voice: 130 Hz pitch with harmonics shaped around 500/1500 Hz, syllables of 180 ms with 60 ms gaps. */
    private fun voice(rate: Int, ms: Int, rmsDbfs: Double): ShortArray {
        val n = rate * ms / 1000
        val out = DoubleArray(n)
        for (i in 0 until n) {
            val t = i.toDouble() / rate
            val inSyllable = ((t * 1000).toInt() % 240) < 180
            if (!inSyllable) continue
            var v = 0.0
            for (h in 1..25) {
                val f = 130.0 * h
                val a = (f - 500) / 250; val b = (f - 1500) / 400
                val w = 1.0 / (1 + a * a) + 0.5 / (1 + b * b)
                v += w * sin(2 * PI * f * t + h)
            }
            out[i] = v
        }
        val voiced = out.filter { it != 0.0 }
        val rms = kotlin.math.sqrt(voiced.sumOf { it * it } / voiced.size)
        val g = Math.pow(10.0, rmsDbfs / 20) / rms
        return ShortArray(n) { (out[it] * g * 32767).toInt().coerceIn(-32768, 32767).toShort() }
    }

    private fun noise(rate: Int, ms: Int, rmsDbfs: Double, rnd: Random = Random(1)): ShortArray {
        val amp = Math.pow(10.0, rmsDbfs / 20) * 32767 * 1.73
        return ShortArray(rate * ms / 1000) { ((rnd.nextDouble() * 2 - 1) * amp).toInt().toShort() }
    }

    /** Runs the controller loop shape: 20 ms mic chunks, a VOX tick every 60 ms. Returns (opened, closedAtMs). */
    private fun run(rate: Int, pcm: ShortArray, sens: String): Pair<Int, Long?> {
        val meter = VoxLevel()
        var m = Vox.Moment(); var opened = 0; var closedAt: Long? = null
        val chunk = rate / 50
        var t = 0L
        var i = 0
        while (i + chunk <= pcm.size) {
            meter.push(pcm.copyOfRange(i, i + chunk), chunk, rate, t)
            i += chunk; t += 20
            if (t % 60 != 0L) continue
            val was = m.transmitting
            m = Vox.step(m, t, meter.level, Vox.effectiveThreshold(sens, meter.noiseFloor), canTransmit = true)
            meter.adaptNoise = !m.transmitting
            if (m.transmitting && !was) opened++
            if (!m.transmitting && was) closedAt = t
        }
        return opened to closedAt
    }

    @Test fun normalPhoneSpeechOpensAtMedium() {
        for (rate in listOf(16000, 8000, 48000)) {
            val pcm = noise(rate, 1000, -60.0) + voice(rate, 2000, -30.0) + noise(rate, 2000, -60.0)
            val (opened, closedAt) = run(rate, pcm, "medium")
            assertTrue("rate $rate opened=$opened", opened == 1)
            // speech ends at 3000 ms: closes after the 800 ms hang (+ envelope release), not before
            assertTrue("rate $rate closedAt=$closedAt", closedAt != null && closedAt in 3700..4400)
        }
    }

    @Test fun quietSpeechOpensAtHigh() {
        val pcm = noise(16000, 1000, -65.0) + voice(16000, 2000, -36.0)
        assertTrue(run(16000, pcm, "high").first == 1)
    }

    @Test fun roomNoiseDoesNotOpen() {
        for (s in listOf("high", "medium", "low")) {
            assertTrue(s, run(16000, noise(16000, 6000, -42.0), s).first == 0)
        }
    }

    @Test fun oldPreEmphasisWasTooQuiet() {
        // 1.0.16 meter (x - 0.97 * prev) on the same -25 dBFS voice stays under the old 0.06 medium threshold.
        val pcm = voice(16000, 2000, -25.0)
        var prev = 0.0; var max = 0.0
        for (c in 0 until pcm.size / 320) {
            var tot = 0.0
            for (j in 0 until 320) { val x = pcm[c * 320 + j] / 32768.0; val hp = x - prev * 0.97; prev = x; tot += hp * hp }
            max = maxOf(max, kotlin.math.sqrt(tot / 320))
        }
        assertTrue("old max=$max", max < 0.06)
        assertTrue(run(16000, pcm, "medium").first == 1)
    }
}
