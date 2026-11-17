package th.takbairescue.radio.radio

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Log
import kotlin.math.sqrt

/**
 * Listens to the mic while "เปิดพูดอัตโนมัติ" (VOX) is on and nothing is being sent, like the web's
 * separate getUserMedia analyser. It is stopped before VOX keys the radio so WebRTC owns the mic
 * while transmitting (the level then comes from the LiveKit track sink instead).
 */
class VoxMonitor {
    @Volatile var level = 0.0
        private set
    @Volatile private var running = false
    private var thread: Thread? = null

    val isRunning: Boolean get() = running

    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        if (running) return true
        val rate = 16000
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return false
        val rec = try {
            AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate / 5 * 2))
        } catch (e: Exception) { Log.w(TAG, "AudioRecord", e); return false }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return false }
        try { rec.startRecording() } catch (e: Exception) { Log.w(TAG, "startRecording", e); rec.release(); return false }
        running = true
        thread = Thread({
            val buf = ShortArray(rate / 50) // 20 ms
            var prev = 0.0
            try {
                while (running) {
                    val n = rec.read(buf, 0, buf.size)
                    if (n <= 0) { if (n < 0) break else continue }
                    var total = 0.0
                    for (i in 0 until n) {
                        // light high-pass (keeps hum / handling noise from opening VOX)
                        val x = buf[i] / 32768.0
                        val hp = x - prev * 0.97; prev = x
                        total += hp * hp
                    }
                    level = sqrt(total / n)
                }
            } finally {
                level = 0.0
                runCatching { rec.stop() }
                rec.release()
                running = false
            }
        }, "vox-monitor").apply { isDaemon = true; start() }
        return true
    }

    fun stop() {
        running = false
        thread?.let { runCatching { it.join(300) } }
        thread = null
        level = 0.0
    }

    companion object { private const val TAG = "VoxMonitor" }
}
