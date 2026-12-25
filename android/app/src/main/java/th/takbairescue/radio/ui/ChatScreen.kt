package th.takbairescue.radio.ui

import android.Manifest
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.Photo
import androidx.compose.material.icons.filled.Send
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.core.ChatMessage
import th.takbairescue.radio.core.ChatModels
import th.takbairescue.radio.dispatch.PttLocation
import th.takbairescue.radio.radio.ChatPhoto
import th.takbairescue.radio.radio.ChatStore
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioUiState
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun ChatScreen(ui: RadioUiState, activity: MainActivity, onBack: () -> Unit) {
    val chat by ChatStore.ui.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var text by remember { mutableStateOf("") }
    var status by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<Bitmap?>(null) }
    var cameraUri by remember { mutableStateOf<Uri?>(null) }
    val location = remember { PttLocation(ctx) }

    DisposableEffect(Unit) {
        ChatStore.setWatching(true)
        onDispose { ChatStore.setWatching(false) }
    }

    fun decode(uri: Uri): Bitmap? = runCatching {
        if (Build.VERSION.SDK_INT >= 28) ImageDecoder.decodeBitmap(ImageDecoder.createSource(ctx.contentResolver, uri))
        else {
            @Suppress("DEPRECATION")
            MediaStore.Images.Media.getBitmap(ctx.contentResolver, uri)
        }
    }.getOrNull()

    fun sendBitmap(bitmap: Bitmap?) {
        if (bitmap == null) {
            status = "อ่านรูปไม่สำเร็จ"
            return
        }
        busy = true
        status = "กำลังย่อรูปหน้างาน…"
        scope.launch {
            val data = withContext(Dispatchers.Default) { ChatPhoto.compressJpeg(bitmap) }
            status = ChatStore.sendPhoto(data)
            busy = false
        }
    }

    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) sendBitmap(decode(uri))
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = cameraUri
        if (ok && uri != null) sendBitmap(decode(uri))
    }

    fun openCamera() {
        val granted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            activity.requestPermission(Manifest.permission.CAMERA) { openCamera() }
            return
        }
        val dir = File(ctx.cacheDir, "chat").apply { mkdirs() }
        val file = File(dir, "scene-${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".update", file)
        cameraUri = uri
        camera.launch(uri)
    }

    fun sendGps() {
        if (!location.permitted()) {
            activity.requestPermission(Manifest.permission.ACCESS_FINE_LOCATION) { sendGps() }
            status = "ต้องอนุญาตตำแหน่งก่อนส่งพิกัด"
            return
        }
        busy = true
        status = "กำลังอ่านพิกัด GPS…"
        val fix = location.peek()
        if (fix == null) {
            busy = false
            status = "ยังอ่านพิกัดไม่ได้ กรุณาเปิด GPS แล้วลองใหม่"
            return
        }
        scope.launch {
            status = ChatStore.sendLocation(fix.lat, fix.lng, null)
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().background(WebBackground)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "กลับวิทยุ", tint = WebForeground) }
            Column(Modifier.weight(1f)) {
                Text("แชทกลุ่ม", fontWeight = FontWeight.Bold, fontSize = 18.sp, color = WebForeground)
                Text("วิทยุยังเปิดฟังอยู่", fontSize = 12.sp, color = WebMutedFg)
            }
            if (ui.admin) {
                TextButton({
                    scope.launch { status = ChatStore.setAiMuted(!chat.aiMuted) }
                }) { Text(if (chat.aiMuted) "เปิด @AI" else "ปิด @AI", color = WebGold, fontSize = 12.sp) }
            }
        }
        HorizontalDivider(color = WebBorder)
        chat.pinnedId?.let { pin ->
            chat.messages.firstOrNull { it.id == pin }?.let { item ->
                Text(
                    "ปักหมุด · ${item.from}: ${summary(item)}",
                    Modifier.fillMaxWidth().background(WebGold.copy(alpha = 0.15f)).padding(12.dp),
                    color = WebForeground,
                    fontSize = 13.sp,
                )
            }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(12.dp)) {
            if (chat.messages.isEmpty()) {
                Text("ยังไม่มีข้อความ ส่งพิกัดหรือรูปหน้างานให้ทีมได้ทันที", color = WebMutedFg, fontSize = 14.sp)
            }
            chat.messages.forEach { item ->
                ChatBubble(item, ui, onPreview = { preview = it })
            }
        }
        if (ui.admin) {
            TextButton({
                scope.launch { status = ChatStore.admin("clear") }
            }, Modifier.fillMaxWidth()) { Text("ล้างแชท", color = WebRed) }
        }
        (status ?: chat.error)?.let { Text(it, Modifier.padding(horizontal = 12.dp), color = WebRed, fontSize = 13.sp) }
        if (chat.aiThinking) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("TAKBAIRESCUE AI กำลังตอบ…", Modifier.weight(1f), color = WebMutedFg, fontSize = 13.sp)
                TextButton({ scope.launch { status = ChatStore.stopAi() } }) { Text("หยุด AI", color = WebRed) }
            }
        }
        val mentionQuery = ChatModels.mentionQuery(text)
        if (mentionQuery != null) {
            val choices = (listOf("AI") + chat.members.filter { it != ui.callsign })
                .filter { it.contains(mentionQuery, ignoreCase = true) }
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                choices.take(6).forEach { name ->
                    Text(
                        "@$name",
                        Modifier.clip(RoundedCornerShape(50)).background(WebGold.copy(alpha = 0.18f))
                            .clickable { text = ChatModels.insertMention(text, name) }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        color = WebForeground, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton({ sendGps() }, enabled = !busy) { Icon(Icons.Default.Map, "ส่งพิกัด", tint = WebGold) }
            IconButton({ gallery.launch("image/*") }, enabled = !busy) { Icon(Icons.Default.Photo, "ส่งรูปจากคลัง", tint = WebGold) }
            IconButton({ openCamera() }, enabled = !busy) { Icon(Icons.Default.CameraAlt, "ถ่ายรูปหน้างาน", tint = WebGold) }
            OutlinedTextField(
                text, { text = it.take(1000) }, Modifier.weight(1f),
                placeholder = { Text("พิมพ์ข้อความ…") }, singleLine = true,
            )
            IconButton({
                val value = text.trim()
                if (value.isEmpty()) return@IconButton
                busy = true
                scope.launch {
                    status = ChatStore.sendText(value)
                    if (status == null) text = ""
                    busy = false
                }
            }, enabled = !busy && text.isNotBlank()) { Icon(Icons.Default.Send, "ส่ง", tint = WebGold) }
        }
    }
    preview?.let { bmp ->
        Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color(0xE0000000)).clickable { preview = null }, contentAlignment = Alignment.Center) {
            Image(bmp.asImageBitmap(), "รูปหน้างานขนาดเต็ม", Modifier.fillMaxWidth().padding(16.dp), contentScale = ContentScale.Fit)
        }
    }
}

