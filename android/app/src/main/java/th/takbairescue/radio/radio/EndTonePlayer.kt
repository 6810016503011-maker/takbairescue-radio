package th.takbairescue.radio.radio

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import th.takbairescue.radio.R

/** Plays the same end-of-transmission tone as the web (public/end-tone.mp3). */
class EndTonePlayer(context: Context) {
    private val pool = SoundPool.Builder().setMaxStreams(2).setAudioAttributes(
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
    ).build()
    private val id = pool.load(context, R.raw.end_tone, 1)
    fun play() { pool.play(id, 1f, 1f, 1, 0, 1f) }
}
