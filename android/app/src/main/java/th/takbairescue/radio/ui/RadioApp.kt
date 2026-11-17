package th.takbairescue.radio.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import th.takbairescue.radio.BuildConfig
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.R
import th.takbairescue.radio.core.ConnectionState
import th.takbairescue.radio.core.LevelMeter
import th.takbairescue.radio.core.MemberRole
import th.takbairescue.radio.core.MemberStatus
import th.takbairescue.radio.core.RadioChannel
import th.takbairescue.radio.core.RadioRole
import th.takbairescue.radio.core.channelCopy
import th.takbairescue.radio.core.connectionLabel
import th.takbairescue.radio.core.zelloStatusText
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioUiState

enum class Screen { RADIO, MEMBERS, SETTINGS, PTT, READINESS, ADMIN }

@Composable
fun RadioApp(activity: MainActivity) {
    RadioTheme {
        val ui by RadioController.ui.collectAsStateWithLifecycle()
        var screen by rememberSaveable { mutableStateOf(if (RadioController.prefs.readinessSeen) Screen.RADIO else Screen.READINESS) }
        var confirmOff by activity.confirmOff
        val showLogin = !ui.wantOn && screen == Screen.RADIO
        Scaffold(
            topBar = { TopBar(ui) },
            bottomBar = {
                if (!showLogin && screen in setOf(Screen.RADIO, Screen.MEMBERS, Screen.SETTINGS)) {
                    NavigationBar {
                        NavigationBarItem(screen == Screen.RADIO, { screen = Screen.RADIO }, { Icon(Icons.Default.Radio, null) }, label = { Text("วิทยุ") })
                        NavigationBarItem(screen == Screen.MEMBERS, { screen = Screen.MEMBERS }, { Icon(Icons.Default.Groups, null) }, label = { Text("สมาชิก (${ui.members.size})") })
                        NavigationBarItem(screen == Screen.SETTINGS, { screen = Screen.SETTINGS }, { Icon(Icons.Default.Settings, null) }, label = { Text("ตั้งค่า") })
                    }
                }
            },
        ) { pad ->
            Box(Modifier.padding(pad).fillMaxSize()) {
                when {
                    screen == Screen.READINESS -> ReadinessScreen(activity) { RadioController.prefs.readinessSeen = true; screen = Screen.RADIO }
                    screen == Screen.PTT -> PttAdvancedScreen { screen = Screen.SETTINGS }
                    screen == Screen.ADMIN -> AdminScreen(ui) { screen = Screen.SETTINGS }
                    showLogin -> LoginScreen(ui, activity)
                    screen == Screen.MEMBERS -> MembersScreen(ui)
                    screen == Screen.SETTINGS -> SettingsScreen(ui, activity, open = { screen = it })
                    else -> RadioScreen(ui, onPowerOff = { confirmOff = true })
                }
            }
        }
        if (confirmOff && ui.wantOn) {
            AlertDialog(
                onDismissRequest = { confirmOff = false },
                title = { Text("ปิดวิทยุ?") },
                text = { Text("ถ้าปิด จะไม่ได้รับเสียงจากช่องจนกว่าจะเปิดใหม่") },
                confirmButton = { TextButton({ confirmOff = false; RadioController.powerOff() }) { Text("ปิดวิทยุ", color = RescueRed) } },
                dismissButton = { TextButton({ confirmOff = false }) { Text("ยกเลิก") } },
            )
        } else if (confirmOff) confirmOff = false
    }
}

