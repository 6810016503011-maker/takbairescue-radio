package th.takbairescue.radio.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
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
import th.takbairescue.radio.core.channelCopy
import th.takbairescue.radio.core.connectionLabel
import th.takbairescue.radio.core.zelloStatusText
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioUiState

enum class Screen { RADIO, MEMBERS, SETTINGS, PTT, READINESS, ADMIN }

private const val ORG = "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ"

@Composable
fun RadioApp(activity: MainActivity) {
    RadioTheme {
        val ui by RadioController.ui.collectAsStateWithLifecycle()
        var screen by rememberSaveable { mutableStateOf(if (RadioController.prefs.readinessSeen) Screen.RADIO else Screen.READINESS) }
        var confirmOff by activity.confirmOff
        val showLogin = !ui.wantOn && screen == Screen.RADIO
        BackHandler(enabled = screen in setOf(Screen.MEMBERS, Screen.SETTINGS, Screen.PTT, Screen.ADMIN)) {
            screen = if (screen == Screen.PTT || screen == Screen.ADMIN) Screen.SETTINGS else Screen.RADIO
        }
        Surface(Modifier.fillMaxSize(), color = WebBackground, contentColor = WebForeground) {
            Box(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                when {
                    screen == Screen.READINESS -> Column {
                        WebHeader("ตรวจความพร้อม", back = null)
                        ReadinessScreen(activity) { RadioController.prefs.readinessSeen = true; screen = Screen.RADIO }
                    }
                    screen == Screen.PTT -> PttAdvancedScreen { screen = Screen.SETTINGS }
                    screen == Screen.ADMIN -> AdminScreen(ui) { screen = Screen.SETTINGS }
                    showLogin -> LoginScreen(ui, activity)
                    screen == Screen.MEMBERS -> MembersScreen(ui) { screen = Screen.RADIO }
                    screen == Screen.SETTINGS -> SettingsScreen(ui, activity, open = { screen = it }) { screen = Screen.RADIO }
                    else -> RadioScreen(ui, open = { screen = it }, onPowerOff = { confirmOff = true })
                }
            }
        }
        if (confirmOff && ui.wantOn) {
            AlertDialog(
                onDismissRequest = { confirmOff = false },
                containerColor = WebCard,
                title = { Text("ปิดวิทยุ?", fontWeight = FontWeight.Bold) },
                text = { Text("ถ้าปิด จะไม่ได้รับเสียงจากช่องจนกว่าจะเปิดใหม่", color = WebMutedFg) },
                confirmButton = { TextButton({ confirmOff = false; RadioController.powerOff() }) { Text("ปิดวิทยุ", color = WebRed, fontWeight = FontWeight.Bold) } },
                dismissButton = { TextButton({ confirmOff = false }) { Text("ยกเลิก", color = WebForeground) } },
            )
        } else if (confirmOff) confirmOff = false
    }
}

// ------------------------------------------------------------------ shared web-style pieces

@Composable
fun BadgeLogo(size: Dp) {
    Box(Modifier.size(size).clip(CircleShape).background(Color.White), contentAlignment = Alignment.Center) {
        Image(painterResource(R.drawable.logo), null, Modifier.size(size * 0.78f))
    }
}

/** Web console header: badge + organisation + page title (with an optional back arrow). */
@Composable
fun WebHeader(title: String, back: (() -> Unit)?) {
    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (back != null) IconButton(back) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "กลับ", tint = WebForeground) }
            else Spacer(Modifier.width(8.dp))
            BadgeLogo(40.dp)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(ORG, fontSize = 12.sp, color = WebMutedFg, maxLines = 1)
                Text(title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = WebForeground, maxLines = 1)
            }
        }
        HorizontalDivider(color = WebBorder)
    }
}

/** Page heading like the web panels: gold org line, big title, muted subtitle. */
@Composable
fun PageHeading(title: String, sub: String) {
    Text(ORG, color = WebGold, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    Text(title, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = WebForeground, lineHeight = 34.sp)
    Text(sub, color = WebMutedFg, fontSize = 14.sp)
    Spacer(Modifier.height(16.dp))
}

@Composable
fun WebPanel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(WebCard)
            .border(1.dp, WebBorder, RoundedCornerShape(24.dp)).padding(16.dp),
        content = content,
    )
}

@Composable
fun BackRow(title: String, back: () -> Unit) {
    WebHeader(title, back)
    Spacer(Modifier.height(8.dp))
}