@Composable
private fun VoiceClipRow(item: ChatMessage) {
    val scope = rememberCoroutineScope()
    var playing by remember { mutableStateOf(false) }
    if (item.voiceExpired || item.voiceId.isNullOrBlank()) {
        Text("ไฟล์เสียงหมดอายุ (เกิน 24 ชม.)", color = WebMutedFg, fontSize = 13.sp)
        return
    }
    val duration = item.durationSec ?: 0.0
    val label = "%d:%02d".format(duration.toInt() / 60, duration.toInt() % 60)
    Row(verticalAlignment = Alignment.CenterVertically) {
        TextButton({
            scope.launch {
                val bytes = RadioController.api().getChatVoice(RadioController.liveToken(), item.voiceId!!) ?: return@launch
                val file = java.io.File.createTempFile("voice", ".m4a")
                file.writeBytes(bytes)
                val player = MediaPlayer()
                player.setAudioAttributes(
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
                )
                player.setDataSource(file.absolutePath)
                player.setOnCompletionListener { playing = false; it.release(); file.delete() }
                player.prepare()
                player.start()
                playing = true
            }
        }) { Text(if (playing) "กำลังเล่น" else "เล่น", color = WebGold) }
        Text("$label  ·  24 ชม.", color = WebMutedFg, fontSize = 12.sp)
        item.fromName?.let { Text("  $it", color = WebMutedFg, fontSize = 12.sp) }
    }
}