@Composable
private fun TopBar(ui: RadioUiState) {
    Row(
        Modifier.fillMaxWidth().background(Navy).statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(painterResource(R.drawable.logo), null, Modifier.size(40.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text("TAKBAIRESCUEPOC", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            Text(ui.callsign?.let { "$it · " + if (ui.admin) "แอดมิน" else if (ui.role == RadioRole.PRIORITY) "สิทธิ์พิเศษ" else "ผู้ใช้ทั่วไป" }
                ?: "มูลนิธิเซิ่งหมู่ธารน้ำใจ เขตตากใบ", color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp)
        }
        val dot = when (ui.connection) {
            ConnectionState.CONNECTED -> MeterGreen
            ConnectionState.CONNECTING, ConnectionState.RECONNECTING -> MeterYellow
            ConnectionState.OFFLINE -> Color.Gray
        }
        Box(Modifier.size(12.dp).clip(CircleShape).background(dot))
    }
}

// ------------------------------------------------------------------ login

@Composable
fun LoginScreen(ui: RadioUiState, activity: MainActivity) {
    val prefs = RadioController.prefs
    var callsign by rememberSaveable { mutableStateOf(prefs.lastCallsign) }
    var code by remember { mutableStateOf("") }
    var priority by remember { mutableStateOf("") }
    var asAdmin by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Image(painterResource(R.drawable.logo), null, Modifier.size(120.dp))
        Spacer(Modifier.height(8.dp))
        Text("เข้าสู่ระบบวิทยุ", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        ui.notice?.let { NoticeCard(it) }
        if (RadioController.hasSession) {
            Spacer(Modifier.height(12.dp))
            Button({ RadioController.powerOn(fromUser = true) }, Modifier.fillMaxWidth().height(56.dp), enabled = !ui.pending) {
                Icon(Icons.Default.PowerSettingsNew, null); Spacer(Modifier.width(8.dp))
                Text("เปิดวิทยุ (${prefs.lastCallsign.ifEmpty { "ล็อกอินเดิม" }})", fontSize = 17.sp)
            }
            TextButton({ RadioController.signOut() }) { Text("ออกจากระบบ / ใช้ชื่ออื่น") }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
        }
        OutlinedTextField(callsign, { callsign = it }, Modifier.fillMaxWidth(), label = { Text(if (asAdmin) "ชื่อเรียก (ผู้ดูแล)" else "ชื่อเรียก") }, singleLine = true)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(code, { code = it }, Modifier.fillMaxWidth(), label = { Text(if (asAdmin) "PIN ผู้ดูแล" else "รหัสเข้าใช้") },
            singleLine = true, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        if (!asAdmin) {
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(priority, { priority = it }, Modifier.fillMaxWidth(), label = { Text("รหัสสิทธิ์พิเศษ (ถ้ามี)") },
                singleLine = true, visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(top = 4.dp)) {
            Switch(asAdmin, { asAdmin = it }); Spacer(Modifier.width(8.dp)); Text("เข้าสู่ระบบผู้ดูแล (PIN)")
        }
        ui.loginError?.let { Text(it, color = RescueRed, modifier = Modifier.padding(vertical = 6.dp)) }
        Button(
            {
                activity.requestCorePermissions {
                    RadioController.login(callsign, code, if (asAdmin) "" else priority, asAdmin)
                }
            },
            Modifier.fillMaxWidth().height(56.dp), enabled = !ui.pending && callsign.isNotBlank() && code.isNotBlank(),
        ) { if (ui.pending) CircularProgressIndicator(Modifier.size(22.dp), color = Color.White) else Text("เปิดวิทยุ", fontSize = 18.sp) }
        Spacer(Modifier.height(12.dp))
        Text("เซิร์ฟเวอร์: ${prefs.serverUrl.removePrefix("https://")}", fontSize = 11.sp, color = Color.Gray)
    }
}

@Composable
fun NoticeCard(text: String) {
    Card(Modifier.fillMaxWidth().padding(vertical = 8.dp), colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF3E0))) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.Info, null, tint = MeterOrange); Spacer(Modifier.width(8.dp)); Text(text, Modifier.weight(1f))
            IconButton({ RadioController.clearNotice() }) { Icon(Icons.Default.Close, null) }
        }
    }
}

