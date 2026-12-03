package th.takbairescue.radio.ui

import android.content.Intent
import android.provider.Settings
import android.view.KeyEvent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import th.takbairescue.radio.ptt.LearnedKey
import th.takbairescue.radio.ptt.PttAccessibilityService
import th.takbairescue.radio.ptt.PttKeys
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** "PTT ขั้นสูง": learn keys from BT / USB OTG / device buttons, choose sources, test them. */
@Composable
fun PttAdvancedScreen(back: () -> Unit) {
    val ctx = LocalContext.current
    val prefs = RadioController.prefs
    var learned by remember { mutableStateOf(prefs.learnedKeys) }
    var learning by remember { mutableStateOf(false) }
    var captured by remember { mutableStateOf<LearnedKey?>(null) }
    var secondsLeft by remember { mutableIntStateOf(0) }
    var media by remember { mutableStateOf(prefs.mediaButtonPtt) }
    var hookHold by remember { mutableStateOf(prefs.headsetHookHold) }
    var side by remember { mutableStateOf(prefs.sideKeyBroadcasts) }
    var hfp by remember { mutableStateOf(prefs.hfpVendorPtt) }
    var vol by remember { mutableStateOf(prefs.volumeKeyPtt) }
    var custom by remember { mutableStateOf(prefs.customActions) }
    var newAction by remember { mutableStateOf("") }
    val last by PttKeys.last.collectAsStateWithLifecycle()
    val ui by RadioController.ui.collectAsStateWithLifecycle()
    val accessibilityOn = remember(ui, last) { PttAccessibilityService.enabled }

    LaunchedEffect(learning) {
        if (!learning) return@LaunchedEffect
        captured = null
        PttKeys.learner = { key -> captured = key; learning = false }
        secondsLeft = 10
        while (secondsLeft > 0 && learning) { delay(1000); secondsLeft -= 1 }
        PttKeys.learner = null
        learning = false
    }
    DisposableEffect(Unit) { onDispose { PttKeys.learner = null } }

    fun reload() = RadioService.reloadInputs(ctx)

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        BackRow("PTT ขั้นสูง", back)
        Text("ทุกปุ่มใช้ระบบส่งเสียงเดียวกับปุ่มบนจอ กด = ส่ง ปล่อย = หยุด ถ้าอุปกรณ์หลุดระหว่างกด ระบบหยุดส่งเอง และตัดเองเมื่อพูดเกิน ${prefs.maxTalkSeconds} วินาที",
            fontSize = 13.sp, color = Color.Gray)
        Spacer(Modifier.height(10.dp))

        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("กำหนดปุ่ม PTT", fontWeight = FontWeight.Bold)
                Text("ใช้กับปุ่มบลูทูธ/คีย์บอร์ด/จอย (HID), USB OTG และปุ่มบนเครื่องที่ Android ส่งเป็นปุ่มกด", fontSize = 12.sp, color = Color.Gray)
                Spacer(Modifier.height(6.dp))
                if (learning) {
                    Text("กดปุ่มที่ต้องการบนอุปกรณ์… ($secondsLeft)", color = Navy, fontWeight = FontWeight.Bold)
                    TextButton({ learning = false }) { Text("ยกเลิก") }
                } else Button({ learning = true }) { Text("กำหนดปุ่ม PTT") }
                captured?.let { key ->
                    Text("พบปุ่ม: ${key.label}")
                    Row {
                        Button({ learned = (learned.filterNot { it.keyCode == key.keyCode && it.descriptor == key.descriptor } + key).also { prefs.learnedKeys = it }; captured = null }) { Text("บันทึก (กดค้าง)") }
                        Spacer(Modifier.width(6.dp))
                        OutlinedButton({ val k = key.copy(toggle = true); learned = (learned.filterNot { it.keyCode == k.keyCode && it.descriptor == k.descriptor } + k).also { prefs.learnedKeys = it }; captured = null }) { Text("บันทึก (แตะสลับ)") }
                    }
                }
                learned.forEach { k ->
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Text("• ${k.label} · ${if (k.toggle) "แตะสลับ" else "กดค้าง"}", Modifier.weight(1f), fontSize = 13.sp)
                        TextButton({ learned = learned - k; prefs.learnedKeys = learned }) { Text("ลบ", color = RescueRed) }
                    }
                }
                if (learned.any { it.keyCode in listOf(KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN) })
                    Text("หมายเหตุ: ปุ่มเสียงตอนจอดับต้องเปิดบริการช่วยการเข้าถึง", fontSize = 12.sp, color = MeterOrange)
            }
        }
        Spacer(Modifier.height(10.dp))
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("แหล่งปุ่ม", fontWeight = FontWeight.Bold)
                SwitchRow("ปุ่ม PTT ข้างเครื่อง (รุ่นทนทาน)", side, "รับ broadcast จากผู้ผลิต ใช้ได้ตอนจอดับ") { side = it; prefs.sideKeyBroadcasts = it; reload() }
                SwitchRow("ปุ่มหูฟัง / ปุ่มมีเดียบลูทูธ", media, "ส่วนใหญ่ส่งได้แค่ \"แตะ\" จึงเป็นแตะสลับ: แตะพูด แตะอีกครั้งหยุด") { media = it; prefs.mediaButtonPtt = it; reload() }
                if (media) SwitchRow("ปุ่มหูฟังแบบกดค้าง", hookHold, "เปิดถ้าหูฟังส่งทั้งกดและปล่อย") { hookHold = it; prefs.headsetHookHold = it }
                SwitchRow("ปุ่ม PTT บลูทูธแบบหูฟัง (HFP)", hfp, "เช่น +XEVENT=TALK ต้องอนุญาต \"อุปกรณ์ใกล้เคียง\"") { hfp = it; prefs.hfpVendorPtt = it; reload() }
                SwitchRow("ปุ่มเพิ่ม/ลดเสียงเป็น PTT", vol, "ไม่แนะนำเป็นปุ่มหลัก") { vol = it; prefs.volumeKeyPtt = it }
            }
        }
        Spacer(Modifier.height(10.dp))
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("ปุ่มตอนจอดับ (คีย์บอร์ด/จอย/USB)", fontWeight = FontWeight.Bold)
                Text(if (accessibilityOn) "เปิดบริการช่วยการเข้าถึงแล้ว ✓" else "ยังไม่ได้เปิด — ปุ่ม HID ใช้ได้เฉพาะตอนเปิดแอปอยู่บนจอ",
                    color = if (accessibilityOn) MeterGreen else MeterOrange)
                Text("บริการนี้ดูเฉพาะการกดปุ่ม และดักเฉพาะปุ่มที่ตั้งเป็น PTT", fontSize = 12.sp, color = Color.Gray)
                OutlinedButton({ ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) {
                    Text("เปิดหน้าการช่วยการเข้าถึง")
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("ชื่อ broadcast ของปุ่มข้างเครื่อง (เพิ่มเอง)", fontWeight = FontWeight.Bold)
                Text("ถ้าปุ่มของเครื่องไม่ทำงาน ให้ดูชื่อจากคู่มือผู้ผลิต แล้วเพิ่มที่นี่", fontSize = 12.sp, color = Color.Gray)
                custom.forEach { a ->
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Text(a, Modifier.weight(1f), fontSize = 12.sp)
                        TextButton({ custom = custom - a; prefs.customActions = custom; reload() }) { Text("ลบ") }
                    }
                }
                OutlinedTextField(newAction, { newAction = it.trim() }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("เช่น com.vendor.ptt.down") })
                TextButton({ if (newAction.isNotEmpty()) { custom = custom + newAction; prefs.customActions = custom; newAction = ""; reload() } }) { Text("เพิ่ม") }
            }
        }
        Spacer(Modifier.height(10.dp))
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("ทดสอบปุ่ม / ดักฟังสัญญาณ", fontWeight = FontWeight.Bold)
                Text("กดปุ่มบนอุปกรณ์แล้วดูว่าแอปได้รับอะไร (ต้องเปิดวิทยุไว้สำหรับปุ่มเบื้องหลัง)", fontSize = 12.sp, color = Color.Gray)
                val fmt = remember { SimpleDateFormat("HH:mm:ss", Locale.US) }
                Text(last?.let { "${fmt.format(Date(it.at))} · ${it.source}: ${it.detail}" } ?: "ยังไม่มีสัญญาณ", fontSize = 13.sp)
                Text(if (ui.transmitting) "สถานะ: กำลังส่ง" else "สถานะ: ไม่ได้ส่ง", color = if (ui.transmitting) RescueRed else Color.Gray)
            }
        }
    }
}
