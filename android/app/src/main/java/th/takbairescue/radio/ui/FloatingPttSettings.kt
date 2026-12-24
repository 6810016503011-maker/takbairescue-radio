package th.takbairescue.radio.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import th.takbairescue.radio.overlay.FloatingPttController
import th.takbairescue.radio.overlay.FloatingPttRules
import th.takbairescue.radio.overlay.OverlaySize
import th.takbairescue.radio.radio.RadioController

@Composable
fun FloatingPttSettingsBlock() {
    val context = LocalContext.current
    val prefs = RadioController.prefs
    val lifecycleOwner = LocalLifecycleOwner.current
    var enabled by remember { mutableStateOf(prefs.overlayEnabled) }
    var size by remember { mutableStateOf(OverlaySize.fromKey(prefs.overlaySize)) }
    var opacity by remember { mutableFloatStateOf(prefs.overlayOpacity.toFloat()) }
    var canDraw by remember { mutableStateOf(FloatingPttController.canDrawOverlays(context)) }
    var pending by remember { mutableStateOf(prefs.overlayPendingEnable) }
    val sliderColors = SliderDefaults.colors(thumbColor = WebGold, activeTrackColor = WebGold, inactiveTrackColor = WebMuted)

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                FloatingPttController.onAppResume(context)
                enabled = prefs.overlayEnabled
                canDraw = FloatingPttController.canDrawOverlays(context)
                pending = prefs.overlayPendingEnable
                size = OverlaySize.fromKey(prefs.overlaySize)
                opacity = prefs.overlayOpacity.toFloat()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    WebPanel {
        Text("ปุ่มกดวิทยุลอย (Floating PTT)", fontWeight = FontWeight.Bold, fontSize = 18.sp)
        Text("ตราโล่ลอยทับแอปอื่น กดค้างเพื่อพูด ลากเพื่อย้ายตำแหน่ง", color = WebMutedFg, fontSize = 13.sp)
        Spacer(Modifier.height(8.dp))
        SwitchRow(
            "เปิด / ปิด ปุ่มลอย",
            enabled,
            "ใช้ได้ขณะเปิดวิทยุอยู่ ต้องอนุญาตให้แสดงทับแอปอื่น",
        ) { on ->
            FloatingPttController.setEnabled(context, on)
            enabled = prefs.overlayEnabled
            pending = prefs.overlayPendingEnable
            canDraw = FloatingPttController.canDrawOverlays(context)
        }
        if (!canDraw || pending) {
            Text(
                "ยังไม่ได้อนุญาตให้แสดงทับแอปอื่น กรุณาเปิดสิทธิ์ \"แสดงทับแอปอื่น\" ให้ TAKBAIRESCUEPOC แล้วกลับมาที่หน้านี้ ระบบจะเปิดปุ่มลอยให้อัตโนมัติ",
                Modifier.padding(top = 4.dp, bottom = 8.dp),
                fontSize = 13.sp,
                color = WebGold,
            )
            Button(
                {
                    prefs.overlayPendingEnable = true
                    pending = true
                    runCatching { context.startActivity(FloatingPttController.permissionIntent(context)) }
                },
                Modifier.fillMaxWidth().height(46.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(containerColor = WebGold, contentColor = WebOnGold),
            ) { Text("เปิดหน้าอนุญาตแสดงทับแอปอื่น", fontWeight = FontWeight.SemiBold) }
        }
        Text("ขนาดปุ่ม", Modifier.padding(top = 8.dp), fontWeight = FontWeight.SemiBold)
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf(OverlaySize.SMALL to "เล็ก", OverlaySize.MEDIUM to "กลาง", OverlaySize.LARGE to "ใหญ่").forEach { (k, label) ->
                val sel = size == k
                Text(
                    label,
                    Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).background(if (sel) WebGold else WebMuted)
                        .clickable {
                            size = k
                            prefs.overlaySize = k.key
                            FloatingPttController.sync(context)
                        }.padding(vertical = 8.dp),
                    textAlign = TextAlign.Center, fontWeight = FontWeight.SemiBold, color = if (sel) WebOnGold else WebForeground,
                )
            }
        }
        Text("ความโปร่งใสตอนไม่ใช้งาน ${opacity.toInt()}%", Modifier.padding(top = 4.dp), fontWeight = FontWeight.SemiBold)
        Slider(
            opacity,
            {
                opacity = it
                prefs.overlayOpacity = it.toInt()
            },
            valueRange = FloatingPttRules.MIN_OPACITY.toFloat()..FloatingPttRules.MAX_OPACITY.toFloat(),
            colors = sliderColors,
        )
        Button(
            { FloatingPttController.resetPosition(context) },
            Modifier.fillMaxWidth().height(46.dp).padding(top = 4.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(containerColor = WebSecondary, contentColor = WebOnSecondary),
        ) { Text("รีเซ็ตตำแหน่งปุ่ม", fontWeight = FontWeight.SemiBold) }
        if (prefs.overlayHidden && enabled) {
            Text("ปุ่มลอยถูกซ่อนชั่วคราว กด \"แสดงปุ่มลอย\" จากการแจ้งเตือนวิทยุเพื่อเรียกกลับ", Modifier.padding(top = 8.dp), fontSize = 12.sp, color = WebMutedFg)
        }
        Text(
            "วิธีกด: กดค้างที่ตราโล่เพื่อส่งเสียง · แตะสั้นเพื่อเปิดปุ่มย่อ/ตั้งค่า/ซ่อน · ลากเพื่อย้าย · ปุ่มจะโผล่อัตโนมัติเมื่อออกจากแอป และซ่อนเมื่อกลับเข้าแอป",
            Modifier.padding(top = 8.dp), fontSize = 12.sp, color = WebMutedFg,
        )
    }
}
