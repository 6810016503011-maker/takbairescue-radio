package th.takbairescue.radio.radio

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AutomaticGainControl
import android.os.Process
import android.util.Log
import th.takbairescue.radio.core.VoxLevel

/**
 * Listens to the mic while "เปิดพูดอัตโนมัติ" (VOX) is on and nothing is being sent, like the web's
 * separate getUserMedia analyser. It is stopped before VOX keys the radio so the transmit path
 * (WebRTC or the backup WebSocket capture) owns the mic; while sending, the level comes from
 * that path instead (same [VoxLevel]).
 *
 * 1.0.17: uses the VOICE_COMMUNICATION source (the same one WebRTC and the backup channel use,
 * with the phone's auto-gain where it has one) and falls back to MIC.
 */
class VoxMonitor(private val meter: VoxLevel) {
    @Volatile private var running = false
    private var thread: Thread? = null
    /** Samples read since start; 0 for a while means the mic is held by something else. */
    @Volatile var samplesRead = 0L
        private set
    @Volatile var nonZeroSeen = false
        private set
    @Volatile var startedAt = 0L
        private set

    val isRunning: Boolean get() = running

    @SuppressLint("MissingPermission")
    private fun open(source: Int, rate: Int): AudioRecord? {
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return null
        val rec = try {
            AudioRecord(source, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate / 5 * 2))
        } catch (e: Exception) { Log.w(TAG, "AudioRecord($source)", e); return null }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return null }
        try { rec.startRecording() } catch (e: Exception) { Log.w(TAG, "startRecording($source)", e); rec.release(); return null }
        if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) { runCatching { rec.stop() }; rec.release(); return null }
        return rec
    }

    fun start(): Boolean {
        if (running) return true
        val rate = 16000
        val rec = open(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate)
            ?: open(MediaRecorder.AudioSource.MIC, rate)
            ?: return false
        val agc = runCatching {
            if (AutomaticGainControl.isAvailable()) AutomaticGainControl.create(rec.audioSessionId)?.also { it.enabled = true } else null
        }.getOrNull()
        meter.restartFilter()
        samplesRead = 0L; nonZeroSeen = false; startedAt = System.currentTimeMillis()
        running = true
        thread = Thread({
            runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) }
            val buf = ShortArray(rate / 50) // 20 ms
            try {
                while (running) {
                    val n = rec.read(buf, 0, buf.size)
                    if (n < 0) { Log.w(TAG, "read error $n"); break }
                    if (n == 0) continue
                    samplesRead += n
                    if (!nonZeroSeen) for (i in 0 until n) if (buf[i].toInt() != 0) { nonZeroSeen = true; break }
                    meter.push(buf, n, rate)
                }
            } catch (e: Exception) {
                Log.w(TAG, "capture", e)
            } finally {
                runCatching { agc?.release() }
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
    }

    companion object { private const val TAG = "VoxMonitor" }
}