@Composable
fun SwitchRow(label: String, value: Boolean, sub: String? = null, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, fontWeight = FontWeight.SemiBold)
            sub?.let { Text(it, fontSize = 12.sp, color = WebMutedFg) }
        }
        Switch(value, onChange, colors = SwitchDefaults.colors(checkedThumbColor = WebOnPrimary, checkedTrackColor = WebGold))
    }
}

@Composable
fun NoticeCard(text: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp).clip(RoundedCornerShape(14.dp))
            .background(WebWarning.copy(alpha = 0.15f)).border(1.dp, WebWarning.copy(alpha = 0.4f), RoundedCornerShape(14.dp))
            .padding(start = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.Info, null, tint = WebWarning); Spacer(Modifier.width(8.dp))
        Text(text, Modifier.weight(1f), fontSize = 14.sp)
        IconButton({ RadioController.clearNotice() }) { Icon(Icons.Default.Close, "ปิด") }
    }
}

// ------------------------------------------------------------------ radio (gold card, matches the web)

private val OnGold = WebOnPrimary

@Composable
fun RadioScreen(ui: RadioUiState, open: (Screen) -> Unit, onPowerOff: () -> Unit) {
    val linked = ui.connection == ConnectionState.CONNECTED
    val ready = ui.pttEnabled
    var menu by remember { mutableStateOf(false) }
    val copy = channelCopy(ui.channel)
    val speaker = when {
        ui.transmitting -> "กำลังส่ง · ${ui.callsign ?: "เครื่องนี้"}"
        ui.activeSpeaker != null -> "กำลังพูด · ${ui.activeSpeaker}"
        linked -> "ไม่มีผู้พูด"
        else -> "ยังไม่มีข้อมูลผู้พูด"
    }
    Box(
        Modifier.fillMaxSize().padding(horizontal = 10.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(28.dp)).background(WebPrimary),
    ) {
        CompositionLocalProvider(LocalContentColor provides OnGold) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                Column(Modifier.padding(horizontal = 24.dp).padding(top = 22.dp, bottom = 22.dp)) {
                    // 1. room title + channel menu
                    Row(verticalAlignment = Alignment.Top) {
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.CellTower, null, Modifier.size(16.dp), tint = OnGold.copy(alpha = 0.7f))
                                Spacer(Modifier.width(8.dp))
                                Text(copy.title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = OnGold.copy(alpha = 0.7f))
                            }
                            Text(copy.detail, Modifier.padding(top = 8.dp), fontSize = 23.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 31.sp)
                        }
                        Box {
                            IconButton({ menu = true }) { Icon(Icons.Default.KeyboardArrowDown, "เมนูช่องสื่อสาร") }
                            RadioMenu(ui, menu, onDismiss = { menu = false }, open = { menu = false; open(it) })
                        }
                    }
                    // 2. status row
                    Spacer(Modifier.height(20.dp))
                    HorizontalDivider(color = OnGold.copy(alpha = 0.15f))
                    Row(Modifier.fillMaxWidth().padding(vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (ui.busyMessage != null) {
                            Text(ui.busyMessage, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        } else {
                            Box(Modifier.size(10.dp).clip(CircleShape).background(if (linked) WebGood else WebWarning))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                when {
                                    ui.remoteOff -> "ผู้ดูแลสั่งปิดวิทยุ"
                                    linked -> "เชื่อมต่อเสียงแล้ว"
                                    ui.connection == ConnectionState.RECONNECTING && ui.reconnectAttempt > 0 -> "กำลังต่อใหม่ (ครั้งที่ ${ui.reconnectAttempt})"
                                    ui.connection == ConnectionState.OFFLINE -> "ยังไม่มีการเชื่อมต่อเสียง"
                                    else -> connectionLabel(ui.connection)
                                },
                                fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                            )
                            Spacer(Modifier.width(20.dp))
                            Text(speaker, fontSize = 15.sp, color = OnGold.copy(alpha = 0.6f), maxLines = 1)
                        }
                    }
                    HorizontalDivider(color = OnGold.copy(alpha = 0.15f))
                    // 3. PTT + waves (noise suppression) button
                    Box(Modifier.fillMaxWidth().padding(top = 26.dp), contentAlignment = Alignment.Center) {
                        PttButton(ui, ready)
                        WavesButton(Modifier.align(Alignment.BottomStart).padding(start = 4.dp))
                    }
                    // 4. TX / RX meters
                    Row(Modifier.fillMaxWidth().padding(top = 18.dp, start = 8.dp, end = 8.dp)) {
                        MeterBar("TX", if (ui.transmitting) ui.tx else 0.0, Modifier.weight(1f))
                        Spacer(Modifier.width(16.dp))
                        MeterBar("RX", ui.rx, Modifier.weight(1f))
                    }
                    // 5. hint
                    Row(Modifier.fillMaxWidth().padding(top = 20.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Lock, null, Modifier.size(16.dp), tint = OnGold.copy(alpha = 0.8f))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            if (ready) "กดค้างไว้ขณะพูด แล้วปล่อยเมื่อพูดจบ" else "ปุ่มส่งเสียงจะพร้อมเมื่อเชื่อมต่อระบบวิทยุ",
                            fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = OnGold.copy(alpha = 0.8f), textAlign = TextAlign.Center,
                        )
                    }
                    ui.talkSecondsLeft?.let { if (it <= 15) CardNote("ตัดอัตโนมัติใน $it วินาที") }
                    ui.statusMessage?.let { CardNote(it) }
                    ui.notice?.let { n -> CardNote(n) { RadioController.clearNotice() } }
                }
                // 6. device status section
                HorizontalDivider(color = OnGold.copy(alpha = 0.15f))
                Column(Modifier.fillMaxWidth().background(OnGold.copy(alpha = 0.06f)).padding(horizontal = 24.dp, vertical = 22.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("สถานะเครื่อง", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = OnGold.copy(alpha = 0.7f))
                            Text(if (ui.powered) "เปิดใช้งานอยู่" else "ไม่ได้เปิดใช้งาน", Modifier.padding(top = 2.dp), fontSize = 21.sp, fontWeight = FontWeight.Bold)
                        }
                        Box(
                            Modifier.size(50.dp).clip(CircleShape).background(OnGold.copy(alpha = 0.10f)).clickable { menu = true },
                            contentAlignment = Alignment.Center,
                        ) { Icon(Icons.Default.Sensors, "ช่องสื่อสาร", Modifier.size(22.dp)) }
                    }
                    Spacer(Modifier.height(18.dp))
                    MiniStatus(Icons.Default.SignalCellularAlt, "สัญญาณวิทยุ", if (linked) "เชื่อมต่อแล้ว" else connectionLabel(ui.connection))
                    MiniStatus(Icons.Default.Mic, "ไมโครโฟน", if (ui.transmitting) "กำลังส่ง" else "ปิดอยู่")
                    MiniStatus(Icons.Default.Group, "สมาชิกในช่อง", if (linked) "${ui.members.size} คน" else "ยังไม่มีข้อมูล") { open(Screen.MEMBERS) }
                    // 7. power button (logout lives in Settings)
                    Spacer(Modifier.height(14.dp))
                    Button(
                        { if (ui.remoteOff || !ui.wantOn) RadioController.powerOn(fromUser = true) else onPowerOff() },
                        Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = WebSecondary, contentColor = WebForeground),
                    ) {
                        Icon(Icons.Default.Lock, null, Modifier.size(18.dp)); Spacer(Modifier.width(10.dp))
                        Text(if (ui.remoteOff) "เปิดวิทยุ" else "ปิดวิทยุ", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun CardNote(text: String, onClose: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().padding(top = 10.dp).clip(RoundedCornerShape(12.dp)).background(OnGold.copy(alpha = 0.08f))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, Modifier.weight(1f), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF8A1F18))
        if (onClose != null) Icon(Icons.Default.Close, "ปิด", Modifier.size(18.dp).clickable(onClick = onClose))
    }
}