// ------------------------------------------------------------------ radio

@Composable
fun RadioScreen(ui: RadioUiState, onPowerOff: () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        ui.notice?.let { NoticeCard(it) }
        val chans = buildList {
            add(RadioChannel.MAIN); if (ui.zelloEnabled) add(RadioChannel.ZELLO); if (ui.backupEnabled) add(RadioChannel.BACKUP)
        }
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            chans.forEachIndexed { i, c ->
                SegmentedButton(ui.channel == c, { RadioController.selectChannel(c) }, SegmentedButtonDefaults.itemShape(i, chans.size)) {
                    Text(when (c) { RadioChannel.MAIN -> "ช่องหลัก"; RadioChannel.ZELLO -> "Zello"; RadioChannel.BACKUP -> "สำรอง" })
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        val copy = channelCopy(ui.channel)
        Text(copy.title, fontWeight = FontWeight.Bold, fontSize = 18.sp)
        Text(copy.detail, color = Color.Gray, fontSize = 13.sp, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        StatusCard(ui)
        Spacer(Modifier.height(12.dp))
        Meter("RX", ui.rx)
        Spacer(Modifier.height(6.dp))
        Meter("TX", if (ui.transmitting) ui.tx else 0.0)
        Spacer(Modifier.height(20.dp))
        PttButton(ui)
        ui.talkSecondsLeft?.let { if (it <= 15) Text("ตัดอัตโนมัติใน $it วินาที", color = RescueRed) }
        Spacer(Modifier.height(16.dp))
        OutlinedButton(onPowerOff, colors = ButtonDefaults.outlinedButtonColors(contentColor = RescueRed)) {
            Icon(Icons.Default.PowerSettingsNew, null); Spacer(Modifier.width(6.dp)); Text("ปิดวิทยุ")
        }
    }
}

@Composable
private fun StatusCard(ui: RadioUiState) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            val conn = when {
                ui.remoteOff -> "ผู้ดูแลสั่งปิดวิทยุ · รอคำสั่งเปิด"
                ui.connection == ConnectionState.RECONNECTING && ui.reconnectAttempt > 0 -> "กำลังต่อใหม่ (ครั้งที่ ${ui.reconnectAttempt})"
                else -> connectionLabel(ui.connection)
            }
            Text(conn, fontWeight = FontWeight.SemiBold)
            when {
                ui.transmitting -> Text("กำลังส่งเสียง…", color = RescueRed, fontWeight = FontWeight.Bold)
                ui.busyMessage != null -> Text(ui.busyMessage, color = MeterOrange, fontWeight = FontWeight.Bold)
                ui.activeSpeaker != null -> Text("${ui.activeSpeaker} กำลังพูด", color = MeterGreen, fontWeight = FontWeight.Bold)
                else -> Text("ช่องว่าง · พร้อมรับฟัง", color = Color.Gray)
            }
            if (ui.channel == RadioChannel.ZELLO) Text(zelloStatusText(ui.zello, ui.zelloEnabled), fontSize = 13.sp)
            if (ui.channel == RadioChannel.BACKUP) Text("ช่องสำรอง: ${ui.backupStatus.name.lowercase()}", fontSize = 13.sp)
            Text("ในช่อง ${ui.members.size} คน", fontSize = 13.sp, color = Color.Gray)
            ui.statusMessage?.let { Text(it, color = MeterOrange, fontSize = 13.sp) }
        }
    }
}

@Composable
fun Meter(label: String, level: Double) {
    val lit = LevelMeter.litSegments(level)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(32.dp), fontWeight = FontWeight.Bold)
        for (i in 0 until LevelMeter.SEGMENTS) {
            val on = i < lit
            val c = when (LevelMeter.segmentColor(i)) {
                LevelMeter.Color.GREEN -> MeterGreen; LevelMeter.Color.YELLOW -> MeterYellow
                LevelMeter.Color.ORANGE -> MeterOrange; LevelMeter.Color.RED -> MeterRed
            }
            Box(Modifier.weight(1f).height(18.dp).padding(horizontal = 2.dp).clip(RoundedCornerShape(3.dp)).background(if (on) c else MeterOff))
        }
    }
}

