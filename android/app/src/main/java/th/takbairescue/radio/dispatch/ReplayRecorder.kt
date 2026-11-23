package th.takbairescue.radio.dispatch

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

/** On-device, in-memory RX replay. Never transmits. Pauses when live audio arrives. */
object ReplayRecorder {
    data class Clip(
        val id: String,
        val speaker: String,
        val startedAt: Long,
        val durationMs: Int,
        val sampleRate: Int,
        val pcm: ShortArray,
    )

    private const val MAX_CLIPS = 10
    private const val MAX_MS = 10 * 60 * 1000

    private val _clips = MutableStateFlow<List<Clip>>(emptyList())
    val clips: StateFlow<List<Clip>> = _clips
    private val _playing = MutableStateFlow<String?>(null)
    val playing: StateFlow<String?> = _playing

    private var openSpeaker: String? = null
    private var openStarted = 0L
    private var openRate = 16_000
    private val openPcm = ArrayList<Short>()
    private var track: AudioTrack? = null
    private var pendingSpeaker: String? = null

    @Synchronized fun start(speaker: String, sampleRate: Int = 16_000) {
        val name = speaker.ifBlank { "ไม่ทราบชื่อ" }
        val rate = if (sampleRate > 0) sampleRate else 16_000
        pendingSpeaker = name
        if (openSpeaker != null) {
            if (openSpeaker == name || openSpeaker == "ไม่ทราบชื่อ" || name == "ไม่ทราบชื่อ") {
                if (name != "ไม่ทราบชื่อ") openSpeaker = name
                if (rate > 0) openRate = rate
                return
            }
            end()
        }
        openSpeaker = name
        openStarted = System.currentTimeMillis()
        openRate = rate
        openPcm.clear()
    }

    @Synchronized fun pushPcm16(samples: ShortArray, sampleRate: Int = openRate) {
        if (samples.isEmpty()) return
        if (openSpeaker == null) start(pendingSpeaker ?: "ไม่ทราบชื่อ", if (sampleRate > 0) sampleRate else 8000)
        if (openSpeaker == null) return
        if (sampleRate > 0) openRate = sampleRate
        for (s in samples) openPcm.add(s)
    }

    @Synchronized fun pushFromByteBuffer(data: ByteBuffer, frames: Int, channels: Int, sampleRate: Int) {
        if (openSpeaker == null || frames <= 0) return
        val saved = data.position()
        try {
            val ch = channels.coerceAtLeast(1)
            val count = frames * ch
            val samples = ShortArray(frames)
            if (data.order() != ByteOrder.nativeOrder()) data.order(ByteOrder.nativeOrder())
            var i = 0
            var n = 0
            while (i < count && data.remaining() >= 2) {
                val v = data.short
                if (i % ch == 0) {
                    samples[n] = v
                    n += 1
                }
                i += 1
            }
            if (n > 0) pushPcm16(if (n == samples.size) samples else samples.copyOf(n), sampleRate)
        } finally {
            data.position(saved)
        }
    }

    @Synchronized fun end() {
        val speaker = openSpeaker ?: return
        openSpeaker = null
        val rate = openRate
        if (openPcm.size < (rate * 0.25).toInt()) { openPcm.clear(); return }
        val pcm = ShortArray(openPcm.size)
        for (i in openPcm.indices) pcm[i] = openPcm[i]
        openPcm.clear()
        val duration = ((pcm.size * 1000L) / rate).toInt()
        val clip = Clip("r-${UUID.randomUUID()}", speaker, openStarted, duration, rate, pcm)
        val next = (listOf(clip) + _clips.value).toMutableList()
        while (next.size > MAX_CLIPS) next.removeAt(next.lastIndex)
        var total = next.sumOf { it.durationMs }
        while (next.size > 1 && total > MAX_MS) {
            total -= next.removeAt(next.lastIndex).durationMs
        }
        _clips.value = next
    }

    fun notifyLiveReceive(active: Boolean) {
        if (active) stopPlayback()
    }

    fun playLatest() {
        _clips.value.firstOrNull()?.let { play(it.id) }
    }

    fun play(id: String) {
        val clip = _clips.value.firstOrNull { it.id == id } ?: return
        stopPlayback()
        val min = AudioTrack.getMinBufferSize(clip.sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val bytes = clip.pcm.size * 2
        val staticOk = bytes <= 256 * 1024 && min > 0
        val track = AudioTrack(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
            AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(clip.sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build(),
            if (staticOk) maxOf(min, bytes) else maxOf(min, 3200),
            if (staticOk) AudioTrack.MODE_STATIC else AudioTrack.MODE_STREAM,
            AudioManager.AUDIO_SESSION_ID_GENERATE,
        )
        this.track = track
        _playing.value = id
        Thread({
            try {
                if (staticOk) {
                    track.write(clip.pcm, 0, clip.pcm.size)
                    track.play()
                    val ms = (clip.durationMs + 80).coerceAtLeast(50)
                    Thread.sleep(ms.toLong())
                    track.stop()
                } else {
                    track.play()
                    var off = 0
                    while (off < clip.pcm.size && _playing.value == id) {
                        val n = minOf(1024, clip.pcm.size - off)
                        val w = track.write(clip.pcm, off, n)
                        if (w <= 0) break
                        off += w
                    }
                    track.stop()
                }
            } catch (_: Exception) {
            } finally {
                runCatching { track.release() }
                if (_playing.value == id) _playing.value = null
                if (this.track === track) this.track = null
            }
        }, "replay-play").start()
    }

    fun stopPlayback() {
        val current = track
        track = null
        _playing.value = null
        if (current != null) {
            runCatching { current.pause() }
            runCatching { current.stop() }
            runCatching { current.release() }
        }
    }

    fun formatDuration(ms: Int): String {
        val total = (ms / 1000).coerceAtLeast(0)
        return "${total / 60}:${(total % 60).toString().padStart(2, '0')}"
    }
}