@Composable
private fun ChatBubble(item: ChatMessage, ui: RadioUiState, onPreview: (Bitmap) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var photo by remember(item.photoId) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(item.photoId) {
        val id = item.photoId ?: return@LaunchedEffect
        val bytes = RadioController.api().getChatPhoto(RadioController.liveToken(), id) ?: return@LaunchedEffect
        photo = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }
    Column(
        Modifier.fillMaxWidth().padding(bottom = 8.dp).clip(RoundedCornerShape(16.dp))
            .background(if (item.ai) WebGold.copy(alpha = 0.16f) else WebCard).padding(12.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(item.from, fontWeight = FontWeight.SemiBold, color = WebForeground, fontSize = 13.sp)
            Text(formatTime(item.at), color = WebMutedFg, fontSize = 11.sp)
        }
        when (item.kind) {
            "location" -> {
                val lat = item.lat
                val lng = item.lng
                if (lat != null && lng != null) {
                    TextButton({
                        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(ChatModels.mapsUrl(lat, lng))))
                    }) { Text("เปิดแผนที่ ${"%.5f".format(lat)}, ${"%.5f".format(lng)}", color = WebGold) }
                }
            }
            "voice" -> VoiceClipRow(item)
            "photo" -> photo?.let { bmp ->
                Image(
                    bmp.asImageBitmap(), item.note ?: "รูปหน้างาน",
                    Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(12.dp)).clickable { onPreview(bmp) },
                    contentScale = ContentScale.Crop,
                )
            } ?: Text("กำลังโหลดรูปหน้างาน…", color = WebMutedFg, fontSize = 13.sp)
            else -> Text(highlightMentions(item.text.orEmpty()), color = WebForeground, fontSize = 15.sp)
        }
        if (ui.admin) {
            Row {
                TextButton({ scope.launch { ChatStore.admin(if (item.id == ChatStore.ui.value.pinnedId) "unpin" else "pin", item.id) } }) {
                    Text(if (item.id == ChatStore.ui.value.pinnedId) "เลิกปักหมุด" else "ปักหมุด", color = WebGold, fontSize = 12.sp)
                }
                TextButton({ scope.launch { ChatStore.admin("delete", item.id) } }) {
                    Text("ลบ", color = WebRed, fontSize = 12.sp)
                }
            }
        }
    }
}

private fun highlightMentions(text: String): androidx.compose.ui.text.AnnotatedString {
    val builder = androidx.compose.ui.text.AnnotatedString.Builder()
    val regex = Regex("""@[^\s@]{1,40}""")
    var last = 0
    for (match in regex.findAll(text)) {
        if (match.range.first > last) builder.append(text.substring(last, match.range.first))
        builder.pushStyle(androidx.compose.ui.text.SpanStyle(color = WebGold, fontWeight = FontWeight.Bold))
        builder.append(match.value)
        builder.pop()
        last = match.range.last + 1
    }
    if (last < text.length) builder.append(text.substring(last))
    return builder.toAnnotatedString()
}

private fun summary(item: ChatMessage): String = when (item.kind) {
    "location" -> item.note ?: "พิกัด GPS"
    "photo" -> item.note ?: "รูปหน้างาน"
    else -> item.text.orEmpty()
}

private fun formatTime(at: Long): String =
    SimpleDateFormat("d MMM HH:mm", Locale("th", "TH")).format(Date(at))
