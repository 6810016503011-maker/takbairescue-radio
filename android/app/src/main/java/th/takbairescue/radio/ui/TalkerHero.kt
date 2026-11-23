package th.takbairescue.radio.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import th.takbairescue.radio.R
import th.takbairescue.radio.core.MemberRole
import th.takbairescue.radio.core.channelCopy
import th.takbairescue.radio.radio.ProfileStore
import th.takbairescue.radio.radio.RadioUiState
import java.net.URL

@Composable
fun TalkerHero(ui: RadioUiState, onChannels: () -> Unit) {
    val liveId = if (ui.transmitting) ui.callsign else ui.activeSpeaker
    var started by remember { mutableStateOf<Long?>(null) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    val profiles by ProfileStore.profiles.collectAsState()

    LaunchedEffect(liveId) {
        started = if (liveId != null) System.currentTimeMillis() else null
        if (liveId == null) return@LaunchedEffect
        while (true) {
            now = System.currentTimeMillis()
            delay(250)
        }
    }

    val talking = liveId != null
    val member = ui.members.find { it.identity == liveId }
    val zello = liveId != null && isZelloTalker(liveId, member?.role)
    val profile = liveId?.let { ProfileStore.get(it) ?: profiles[it] }
    val callsign = when {
        liveId == null -> ""
        zello -> liveId.removePrefix("zello:").removePrefix("Zello:")
        !profile?.callsign.isNullOrBlank() -> profile!!.callsign
        else -> liveId
    }
    val photoUrl = if (talking && !zello && profile != null && profile.photoVersion > 0) {
        ProfileStore.photoUrl(profile.identity, profile.photoVersion)
    } else null
    val channelName = channelCopy(ui.channel).detail
    val linked = ui.linkUp
    val count = ui.members.size
    val clock = if (talking && started != null) formatTxClock(now - started!!) else ""

    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).background(Color(0xFF111111))
            .padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(contentAlignment = Alignment.BottomEnd) {
            if (!talking) {
                Image(
                    painterResource(R.drawable.logo_shield),
                    contentDescription = null,
                    modifier = Modifier.height(44.dp).aspectRatio(0.6606f),
                    contentScale = ContentScale.Fit,
                )
            } else {
                Box(Modifier.size(40.dp).clip(CircleShape).background(Color(0xFF2A2A2A)), contentAlignment = Alignment.Center) {
                    RemoteOrInitials(photoUrl, if (zello) "Z" else initialsOf(callsign))
                }
            }
            Box(
                Modifier.align(Alignment.BottomEnd).offset(x = 2.dp, y = 1.dp).size(11.dp)
                    .clip(CircleShape).background(Color.White).padding(1.5.dp),
            ) {
                Box(Modifier.fillMaxHeight().fillMaxWidth().clip(CircleShape).background(Color(0xFF22C55E)))
            }
        }
        Column(Modifier.weight(1f).padding(start = 12.dp, end = 8.dp)) {
            Text(
                if (talking) callsign else channelName,
                color = Color.White,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.ExtraBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                if (talking) channelName else if (!linked) "ยังไม่เชื่อมต่อ" else "เชื่อมต่อแล้ว $count คน",
                color = Color.White.copy(alpha = 0.62f),
                fontSize = 12.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (clock.isNotEmpty()) {
            Text(clock, color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
        }
        Icon(
            Icons.Default.ChevronRight,
            "ดูช่องสื่อสาร",
            Modifier.size(40.dp).clickable(onClick = onChannels).padding(8.dp),
            tint = Color.White.copy(alpha = 0.85f),
        )
    }
}

@Composable
private fun RemoteOrInitials(url: String?, initials: String) {
    var bitmap by remember(url) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(url) {
        bitmap = null
        if (url.isNullOrEmpty()) return@LaunchedEffect
        bitmap = withContext(Dispatchers.IO) {
            runCatching { URL(url).openStream().use { BitmapFactory.decodeStream(it)?.asImageBitmap() } }.getOrNull()
        }
    }
    if (bitmap != null) {
        Image(bitmap!!, null, Modifier.size(40.dp), contentScale = ContentScale.Crop)
    } else {
        Text(initials, color = Color(0xFFF4F1E8), fontWeight = FontWeight.ExtraBold, fontSize = 14.sp)
    }
}

private fun isZelloTalker(identity: String, role: MemberRole?): Boolean {
    if (role == MemberRole.ZELLO) return true
    val lower = identity.lowercase()
    return lower == "zello" || lower.startsWith("zello:")
}

private fun initialsOf(value: String): String {
    val parts = value.trim().split(Regex("[\\s._-]+")).filter { it.isNotEmpty() }
    val letters = (parts.getOrNull(0)?.firstOrNull()?.toString() ?: "") +
        (parts.getOrNull(1)?.firstOrNull()?.toString() ?: "")
    return (letters.ifEmpty { value.take(2) }.ifEmpty { "?" }).uppercase()
}

private fun formatTxClock(ms: Long): String {
    val total = (ms / 1000L).coerceAtLeast(0)
    return "%02d:%02d".format(total / 60, total % 60)
}