@Composable
private fun RadioMenu(ui: RadioUiState, expanded: Boolean, onDismiss: () -> Unit, open: (Screen) -> Unit) {
    DropdownMenu(expanded, onDismiss, containerColor = WebCard, shape = RoundedCornerShape(18.dp)) {
        Text("ช่องสื่อสาร", Modifier.padding(horizontal = 16.dp, vertical = 6.dp), fontSize = 12.sp, color = WebMutedFg)
        listOf(
            Triple(RadioChannel.MAIN, "ช่องหลัก", true),
            Triple(RadioChannel.BACKUP, "ช่องสื่อสารสำรอง", ui.backupEnabled),
            Triple(RadioChannel.ZELLO, "Zello", ui.zelloEnabled),
        ).forEach { (c, label, enabled) ->
            DropdownMenuItem(
                text = {
                    Column {
                        Text(label, fontWeight = FontWeight.SemiBold, color = if (enabled) WebForeground else WebMutedFg)
                        if (c == RadioChannel.ZELLO) Text(zelloStatusText(ui.zello, ui.zelloEnabled), fontSize = 12.sp, color = WebMutedFg)
                        if (c == RadioChannel.BACKUP && !enabled) Text("ยังไม่ได้ตั้งค่าช่องสำรอง", fontSize = 12.sp, color = WebMutedFg)
                    }
                },
                onClick = { RadioController.selectChannel(c); onDismiss() },
                enabled = enabled,
                trailingIcon = { if (ui.channel == c) Icon(Icons.Default.Check, null, tint = WebGold) },
            )
        }
        HorizontalDivider(color = WebBorder)
        MenuLink(Icons.Default.Groups, "กำลังพล (${ui.members.size})") { open(Screen.MEMBERS) }
        MenuLink(Icons.Default.Tune, "ตั้งค่าวิทยุ") { open(Screen.SETTINGS) }
        MenuLink(Icons.Default.Keyboard, "PTT ขั้นสูง") { open(Screen.PTT) }
        MenuLink(Icons.Default.BatteryChargingFull, "ตรวจความพร้อม") { open(Screen.READINESS) }
        if (ui.admin) MenuLink(Icons.Default.AdminPanelSettings, "ผู้ดูแล") { open(Screen.ADMIN) }
    }
}

