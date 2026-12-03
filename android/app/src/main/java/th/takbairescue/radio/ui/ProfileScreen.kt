package th.takbairescue.radio.ui

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import th.takbairescue.radio.radio.ProfileStore
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioUiState
import java.io.ByteArrayOutputStream

@Composable
fun ProfileScreen(ui: RadioUiState) {
    val mine by ProfileStore.mine.collectAsStateWithLifecycle()
    val all by ProfileStore.profiles.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var displayName by remember { mutableStateOf(mine?.displayName ?: "") }
    var callsign by remember { mutableStateOf(mine?.callsign ?: ui.callsign.orEmpty()) }
    var phone by remember { mutableStateOf(mine?.phone ?: "") }
    var unit by remember { mutableStateOf(mine?.unit ?: "") }
    var note by remember { mutableStateOf(mine?.emergencyNote ?: "") }
    var photo by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var pending by remember { mutableStateOf(false) }
    LaunchedEffect(mine) {
        if (mine != null) {
            displayName = mine!!.displayName
            callsign = mine!!.callsign.ifBlank { ui.callsign.orEmpty() }
            phone = mine!!.phone
            unit = mine!!.unit
            note = mine!!.emergencyNote
        }
    }
    val ctx = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        runCatching {
            val bmp = if (Build.VERSION.SDK_INT >= 28) {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(ctx.contentResolver, uri))
            } else {
                @Suppress("DEPRECATION")
                MediaStore.Images.Media.getBitmap(ctx.contentResolver, uri)
            }
            photo = compressJpeg(bmp)
        }.onFailure { message = "ย่อรูปไม่สำเร็จ" }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        PageHeading("โปรไฟล์ของฉัน", "ชื่อเรียก รูป และข้อมูลฉุกเฉินสำหรับวิทยุนี้")
        WebPanel {
            Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                ProfileAvatar(
                    identity = mine?.identity ?: ui.callsign,
                    photoVersion = mine?.photoVersion ?: 0,
                    initials = initialsOf(callsign.ifBlank { ui.callsign.orEmpty().ifBlank { "?" } }),
                    modifier = Modifier.size(72.dp),
                    previewDataUrl = photo,
                    fontSize = 22.sp,
                    tint = Color(0xFF452E00),
                    background = Color(0x33C1A141),
                )
                Spacer(Modifier.width(12.dp))
                TextButton({ picker.launch("image/*") }) { Text("เลือกรูปโปรไฟล์") }
            }
            Field("ชื่อเรียก (call sign)", callsign) { callsign = it }
            Field("ชื่อเล่น / ชื่อที่แสดง", displayName) { displayName = it }
            Field("เบอร์โทร (เห็นเฉพาะผู้ดูแล)", phone) { phone = it }
            Field("หน่วย / ตำแหน่ง (ไม่บังคับ)", unit) { unit = it }
            Field("กรุ๊ปเลือด / ผู้ติดต่อฉุกเฉิน (ไม่บังคับ)", note) { note = it }
            message?.let { Text(it, color = if (it == "บันทึกแล้ว") WebGood else WebRed, modifier = Modifier.padding(top = 8.dp)) }
            Button(
                {
                    pending = true
                    message = null
                    scope.launch {
                        val fields = mutableMapOf<String, Any?>(
                            "displayName" to displayName,
                            "callsign" to callsign,
                            "phone" to phone,
                            "unit" to unit,
                            "emergencyNote" to note,
                        )
                        if (photo != null) fields["photo"] = photo
                        val result = RadioController.saveProfile(fields)
                        pending = false
                        message = result.fold(
                            { "บันทึกแล้ว" },
                            { err -> if (err.message == "callsign_taken") "ชื่อเรียกนี้มีผู้ใช้แล้ว" else "บันทึกไม่สำเร็จ" },
                        )
                    }
                },
                Modifier.fillMaxWidth().height(50.dp).padding(top = 10.dp),
                enabled = !pending,
                shape = RoundedCornerShape(16.dp),
            ) { Text(if (pending) "กำลังบันทึก…" else "บันทึกโปรไฟล์", fontWeight = FontWeight.SemiBold) }
        }
        if (ui.admin) {
            Spacer(Modifier.height(14.dp))
            WebPanel {
                Text("โปรไฟล์สมาชิก", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                all.values.forEach { row ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        ProfileAvatar(
                            identity = row.identity,
                            photoVersion = row.photoVersion,
                            initials = initialsOf(row.callsign.ifBlank { row.identity }),
                            modifier = Modifier.size(40.dp),
                            fontSize = 12.sp,
                            tint = Color(0xFF452E00),
                            background = Color(0x33C1A141),
                        )
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                        Text(row.displayName.ifBlank { row.callsign }, fontWeight = FontWeight.SemiBold)
                        Text(
                            buildString {
                                append(row.identity)
                                if (row.phone.isNotBlank()) append(" · ").append(row.phone)
                                if (row.unit.isNotBlank()) append(" · ").append(row.unit)
                            },
                            fontSize = 13.sp,
                            color = WebMutedFg,
                        )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(value, onChange, Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text(label) }, singleLine = true)
}

private fun compressJpeg(src: Bitmap, size: Int = 256): String {
    val side = minOf(src.width, src.height)
    val x = (src.width - side) / 2
    val y = (src.height - side) / 2
    val cropped = Bitmap.createBitmap(src, x, y, side, side)
    val scaled = Bitmap.createScaledBitmap(cropped, size, size, true)
    var quality = 86
    var bytes: ByteArray
    do {
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, quality, out)
        bytes = out.toByteArray()
        quality -= 8
    } while (bytes.size > 100 * 1024 && quality >= 40)
    return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
}
