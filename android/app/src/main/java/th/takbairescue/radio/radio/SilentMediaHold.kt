package th.takbairescue.radio.radio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.util.Log

/**
 * Keeps a muted USAGE_MEDIA AudioTrack in the playing state so a mediaPlayback
 * foreground service is treated as actually playing, which stops Android 14+ / vivo
 * from killing an idle radio after a few minutes with the screen off.
 */
class SilentMediaHold(private val context: Context) {
    private var track: AudioTrack? = null
    private var session: MediaSession? = null

    fun start() {
        if (track != null) return
        runCatching {
            val created = MediaSession(context, "TAKBAIRESCUEPOC")
            created.setFlags(MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS)
            created.isActive = true
            created.setPlaybackState(
                PlaybackState.Builder()
                    .setState(PlaybackState.STATE_PLAYING, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                    .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE)
                    .build(),
            )
            session = created
        }.onFailure { Log.w(TAG, "media session", it) }
        runCatching {
            val min = AudioTrack.getMinBufferSize(8000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val bytes = maxOf(min, 3200)
            val created = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setSampleRate(8000)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .build(),
                )
                .setBufferSizeInBytes(bytes)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build()
            val silence = ByteArray(bytes)
            created.write(silence, 0, silence.size)
            val frames = (silence.size / 2).coerceAtLeast(2)
            created.setLoopPoints(0, frames, -1)
            created.setVolume(0f)
            created.play()
            track = created
        }.onFailure { Log.w(TAG, "silent track", it) }
    }

    fun token(): MediaSession.Token? = session?.sessionToken

    fun stop() {
        runCatching { track?.pause() }
        runCatching { track?.stop() }
        runCatching { track?.release() }
        track = null
        runCatching { session?.isActive = false }
        runCatching { session?.release() }
        session = null
    }

    companion object { private const val TAG = "SilentMediaHold" }
}