@Composable
private fun PttButton(ui: RadioUiState) {
    val color = when {
        ui.transmitting -> RescueRed
        !ui.pttEnabled -> Color.Gray
        else -> Navy
    }
    Box(
        Modifier.size(200.dp).clip(CircleShape).background(color)
            .pointerInput(Unit) {
                detectTapGestures(onPress = {
                    RadioController.pttDown("screen")
                    try { tryAwaitRelease() } finally { RadioController.pttUp("screen") }
                })
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Default.Mic, null, tint = Color.White, modifier = Modifier.size(56.dp))
            Text(if (ui.transmitting) "กำลังส่ง" else if (ui.pttEnabled) "กดค้างเพื่อพูด" else "ช่องไม่ว่าง", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
        }
    }
}

// ------------------------------------------------------------------ members

@Composable
fun MembersScreen(ui: RadioUiState) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("สมาชิกในช่อง (${ui.members.size})", fontWeight = FontWeight.Bold, fontSize = 18.sp)
        Spacer(Modifier.height(8.dp))
        if (ui.members.isEmpty()) Text("ยังไม่ได้เชื่อมต่อ", color = Color.Gray)
        ui.members.forEach { m ->
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    val dot = when (m.status) { MemberStatus.TALKING -> RescueRed; MemberStatus.RECONNECTING -> MeterYellow; MemberStatus.ONLINE -> MeterGreen }
                    Box(Modifier.size(10.dp).clip(CircleShape).background(dot)); Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(m.identity + if (m.isLocal) " (คุณ)" else "", fontWeight = FontWeight.SemiBold)
                        Text(m.role.label, fontSize = 12.sp, color = if (m.role == MemberRole.ADMIN) Navy else Color.Gray)
                    }
                    Text(when (m.status) { MemberStatus.TALKING -> "กำลังพูด"; MemberStatus.RECONNECTING -> "กำลังต่อใหม่"; MemberStatus.ONLINE -> "ออนไลน์" }, fontSize = 12.sp)
                }
            }
        }
    }
}

// ------------------------------------------------------------------ settings

@Composable
fun SettingsScreen(ui: RadioUiState, activity: MainActivity, open: (Screen) -> Unit) {
    val prefs = RadioController.prefs
    var volume by remember { mutableFloatStateOf(prefs.volume.toFloat()) }
    var noise by remember { mutableStateOf(prefs.noiseSuppression) }
    var endTone by remember { mutableStateOf(prefs.endTone) }
    var maxTalk by remember { mutableFloatStateOf(prefs.maxTalkSeconds.toFloat()) }
    var server by remember { mutableStateOf(prefs.serverUrl) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("ตั้งค่าวิทยุ", fontWeight = FontWeight.Bold, fontSize = 18.sp)
        Text("ความดังเสียงรับ ${volume.toInt()}%")
        Slider(volume, { volume = it }, valueRange = 0f..100f, onValueChangeFinished = { RadioController.setVolume(volume.toInt()) })
        SwitchRow("ตัดเสียงรบกวน (มีผลเมื่อต่อใหม่)", noise) { noise = it; RadioController.setNoiseSuppression(it) }
        SwitchRow("เสียงจบการพูด", endTone) { endTone = it; prefs.endTone = it }
        Text("ตัดการส่งอัตโนมัติเมื่อพูดเกิน ${maxTalk.toInt()} วินาที")
        Slider(maxTalk, { maxTalk = it }, valueRange = 30f..300f, steps = 26, onValueChangeFinished = { RadioController.setMaxTalk(maxTalk.toInt()) })
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        SettingsLink(Icons.Default.Keyboard, "PTT ขั้นสูง", "ปุ่มข้างเครื่อง / บลูทูธ / USB / หูฟัง") { open(Screen.PTT) }
        SettingsLink(Icons.Default.BatteryChargingFull, "ตรวจความพร้อม", "สิทธิ์ แบตเตอรี่ และคู่มือ vivo/ยี่ห้ออื่น") { open(Screen.READINESS) }
        if (ui.admin) SettingsLink(Icons.Default.AdminPanelSettings, "ผู้ดูแล", "นำออก / สั่งปิด-เปิดวิทยุ") { open(Screen.ADMIN) }
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        if (BuildConfig.TEST_HOOKS) {
            OutlinedTextField(server, { server = it }, Modifier.fillMaxWidth(), label = { Text("เซิร์ฟเวอร์ (debug)") }, singleLine = true)
            TextButton({ prefs.serverUrl = server }) { Text("บันทึกเซิร์ฟเวอร์") }
        } else Text("เซิร์ฟเวอร์: ${prefs.serverUrl}", fontSize = 12.sp, color = Color.Gray)
        Text("เวอร์ชัน ${BuildConfig.VERSION_NAME}", fontSize = 12.sp, color = Color.Gray)
        Spacer(Modifier.height(8.dp))
        OutlinedButton({ RadioController.signOut() }) { Text("ออกจากระบบ") }
    }
}

