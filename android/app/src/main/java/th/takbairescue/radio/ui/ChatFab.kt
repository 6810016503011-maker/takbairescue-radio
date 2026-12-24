package th.takbairescue.radio.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChatBubble
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import th.takbairescue.radio.core.ChatModels

private val ChatDisc = Color(0xF02A2E36)
private val ChatRim = Color(0x61D2D8E0)
private val ChatBlue = Color(0xFF2F80FF)
private val ChatBadge = Color(0xFFFF5A4E)

@Composable
fun ChatFab(unread: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val badge = ChatModels.unreadLabel(unread)
    Box(
        modifier
            .semantics { contentDescription = if (badge != null) "เปิดแชท มีข้อความใหม่ $badge" else "เปิดแชท" }
            .size(64.dp)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(56.dp)
                .shadow(10.dp, CircleShape)
                .clip(CircleShape)
                .background(ChatDisc)
                .border(1.dp, ChatRim, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.ChatBubble, contentDescription = null, tint = ChatBlue, modifier = Modifier.size(28.dp))
        }
        if (badge != null) {
            Text(
                badge,
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = 2.dp, y = (-2).dp)
                    .clip(CircleShape)
                    .background(ChatBadge)
                    .padding(horizontal = 6.dp, vertical = 2.dp),
                color = Color.White,
                fontSize = 11.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        }
    }
}