@Composable
private fun MenuLink(icon: ImageVector, label: String, onClick: () -> Unit) {
    DropdownMenuItem(text = { Text(label, color = WebForeground) }, onClick = onClick, leadingIcon = { Icon(icon, null, tint = WebGold) })
}

@Composable
private fun PttButton(ui: RadioUiState, ready: Boolean) {
    val busy = ui.busyMessage != null
    val fill = if (ready) WebRed else OnGold.copy(alpha = 0.10f)
    val content = if (ready) WebOnRed else OnGold.copy(alpha = 0.65f)
    Box(
        Modifier.size(228.dp)
            .then(if (ready) Modifier.shadow(28.dp, CircleShape, ambientColor = WebRed, spotColor = WebRed) else Modifier)
            .clip(CircleShape).background(fill)
            .border(6.dp, if (ui.transmitting) WebOnRed.copy(alpha = 0.7f) else OnGold.copy(alpha = 0.2f), CircleShape)
            .pointerInput(Unit) {
                detectTapGestures(onPress = {
                    RadioController.pttDown("screen")
                    try { tryAwaitRelease() } finally { RadioController.pttUp("screen") }
                })
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(if (ready) Icons.Default.Mic else Icons.Default.Lock, null, Modifier.size(if (ready) 26.dp else 30.dp), tint = content)
            Spacer(Modifier.height(6.dp))
            Text(
                when { ui.transmitting -> "กำลังพูด"; ready -> "กดค้างเพื่อพูด"; busy -> "ช่องไม่ว่าง"; else -> "ยังไม่พร้อม" },
                color = content, fontWeight = FontWeight.ExtraBold, fontSize = 19.sp,
            )
        }
    }
}

/** Small round waves button (noise suppression on/off for the mic). */
@Composable
private fun WavesButton(modifier: Modifier) {
    var on by remember { mutableStateOf(RadioController.prefs.noiseSuppression) }
    Box(
        modifier.size(46.dp).clip(CircleShape).background(OnGold.copy(alpha = if (on) 0.62f else 0.14f))
            .clickable { on = !on; RadioController.setNoiseSuppression(on) },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Default.Waves, if (on) "ลดเสียงรบกวน: เปิด" else "ลดเสียงรบกวน: ปิด", Modifier.size(22.dp), tint = if (on) WebPrimary.copy(alpha = 0.9f) else OnGold) }
}