@Composable
fun SwitchRow(label: String, value: Boolean, sub: String? = null, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Text(label); sub?.let { Text(it, fontSize = 12.sp, color = Color.Gray) } }
        Switch(value, onChange)
    }
}

@Composable
private fun SettingsLink(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, sub: String, onClick: () -> Unit) {
    Card(onClick = onClick, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = Navy); Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) { Text(title, fontWeight = FontWeight.SemiBold); Text(sub, fontSize = 12.sp, color = Color.Gray) }
            Icon(Icons.Default.ChevronRight, null)
        }
    }
}

// ------------------------------------------------------------------ admin

@Composable
fun AdminScreen(ui: RadioUiState, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var result by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        BackRow("ผู้ดูแล", back)
        result?.let { NoticeCard(it) }
        Row {
            Button({ scope.launch { result = RadioController.adminPower(null, false) } }, colors = ButtonDefaults.buttonColors(containerColor = RescueRed)) { Text("ปิดวิทยุทุกเครื่อง") }
            Spacer(Modifier.width(8.dp))
            OutlinedButton({ scope.launch { result = RadioController.adminPower(null, true) } }) { Text("เปิดทุกเครื่อง") }
        }
        Text("คำสั่งเปิด/ปิดใช้กับแอป TAKBAIRESCUEPOC เท่านั้น (เว็บไม่รับคำสั่งนี้)", fontSize = 12.sp, color = Color.Gray)
        Spacer(Modifier.height(8.dp))
        ui.members.filter { !it.isLocal && it.role != MemberRole.ZELLO }.forEach { m ->
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Column(Modifier.padding(12.dp)) {
                    Text(m.identity, fontWeight = FontWeight.SemiBold); Text(m.role.label, fontSize = 12.sp, color = Color.Gray)
                    Row {
                        TextButton({ scope.launch { result = RadioController.adminPower(m.identity, false) } }) { Text("ปิดวิทยุ") }
                        TextButton({ scope.launch { result = RadioController.adminPower(m.identity, true) } }) { Text("เปิดวิทยุ") }
                        TextButton({ scope.launch { result = RadioController.adminKick(m.identity) } }) { Text("นำออก", color = RescueRed) }
                    }
                }
            }
        }
    }
}

@Composable
fun BackRow(title: String, back: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        IconButton(back) { Icon(Icons.AutoMirrored.Filled.ArrowBack, null) }
        Text(title, fontWeight = FontWeight.Bold, fontSize = 18.sp)
    }
}
