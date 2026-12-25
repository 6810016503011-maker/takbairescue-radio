package th.takbairescue.radio.radio

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** Low-bitrate AAC clip for group-chat replay. Failures never interrupt LiveKit PTT. */
class PttVoiceRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var startedAt = 0L

    fun start() {
        stopQuietly()
        val out = File(context.cacheDir, "ptt-voice-${System.currentTimeMillis()}.m4a")
        val rec = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }
        try {
            rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            rec.setAudioEncodingBitRate(24_000)
            rec.setAudioSamplingRate(16_000)
            rec.setOutputFile(out.absolutePath)
            rec.setMaxDuration(60_000)
            rec.prepare()
            rec.start()
            recorder = rec
            file = out
            startedAt = System.currentTimeMillis()
        } catch (_: Exception) {
            runCatching { rec.release() }
            out.delete()
            recorder = null
            file = null
        }
    }

    suspend fun finishAndUpload(token: String): Boolean = withContext(Dispatchers.IO) {
        val durationMs = System.currentTimeMillis() - startedAt
        val out = file
        stopQuietly()
        if (token.isEmpty() || out == null || !out.exists() || durationMs < 1_000) {
            out?.delete()
            return@withContext false
        }
        val bytes = runCatching { out.readBytes() }.getOrNull()
        out.delete()
        if (bytes == null || bytes.size < 16 || bytes.size > 512 * 1024) return@withContext false
        val dataUrl = "data:audio/mp4;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        val durationSec = (durationMs / 1000.0).coerceIn(1.0, 60.0)
        RadioController.api().postChatVoice(token, dataUrl, durationSec) is th.takbairescue.radio.net.ApiResult.Ok
    }

    private fun stopQuietly() {
        val rec = recorder
        recorder = null
        if (rec != null) {
            runCatching { rec.stop() }
            runCatching { rec.release() }
        }
    }
}