@Composable
private fun MeterBar(label: String, level: Double, modifier: Modifier) {
    val lit = LevelMeter.litSegments(level)
    Column(modifier) {
        Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = OnGold.copy(alpha = 0.8f))
        Spacer(Modifier.height(5.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            for (i in 0 until LevelMeter.SEGMENTS) {
                val c = when (LevelMeter.segmentColor(i)) {
                    LevelMeter.Color.GREEN -> MeterGreen; LevelMeter.Color.YELLOW -> MeterYellow
                    LevelMeter.Color.ORANGE -> MeterOrange; LevelMeter.Color.RED -> MeterRed
                }
                Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(2.dp)).background(if (i < lit) c else c.copy(alpha = 0.25f)))
            }
        }
    }
}

@Composable
private fun MiniStatus(icon: ImageVector, title: String, detail: String, onClick: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 12.dp).clip(RoundedCornerShape(18.dp))
            .background(OnGold.copy(alpha = 0.06f)).border(1.dp, OnGold.copy(alpha = 0.10f), RoundedCornerShape(18.dp))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 16.dp, vertical = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(17.dp), tint = Color(0xFFE3C35F))
        Spacer(Modifier.width(12.dp))
        Text(title, Modifier.weight(1f), fontSize = 15.sp, color = OnGold.copy(alpha = 0.75f))
        Text(detail, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

// ------------------------------------------------------------------ login (web sheet style)

private val SheetText = Color(0xFF121A2E)
private val SheetMuted = Color(0xFF5B6478)
private val SheetBorder = Color(0xFFD5DAE5)
private val SheetPrimary = Color(0xFF1C2650)

@Composable
private fun SheetField(value: String, onChange: (String) -> Unit, password: Boolean = false, placeholder: String? = null) {
    OutlinedTextField(
        value, onChange, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(14.dp),
        placeholder = placeholder?.let { { Text(it, color = SheetMuted) } },
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = if (password) KeyboardOptions(keyboardType = KeyboardType.Password) else KeyboardOptions.Default,
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = SheetText, unfocusedTextColor = SheetText, cursorColor = SheetPrimary,
            focusedContainerColor = Color.White, unfocusedContainerColor = Color.White,
            focusedBorderColor = Color(0xFF8C9BB5), unfocusedBorderColor = SheetBorder,
        ),
    )
}

