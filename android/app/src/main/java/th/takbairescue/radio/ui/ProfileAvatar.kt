package th.takbairescue.radio.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import th.takbairescue.radio.radio.ProfileStore
import th.takbairescue.radio.radio.PublicProfile

@Composable
fun ProfileAvatar(
    identity: String?,
    photoVersion: Int = 0,
    initials: String,
    modifier: Modifier = Modifier.size(40.dp),
    previewDataUrl: String? = null,
    fontSize: TextUnit = 14.sp,
    tint: Color = Color(0xFFF4F1E8),
    background: Color = Color(0xFF2A2A2A),
) {
    var bitmap by remember(previewDataUrl, identity, photoVersion) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(previewDataUrl, identity, photoVersion) {
        bitmap = null
        if (!previewDataUrl.isNullOrEmpty()) {
            bitmap = ProfileStore.decodeDataUrl(previewDataUrl)?.asImageBitmap()
            if (bitmap != null) return@LaunchedEffect
        }
        if (identity.isNullOrEmpty() || photoVersion <= 0) return@LaunchedEffect
        bitmap = ProfileStore.loadPhoto(identity, photoVersion)?.asImageBitmap()
    }
    Box(modifier.clip(CircleShape).background(background), contentAlignment = Alignment.Center) {
        if (bitmap != null) {
            Image(bitmap!!, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Text(initials, color = tint, fontWeight = FontWeight.ExtraBold, fontSize = fontSize)
        }
    }
}

fun initialsOf(value: String): String {
    val parts = value.trim().split(Regex("[\\s._-]+")).filter { it.isNotEmpty() }
    val letters = (parts.getOrNull(0)?.firstOrNull()?.toString() ?: "") +
        (parts.getOrNull(1)?.firstOrNull()?.toString() ?: "")
    return (letters.ifEmpty { value.take(2) }.ifEmpty { "?" }).uppercase()
}

fun avatarInitials(profile: PublicProfile?, fallback: String, zello: Boolean = false): String {
    if (zello) return "Z"
    val label = profile?.callsign?.ifBlank { null } ?: fallback
    return initialsOf(label)
}
