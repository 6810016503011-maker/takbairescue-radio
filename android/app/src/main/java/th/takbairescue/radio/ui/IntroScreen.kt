package th.takbairescue.radio.ui

import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay
import th.takbairescue.radio.R

/**
 * Cold-launch intro video (res/raw/intro.mp4), platform VideoView only, center-cropped on black
 * (the clip's own backdrop is near-black). Tap skips; completion, error or a 12 s cap continue.
 */
@Composable
fun IntroScreen(onDone: () -> Unit) {
    val done by rememberUpdatedState(onDone)
    val finished = remember { booleanArrayOf(false) }
    val finish = { if (!finished[0]) { finished[0] = true; done() } }
    LaunchedEffect(Unit) { delay(12_000); finish() }
    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .clickable(remember { MutableInteractionSource() }, indication = null) { finish() },
    ) {
        AndroidView(
            factory = { ctx ->
                val frame = FrameLayout(ctx).apply { setBackgroundColor(android.graphics.Color.BLACK) }
                val video = VideoView(ctx)
                frame.addView(video, FrameLayout.LayoutParams(1, 1, Gravity.CENTER))
                if (Build.VERSION.SDK_INT >= 26) video.setAudioFocusRequest(AudioManager.AUDIOFOCUS_NONE) // never steal focus from the radio
                video.setOnPreparedListener { mp: MediaPlayer ->
                    val vw = mp.videoWidth.coerceAtLeast(1); val vh = mp.videoHeight.coerceAtLeast(1)
                    val fw = frame.width.coerceAtLeast(1); val fh = frame.height.coerceAtLeast(1)
                    val scale = maxOf(fw.toFloat() / vw, fh.toFloat() / vh) // center-crop
                    video.layoutParams = FrameLayout.LayoutParams((vw * scale).toInt(), (vh * scale).toInt(), Gravity.CENTER)
                    mp.setOnInfoListener { _, _, _ -> false }
                    video.start()
                }
                video.setOnCompletionListener { finish() }
                video.setOnErrorListener { _, _, _ -> finish(); true }
                runCatching { video.setVideoURI(Uri.parse("android.resource://${ctx.packageName}/${R.raw.intro}")) }
                    .onFailure { finish() }
                frame
            },
            onRelease = { frame -> (frame.getChildAt(0) as? VideoView)?.stopPlayback() },
            modifier = Modifier.fillMaxSize(),
        )
        Text(
            "แตะเพื่อข้าม", color = Color.White.copy(alpha = 0.7f), fontSize = 13.sp,
            modifier = Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(20.dp),
        )
    }
}