@Composable
private fun SheetLabel(text: String, sub: String? = null) {
    Spacer(Modifier.height(14.dp))
    Text(text, color = SheetText, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
    sub?.let { Text(it, color = SheetMuted, fontSize = 13.sp) }
    Spacer(Modifier.height(6.dp))
}

@Composable
fun LoginScreen(ui: RadioUiState, activity: MainActivity) {
    val prefs = RadioController.prefs
    var callsign by rememberSaveable { mutableStateOf(prefs.lastCallsign) }
    var code by remember { mutableStateOf("") }
    var priority by remember { mutableStateOf("") }
    var asAdmin by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        WebHeader("วิทยุ", back = null)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp)) {
            ui.notice?.let { NoticeCard(it) }
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(Color.White).padding(20.dp)) {
                BadgeLogo(60.dp)
                Spacer(Modifier.height(14.dp))
                Text("เข้าสู่ระบบวิทยุ", color = SheetText, fontWeight = FontWeight.Bold, fontSize = 21.sp)
                Text("ใส่ชื่อเรียกและรหัสเข้าเครื่องที่ผู้ดูแลแจกไว้ ชื่อเรียกจะแสดงบนช่องเสียง และต้องไม่ซ้ำกับคนอื่น", color = SheetMuted, fontSize = 14.sp)
                if (RadioController.hasSession) {
                    Spacer(Modifier.height(14.dp))
                    Button(
                        { RadioController.powerOn(fromUser = true) }, Modifier.fillMaxWidth().height(52.dp), enabled = !ui.pending,
                        shape = RoundedCornerShape(16.dp), colors = ButtonDefaults.buttonColors(containerColor = SheetPrimary, contentColor = Color.White),
                    ) { Text("เปิดวิทยุ (${prefs.lastCallsign.ifEmpty { "ล็อกอินเดิม" }})", fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
                    TextButton({ RadioController.signOut() }, Modifier.align(Alignment.CenterHorizontally)) { Text("ใช้ชื่ออื่น / ออกจากระบบ", color = SheetPrimary) }
                    HorizontalDivider(color = SheetBorder)
                }
                SheetLabel(if (asAdmin) "ชื่อเรียก (ผู้ดูแล)" else "ชื่อเรียก")
                SheetField(callsign, { callsign = it })
                SheetLabel(if (asAdmin) "PIN ผู้ดูแล" else "รหัสเข้าเครื่อง", if (asAdmin) null else "รหัสทีม หรือรหัสส่วนตัวที่ผู้ดูแลตั้งให้")
                SheetField(code, { code = it }, password = true)
                Row(Modifier.fillMaxWidth().padding(top = 8.dp).clickable { asAdmin = !asAdmin }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(asAdmin, { asAdmin = it }, colors = CheckboxDefaults.colors(checkedColor = SheetPrimary, uncheckedColor = SheetMuted, checkmarkColor = Color.White))
                    Text("เข้าเป็นผู้ดูแล", color = SheetText, fontSize = 15.sp)
                }
                if (!asAdmin) {
                    SheetLabel("รหัสสิทธิ์พิเศษ")
                    SheetField(priority, { priority = it }, password = true, placeholder = "เว้นว่างถ้าเป็นสมาชิกทั่วไป")
                }
                ui.loginError?.let { Text(it, color = Color(0xFFB42318), fontSize = 14.sp, modifier = Modifier.padding(top = 10.dp)) }
                Spacer(Modifier.height(18.dp))
                Button(
                    { activity.requestCorePermissions { RadioController.login(callsign, code, if (asAdmin) "" else priority, asAdmin) } },
                    Modifier.fillMaxWidth().height(52.dp), enabled = !ui.pending && callsign.isNotBlank() && code.isNotBlank(),
                    shape = RoundedCornerShape(16.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = SheetPrimary, contentColor = Color.White,
                        disabledContainerColor = SheetPrimary.copy(alpha = 0.45f), disabledContentColor = Color.White.copy(alpha = 0.8f)),
                ) {
                    if (ui.pending) CircularProgressIndicator(Modifier.size(22.dp), color = Color.White, strokeWidth = 2.dp)
                    else Text("เปิดวิทยุ", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            Text("เซิร์ฟเวอร์: ${prefs.serverUrl.removePrefix("https://")}", Modifier.fillMaxWidth().padding(top = 12.dp),
                fontSize = 11.sp, color = WebMutedFg, textAlign = TextAlign.Center)
        }
    }
}

// ------------------------------------------------------------------ members

@Composable
fun MembersScreen(ui: RadioUiState, back: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        WebHeader("กำลังพล", back)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
            PageHeading("สมาชิกในช่อง", "คนที่อยู่ในช่องตอนนี้")
            WebPanel {
                if (ui.members.isEmpty()) Text("ยังไม่ได้เชื่อมต่อ", color = WebMutedFg, modifier = Modifier.padding(8.dp))
                ui.members.forEach { m ->
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = 5.dp).clip(RoundedCornerShape(18.dp))
                            .border(1.dp, WebBorder, RoundedCornerShape(18.dp)).background(WebMuted.copy(alpha = 0.35f))
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(m.identity + if (m.isLocal) " (คุณ)" else "", fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                            Text(m.role.label, fontSize = 13.sp, color = if (m.role == MemberRole.ADMIN) WebGold else WebMutedFg)
                        }
                        val (label, color) = when (m.status) {
                            MemberStatus.TALKING -> "กำลังพูด" to WebRed
                            MemberStatus.RECONNECTING -> "กำลังต่อใหม่" to WebWarning
                            MemberStatus.ONLINE -> "ออนไลน์" to WebMutedFg
                        }
                        Text(label, fontSize = 14.sp, color = color, fontWeight = if (m.status == MemberStatus.TALKING) FontWeight.Bold else FontWeight.Normal)
                    }
                }
            }
        }
    }
}

// ------------------------------------------------------------------ settings (logout lives here)

