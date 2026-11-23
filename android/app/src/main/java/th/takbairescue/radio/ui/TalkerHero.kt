package th.takbairescue.radio.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import th.takbairescue.radio.core.MemberRole
import th.takbairescue.radio.radio.ProfileStore
import th.takbairescue.radio.radio.RadioUiState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

@Composable
fun TalkerHero(ui: RadioUiState) {
    val liveId = if (ui.transmitting) ui.callsign else ui.activeSpeaker
    var last by remember { mutableStateOf<Pair<String, Long>?>(null) }
    var started by remember { mutableStateOf<Long?>(null) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }

    LaunchedEffect(liveId) {
        if (liveId != null) {
            if (last?.first != liveId) started = System.currentTimeMillis()
            last = liveId to System.currentTimeMillis()
        } else {
            started = null
        }
    }
    LaunchedEffect(liveId) {
        if (liveId == null) return@LaunchedEffect
        while (true) {
            now = System.currentTimeMillis()
            delay(250)
        }
    }

    val shown = liveId ?: last?.first
    val live = liveId != null
    val onDark = Color(0xFFF4F1E8)
    Column(
        Modifier
            .padding(top = 10.dp, bottom = 6.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Color(0xEB080C16))
            .border(1.dp, Color(0x66F0C14B), RoundedCornerShape(20.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (shown == null) {
            AvatarCircle(initials = "—", live = false, zello = false)
            Text("ยังไม่มีผู้พูด", fontSize = 14.sp, color = onDark.copy(alpha = 0.82f), modifier = Modifier.padding(top = 8.dp))
            return@Column
        }
        val member = ui.members.find { it.identity == shown }
        val zello = isZelloTalker(shown, member?.role)
        val profile = ProfileStore.get(shown)
        val callsign = when {
            zello -> shown.removePrefix("zello:").removePrefix("Zello:")
            !profile?.callsign.isNullOrBlank() -> profile!!.callsign
            else -> shown
        }
        val name = if (zello) "Zello" else profile?.displayName?.takeIf { it.isNotBlank() && it != callsign }
        AvatarCircle(initials = if (zello) "Z" else initialsOf(callsign), live = live, zello = zello)
        Text(callsign, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold, color = Color.White, textAlign = TextAlign.Center, lineHeight = 26.sp)
        if (!name.isNullOrBlank()) {
            Text(name, fontSize = 15.sp, color = onDark.copy(alpha = 0.88f), textAlign = TextAlign.Center)
        }
        if (live) {
            Box(
                Modifier.padding(top = 6.dp).background(Color(0xFFBE2323), RoundedCornerShape(50)).padding(horizontal = 12.dp, vertical = 3.dp),
            ) {
                Text("กำลังพูด", fontSize = 14.sp, fontWeight = FontWeight.ExtraBold, color = Color.White, letterSpacing = 0.6.sp)
            }
            val elapsed = started?.let { now - it } ?: 0L
            Text(
                formatTxClock(elapsed),
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                fontFamily = FontFamily.Monospace,
                color = Color(0xFFFFE08A),
            )
        } else {
            val whenText = last?.second?.let { bangkokHm(it) }.orEmpty()
            Text(
                "พูดล่าสุด $callsign เมื่อ $whenText",
                fontSize = 14.sp,
                color = onDark.copy(alpha = 0.82f),
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
}

@Composable
private fun AvatarCircle(initials: String, live: Boolean, zello: Boolean) {
    val pulse = rememberInfiniteTransition(label = "talker")
    val scale by pulse.animateFloat(
        0.96f, 1.14f,
        infiniteRepeatable(tween(1500, easing = LinearEasing), RepeatMode.Restart),
        label = "pulse",
    )
    Box(Modifier.size(118.dp), contentAlignment = Alignment.Center) {
        if (live) {
            Box(
                Modifier.size(110.dp).scale(scale)
                    .border(3.dp, Color(0xD9FF4D3A), CircleShape),
            )
        }
        Box(
            Modifier.size(92.dp).clip(CircleShape)
                .background(Color(0x47000000))
                .border(3.dp, Color.White.copy(alpha = 0.35f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(initials, fontSize = 28.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFFF4F1E8))
        }
        if (zello) {
            Box(
                Modifier.align(Alignment.BottomEnd).padding(6.dp)
                    .background(Color(0xFF2F6BFF), CircleShape)
                    .padding(horizontal = 7.dp, vertical = 2.dp),
            ) {
                Text("Zello", fontSize = 9.sp, fontWeight = FontWeight.ExtraBold, color = Color.White)
            }
        }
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

private fun bangkokHm(at: Long): String {
    val fmt = SimpleDateFormat("HH:mm", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("Asia/Bangkok")
    return fmt.format(Date(at))
}
