package th.takbairescue.radio.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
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
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.LifecycleEventObserver
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.overlay.FloatingPttController
import th.takbairescue.radio.ptt.PttAccessibilityService

data class BrandGuide(val brand: String, val steps: List<String>, val intents: List<ComponentName>)

object BrandGuides {
    val vivo = BrandGuide(
        "vivo (Funtouch OS / OriginOS)",
        listOf(
            "ตั้งค่า › แบตเตอรี่ › การใช้พลังงานสูงในพื้นหลัง (High background power consumption) › เปิดให้ TAKBAIRESCUEPOC",
            "ตั้งค่า › แอป › TAKBAIRESCUEPOC › แบตเตอรี่ › เลือก \"ไม่จำกัด\" / \"อนุญาตกิจกรรมพื้นหลัง\" (OriginOS / Funtouch 13+)",
            "ตั้งค่า › แอปและการแจ้งเตือน › สิทธิ์ › เริ่มอัตโนมัติ (Autostart) › เปิด TAKBAIRESCUEPOC (บางรุ่นอยู่ใน i Manager › จัดการแอป)",
            "เปิดหน้าแอปล่าสุด แล้วลากการ์ด TAKBAIRESCUEPOC ลง (หรือกดค้าง) เพื่อ \"ล็อก\" ให้ขึ้นรูปแม่กุญแจ — กันระบบปิดแอปตอนล้างหน้าจอ",
            "ปิด \"โหมดประหยัดพลังงานสุด\" ระหว่างเข้าเวร หรือยกเว้นแอปนี้",
            "ตั้งค่า › การแจ้งเตือน › TAKBAIRESCUEPOC › อนุญาต และแสดงบนหน้าจอล็อก",
        ),
        listOf(
            ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
            ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
            ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.PurviewTabActivity"),
            ComponentName("com.iqoo.powersaving", "com.iqoo.powersaving.PowerSavingManagerActivity"),
        ),
    )
    private val all = listOf(
        "samsung" to BrandGuide("Samsung", listOf(
            "ตั้งค่า › แบตเตอรี่ › ขีดจำกัดการใช้งานพื้นหลัง › เอาแอปออกจาก \"แอปที่นอนหลับ/หลับลึก\"",
            "ตั้งค่า › แอป › TAKBAIRESCUEPOC › แบตเตอรี่ › \"ไม่จำกัด\"",
        ), listOf(ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"))),
        "xiaomi" to BrandGuide("Xiaomi / Redmi / POCO", listOf(
            "ความปลอดภัย › แอป › สิทธิ์ › เริ่มอัตโนมัติ › เปิด TAKBAIRESCUEPOC",
            "ตั้งค่า › แอป › TAKBAIRESCUEPOC › ประหยัดแบตเตอรี่ › \"ไม่มีข้อจำกัด\"",
            "ล็อกแอปในหน้าแอปล่าสุด (กดค้างที่การ์ด › แม่กุญแจ)",
        ), listOf(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"))),
        "oppo" to BrandGuide("OPPO / realme / OnePlus (ColorOS)", listOf(
            "ตั้งค่า › แบตเตอรี่ › TAKBAIRESCUEPOC › อนุญาตกิจกรรมพื้นหลัง / ไม่ปรับให้เหมาะสม",
            "ตั้งค่า › แอป › เริ่มอัตโนมัติ › เปิด TAKBAIRESCUEPOC",
            "ล็อกแอปในหน้าแอปล่าสุด",
        ), listOf(
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            ComponentName("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"),
        )),
        "huawei" to BrandGuide("Huawei / Honor", listOf(
            "ตั้งค่า › แบตเตอรี่ › การเปิดแอป › TAKBAIRESCUEPOC › ปิด \"จัดการอัตโนมัติ\" แล้วเปิดทั้ง 3 ตัวเลือก",
        ), listOf(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"))),
    )
    private val generic = BrandGuide("Android ทั่วไป", listOf(
        "ตั้งค่า › แอป › TAKBAIRESCUEPOC › แบตเตอรี่ › \"ไม่จำกัด\" หรือ \"ไม่ปรับให้เหมาะสม\"",
        "อย่ากด \"บังคับหยุด\" แอปนี้ ถ้าจะปิดให้กดปุ่ม \"ปิดวิทยุ\" ในแอป",
    ), emptyList())

    fun forDevice(): List<BrandGuide> {
        val m = (Build.MANUFACTURER + " " + Build.BRAND).lowercase()
        val mine = when {
            "vivo" in m || "iqoo" in m -> vivo
            "samsung" in m -> all[0].second
            "xiaomi" in m || "redmi" in m || "poco" in m -> all[1].second
            "oppo" in m || "realme" in m || "oneplus" in m -> all[2].second
            "huawei" in m || "honor" in m -> all[3].second
            else -> generic
        }
        // vivo first (team phones), then this phone's brand, then the rest.
        return (listOf(mine, vivo) + all.map { it.second } + generic).distinct()
    }
}

/** First-run checklist (and from Settings): permissions, battery, background limits, brand guide. */
@Composable
fun ReadinessScreen(activity: MainActivity, done: () -> Unit) {
    val ctx = LocalContext.current
    var tick by remember { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_RESUME) {
                FloatingPttController.onAppResume(ctx)
                tick++
            }
        }
        owner.lifecycle.addObserver(obs); onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val checks = remember(tick) { readiness(ctx) }
    var expanded by remember { mutableStateOf(setOf(BrandGuides.forDevice().first().brand)) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("ตรวจความพร้อม", fontWeight = FontWeight.Bold, fontSize = 20.sp)
        Text("ทำให้วิทยุรับเสียงได้ต่อเนื่องแม้กด Home ล็อกจอ หรือจอดับ (แบบ Zello)", fontSize = 13.sp, color = Color.Gray)
        Spacer(Modifier.height(8.dp))
        CheckRow("ไมโครโฟน", "ไม่อนุญาตก็ฟังได้อย่างเดียว", checks.mic) { activity.requestPermission(Manifest.permission.RECORD_AUDIO) { tick++ } }
        CheckRow("📍 ตำแหน่งที่ตั้ง — อนุญาต", "ใช้เฉพาะตอนกดพูด ไม่ติดตามเบื้องหลัง · ไม่อนุญาตก็พูดได้ แต่ไม่มีหมุด", checks.location) {
            activity.requestPermission(Manifest.permission.ACCESS_FINE_LOCATION) { tick++ }
        }
        if (Build.VERSION.SDK_INT >= 33) CheckRow("การแจ้งเตือน", "จำเป็นสำหรับแจ้งเตือนค้างตอนวิทยุเปิด", checks.notifications) {
            activity.requestPermission(Manifest.permission.POST_NOTIFICATIONS) { tick++ }
        }
        if (Build.VERSION.SDK_INT >= 31) CheckRow("อุปกรณ์ใกล้เคียง (บลูทูธ)", "สำหรับปุ่ม PTT/หูฟังบลูทูธ", checks.bluetooth) {
            activity.requestPermission(Manifest.permission.BLUETOOTH_CONNECT) { tick++ }
        }
        CheckRow("ยกเว้นการประหยัดแบตเตอรี่", "กันระบบพักการเชื่อมต่อตอนจอดับ", checks.battery) { requestIgnoreBattery(ctx) }
        if (Build.VERSION.SDK_INT >= 28) CheckRow("ไม่ถูกจำกัดการทำงานเบื้องหลัง", "ถ้าขึ้นว่าไม่ผ่าน ให้เปิดหน้าแอปแล้วเลือกแบตเตอรี่ \"ไม่จำกัด\"", !checks.backgroundRestricted) { openAppDetails(ctx) }
        CheckRow("ปุ่ม PTT ตอนจอดับ (ไม่บังคับ)", "เฉพาะคีย์บอร์ด/จอย/USB · บริการช่วยการเข้าถึง", checks.accessibility, optional = true) {
            ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        CheckRow("ปุ่มลอย (แสดงทับแอปอื่น)", "ใช้คุยวิทยุตอนออกจากแอป · กดตั้งค่าแล้วเปิดสิทธิ์ให้ TAKBAIRESCUEPOC", checks.overlay) {
            runCatching { ctx.startActivity(FloatingPttController.permissionIntent(ctx)) }
        }
        Spacer(Modifier.height(10.dp))
        Text("คู่มือตามยี่ห้อ (เครื่องนี้: ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE})", fontWeight = FontWeight.Bold)
        BrandGuides.forDevice().forEach { g ->
            val open = g.brand in expanded
            Card(onClick = { expanded = if (open) expanded - g.brand else expanded + g.brand }, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Column(Modifier.padding(12.dp)) {
                    Text((if (open) "▾ " else "▸ ") + g.brand, fontWeight = FontWeight.SemiBold)
                    if (open) {
                        g.steps.forEachIndexed { i, s -> Text("${i + 1}. $s", fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp)) }
                        Row {
                            if (g.intents.isNotEmpty()) TextButton({ openFirst(ctx, g.intents) }) { Text("เปิดหน้าตั้งค่าของยี่ห้อ") }
                            TextButton({ openAppDetails(ctx) }) { Text("เปิดหน้าข้อมูลแอป") }
                        }
                    }
                }
            }
        }
        Text("หมายเหตุ: Android 15 ขึ้นไป หลังรีสตาร์ทเครื่องต้องแตะแจ้งเตือน \"แตะเพื่อเปิดวิทยุ\" หนึ่งครั้ง และอย่ากด \"บังคับหยุด\"",
            fontSize = 12.sp, color = Color.Gray, modifier = Modifier.padding(vertical = 8.dp))
        Button(done, Modifier.fillMaxWidth()) { Text("เสร็จแล้ว") }
    }
}

@Composable
private fun CheckRow(title: String, sub: String, ok: Boolean, optional: Boolean = false, fix: () -> Unit) {
    Card(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Row(Modifier.padding(12.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            Text(if (ok) "✅" else if (optional) "⚪" else "⚠️", fontSize = 18.sp)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) { Text(title, fontWeight = FontWeight.SemiBold); Text(sub, fontSize = 12.sp, color = Color.Gray) }
            if (!ok) TextButton(fix) { Text("ตั้งค่า") }
        }
    }
}

data class Readiness(val mic: Boolean, val notifications: Boolean, val bluetooth: Boolean, val battery: Boolean,
                     val backgroundRestricted: Boolean, val accessibility: Boolean, val location: Boolean,
                     val overlay: Boolean)

fun readiness(ctx: Context): Readiness {
    fun granted(p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
    val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    return Readiness(
        mic = granted(Manifest.permission.RECORD_AUDIO),
        notifications = Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS),
        bluetooth = Build.VERSION.SDK_INT < 31 || granted(Manifest.permission.BLUETOOTH_CONNECT),
        battery = pm.isIgnoringBatteryOptimizations(ctx.packageName),
        backgroundRestricted = Build.VERSION.SDK_INT >= 28 && am.isBackgroundRestricted,
        accessibility = PttAccessibilityService.enabled,
        location = granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION),
        overlay = FloatingPttController.canDrawOverlays(ctx),
    )
}

@SuppressLint("BatteryLife")
fun requestIgnoreBattery(ctx: Context) {
    val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${ctx.packageName}"))
    runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        .onFailure { runCatching { ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
}

fun openAppDetails(ctx: Context) {
    runCatching {
        ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

fun openFirst(ctx: Context, components: List<ComponentName>) {
    for (c in components) {
        val ok = runCatching { ctx.startActivity(Intent().setComponent(c).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
        if (ok) return
    }
    openAppDetails(ctx)
}