@Composable
fun SettingsScreen(ui: RadioUiState, activity: MainActivity, open: (Screen) -> Unit, back: () -> Unit) {
    val prefs = RadioController.prefs
    var volume by remember { mutableFloatStateOf(prefs.volume.toFloat()) }
    var noise by remember { mutableStateOf(prefs.noiseSuppression) }
    var endTone by remember { mutableStateOf(prefs.endTone) }
    var maxTalk by remember { mutableFloatStateOf(prefs.maxTalkSeconds.toFloat()) }
    var server by remember { mutableStateOf(prefs.serverUrl) }
    val sliderColors = SliderDefaults.colors(thumbColor = WebGold, activeTrackColor = WebGold, inactiveTrackColor = WebMuted)
    Column(Modifier.fillMaxSize()) {
        WebHeader("ตั้งค่าวิทยุ", back)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
            PageHeading("ตั้งค่าวิทยุ", "เสียง การเชื่อมต่อ และข้อมูลอุปกรณ์")
            WebPanel {
                Text("เสียง", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Text("ตั้งค่าบนอุปกรณ์นี้", color = WebMutedFg, fontSize = 13.sp)
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.AutoMirrored.Filled.VolumeUp, null, tint = WebGold)
                    Slider(volume, { volume = it }, Modifier.weight(1f).padding(horizontal = 8.dp), valueRange = 0f..100f,
                        onValueChangeFinished = { RadioController.setVolume(volume.toInt()) }, colors = sliderColors)
                    Text("${volume.toInt()}%", fontWeight = FontWeight.SemiBold)
                }
                HorizontalDivider(Modifier.padding(vertical = 8.dp), color = WebBorder)
                SwitchRow("ลดเสียงรบกวนไมโครโฟน", noise, "มีผลเมื่อเชื่อมต่อใหม่") { noise = it; RadioController.setNoiseSuppression(it) }
                SwitchRow("เสียงจบการพูด", endTone) { endTone = it; prefs.endTone = it }
                Text("ตัดการส่งอัตโนมัติเมื่อพูดเกิน ${maxTalk.toInt()} วินาที", Modifier.padding(top = 6.dp), fontWeight = FontWeight.SemiBold)
                Slider(maxTalk, { maxTalk = it }, valueRange = 30f..300f, steps = 26,
                    onValueChangeFinished = { RadioController.setMaxTalk(maxTalk.toInt()) }, colors = sliderColors)
            }
            Spacer(Modifier.height(14.dp))
            WebPanel {
                SettingsLink(Icons.Default.Keyboard, "PTT ขั้นสูง", "ปุ่มข้างเครื่อง / บลูทูธ / USB / หูฟัง") { open(Screen.PTT) }
                SettingsLink(Icons.Default.BatteryChargingFull, "ตรวจความพร้อม", "สิทธิ์ แบตเตอรี่ และคู่มือ vivo/ยี่ห้ออื่น") { open(Screen.READINESS) }
                if (ui.admin) SettingsLink(Icons.Default.AdminPanelSettings, "ผู้ดูแล", "นำออก / สั่งปิด-เปิดวิทยุ") { open(Screen.ADMIN) }
            }
            Spacer(Modifier.height(14.dp))
            WebPanel {
                Text("บัญชี", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Text(ui.callsign?.let { "เข้าสู่ระบบเป็น $it" } ?: "ยังไม่ได้เข้าสู่ระบบ", color = WebMutedFg, fontSize = 13.sp)
                Spacer(Modifier.height(12.dp))
                OutlinedButton(
                    { RadioController.signOut() }, Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, WebRed.copy(alpha = 0.6f)), colors = ButtonDefaults.outlinedButtonColors(contentColor = WebRed),
                ) { Icon(Icons.AutoMirrored.Filled.Logout, null); Spacer(Modifier.width(8.dp)); Text("ออกจากระบบ", fontWeight = FontWeight.SemiBold) }
            }
            Spacer(Modifier.height(14.dp))
            if (BuildConfig.TEST_HOOKS) {
                OutlinedTextField(server, { server = it }, Modifier.fillMaxWidth(), label = { Text("เซิร์ฟเวอร์ (debug)") }, singleLine = true)
                TextButton({ prefs.serverUrl = server }) { Text("บันทึกเซิร์ฟเวอร์") }
            } else Text("เซิร์ฟเวอร์: ${prefs.serverUrl}", fontSize = 12.sp, color = WebMutedFg)
            Text("เวอร์ชัน ${BuildConfig.VERSION_NAME}", fontSize = 12.sp, color = WebMutedFg)
        }
    }
}

@Composable
private fun SettingsLink(icon: ImageVector, title: String, sub: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(WebMuted), contentAlignment = Alignment.Center) { Icon(icon, null, tint = WebGold) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) { Text(title, fontWeight = FontWeight.SemiBold); Text(sub, fontSize = 12.sp, color = WebMutedFg) }
        Icon(Icons.Default.ChevronRight, null, tint = WebMutedFg)
    }
}

// ------------------------------------------------------------------ admin

@Composable
fun AdminScreen(ui: RadioUiState, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var result by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize()) {
        WebHeader("ผู้ดูแล", back)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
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
}
