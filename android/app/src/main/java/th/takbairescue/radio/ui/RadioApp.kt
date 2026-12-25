package th.takbairescue.radio.ui

import android.content.Intent
import android.net.Uri

import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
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
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material.icons.outlined.WarningAmber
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import th.takbairescue.radio.BuildConfig
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.R
import th.takbairescue.radio.core.ConnectionState
import th.takbairescue.radio.core.isQuotaStatusMessage
import th.takbairescue.radio.core.userFacingStatusMessage
import th.takbairescue.radio.core.LevelMeter
import th.takbairescue.radio.core.AdminRoster
import th.takbairescue.radio.core.KnownMember
import th.takbairescue.radio.core.MemberRole
import th.takbairescue.radio.core.MemberStatus
import th.takbairescue.radio.core.RadioChannel
import th.takbairescue.radio.core.channelCopy
import th.takbairescue.radio.core.connectionLabel
import th.takbairescue.radio.core.zelloStatusText
import th.takbairescue.radio.radio.BackupStatus
import th.takbairescue.radio.radio.ProfileStore
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.dispatch.ReplayRecorder
import th.takbairescue.radio.radio.RadioUiState
import th.takbairescue.radio.radio.TonePlayer

enum class Screen { RADIO, CHANNELS, LOG, MEMBERS, PROFILE, SETTINGS, PTT, READINESS, ADMIN, CHAT }

private const val ORG = "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ"

/** Bottom tab bar, same five items and order as the web console (console.tsx `navigation`). */
private data class Tab(val screen: Screen, val label: String, val icon: ImageVector)

private val TABS = listOf(
    Tab(Screen.RADIO, "วิทยุ", Icons.Default.Sensors),
    Tab(Screen.CHANNELS, "ช่องสื่อสาร", Icons.Default.CellTower),
    Tab(Screen.LOG, "บันทึกการสื่อสาร", Icons.Default.ShowChart),
    Tab(Screen.MEMBERS, "กำลังพล", Icons.Outlined.Group),
    Tab(Screen.SETTINGS, "ตั้งค่าวิทยุ", Icons.Default.Tune),
)

@Composable
fun RadioApp(activity: MainActivity) {
    LaunchedEffect(Unit) { ThemeState.night = RadioController.prefs.nightMode }
    LaunchedEffect(ThemeState.night) {
        val bar = if (ThemeState.night) SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        else SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
        activity.enableEdgeToEdge(bar, bar)
    }
    RadioTheme {
        val ui by RadioController.ui.collectAsStateWithLifecycle()
        var screen by rememberSaveable { mutableStateOf(if (RadioController.prefs.readinessSeen) Screen.RADIO else Screen.READINESS) }
        var confirmOff by activity.confirmOff
        var showAlert by remember { mutableStateOf(false) }
        val chatUi by th.takbairescue.radio.radio.ChatStore.ui.collectAsStateWithLifecycle()
        val memberReady = RadioController.prefs.memberStatus == "approved" && RadioController.prefs.memberProfileComplete
        val adminSession = ui.admin && RadioController.hasSession
        val showLogin = !ui.wantOn && screen == Screen.RADIO && !memberReady && !adminSession
        LaunchedEffect(chatUi.openRequested) {
            if (chatUi.openRequested && RadioController.prefs.session.isNotEmpty()) screen = Screen.CHAT
        }
        val openFloatingSettings by activity.openFloatingSettings
        LaunchedEffect(openFloatingSettings) {
            if (openFloatingSettings) {
                screen = Screen.SETTINGS
                activity.openFloatingSettings.value = false
            }
        }
        BackHandler(enabled = screen in setOf(Screen.CHANNELS, Screen.LOG, Screen.MEMBERS, Screen.PROFILE, Screen.SETTINGS, Screen.PTT, Screen.ADMIN, Screen.CHAT)) {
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
                    screen == Screen.CHAT -> ChatScreen(ui, activity) { screen = Screen.RADIO }
                    showLogin -> MemberGateScreen(ui, activity)
                    else -> Column(Modifier.fillMaxSize()) {
                        ConsoleHeader(
                            title = TABS.firstOrNull { it.screen == screen }?.label ?: "วิทยุ",
                            ui = ui, current = screen, open = { screen = it }, onBell = { showAlert = true },
                        )
                        Box(Modifier.weight(1f).fillMaxWidth()) {
                            when (screen) {
                                Screen.CHANNELS -> ChannelsScreen(ui) { screen = Screen.RADIO }
                                Screen.LOG -> LogScreen()
                                Screen.MEMBERS -> MembersScreen(ui)
                                Screen.PROFILE -> ProfileScreen(ui)
                                Screen.SETTINGS -> SettingsScreen(ui, activity, open = { screen = it })
                                else -> RadioScreen(
                                    ui,
                                    chatUnread = chatUi.unread,
                                    onChannels = { screen = Screen.CHANNELS },
                                    onPowerOff = { confirmOff = true },
                                    onOpenChat = { screen = Screen.CHAT },
                                )
                            }
                        }
                        BottomTabs(screen) { screen = it }
                    }
                }
            }
        }
        if (showAlert) {
            AlertDialog(
                onDismissRequest = { showAlert = false },
                containerColor = WebCard,
                icon = { Icon(Icons.Outlined.Notifications, null, tint = WebGold) },
                title = { Text("ช่องทางฉุกเฉินยังไม่พร้อม", fontWeight = FontWeight.Bold) },
                text = { Text("ระบบรับแจ้งเหตุและส่งสัญญาณฉุกเฉินยังไม่ได้เชื่อมต่อ กรุณาใช้ช่องทางฉุกเฉินของหน่วยงานที่ใช้งานได้จริงในขณะนี้", color = WebMutedFg) },
                confirmButton = { TextButton({ showAlert = false }) { Text("รับทราบ", color = WebForeground, fontWeight = FontWeight.SemiBold) } },
            )
        }
        ui.announcement?.let { item ->
            AlertDialog(
                onDismissRequest = { },
                containerColor = WebCard,
                icon = { Icon(Icons.Outlined.Notifications, null, tint = if (item.priority) WebRed else WebGold) },
                title = { Text(if (item.priority) "ประกาศด่วน" else "ประกาศ", fontWeight = FontWeight.Bold) },
                text = { Text(item.text, color = WebForeground) },
                confirmButton = { TextButton({ RadioController.ackAnnouncement() }) { Text("รับทราบ", color = WebForeground, fontWeight = FontWeight.SemiBold) } },
            )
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

/** Web console top bar: menu, badge, organisation + page title, day/night and notification buttons. */
@Composable
private fun ConsoleHeader(title: String, ui: RadioUiState, current: Screen, open: (Screen) -> Unit, onBell: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Column {
        Row(Modifier.fillMaxWidth().height(72.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box {
                IconButton({ menu = true }) { Icon(Icons.Default.Menu, "เปิดเมนู", tint = WebForeground) }
                DropdownMenu(menu, { menu = false }, containerColor = WebCard, shape = RoundedCornerShape(18.dp)) {
                    TABS.forEach { t ->
                        DropdownMenuItem(
                            text = { Text(t.label, color = if (t.screen == current) WebGold else WebForeground, fontWeight = if (t.screen == current) FontWeight.Bold else FontWeight.Normal) },
                            onClick = { menu = false; open(t.screen) },
                            leadingIcon = { Icon(t.icon, null, tint = if (t.screen == current) WebGold else WebMutedFg) },
                        )
                    }
                    HorizontalDivider(color = WebBorder)
                    MenuLink(Icons.Default.Person, "โปรไฟล์ของฉัน") { menu = false; open(Screen.PROFILE) }
                    MenuLink(Icons.Default.Keyboard, "PTT ขั้นสูง") { menu = false; open(Screen.PTT) }
                    MenuLink(Icons.Default.BatteryChargingFull, "ตรวจความพร้อม") { menu = false; open(Screen.READINESS) }
                    if (ui.admin) MenuLink(Icons.Default.AdminPanelSettings, "ผู้ดูแล") { menu = false; open(Screen.ADMIN) }
                }
            }
            Spacer(Modifier.width(4.dp))
            BadgeLogo(40.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(ORG, fontSize = 12.sp, color = WebMutedFg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(title, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = WebForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton({ ThemeState.night = !ThemeState.night; RadioController.prefs.nightMode = ThemeState.night }) {
                Icon(if (ThemeState.night) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                    if (ThemeState.night) "ใช้ธีมกลางวัน" else "ใช้ธีมกลางคืน", tint = WebForeground)
            }
            IconButton(onBell) { Icon(Icons.Outlined.Notifications, "การแจ้งเตือน", tint = WebForeground) }
        }
        HorizontalDivider(color = WebBorder)
    }
}

@Composable
private fun BottomTabs(current: Screen, open: (Screen) -> Unit) {
    Column(Modifier.fillMaxWidth().background(WebNavBar)) {
        HorizontalDivider(color = WebBorder)
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp)) {
            TABS.forEach { t ->
                val active = t.screen == current
                Column(
                    Modifier.weight(1f).height(60.dp).clip(RoundedCornerShape(18.dp))
                        .background(if (active) WebGold else Color.Transparent)
                        .clickable { open(t.screen) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    val c = if (active) WebOnGold else WebMutedFg
                    Icon(t.icon, null, Modifier.size(20.dp), tint = c)
                    Spacer(Modifier.height(5.dp))
                    Text(t.label, fontSize = 10.5.sp, lineHeight = 13.sp, color = c, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal)
                }
            }
        }
    }
}

// ------------------------------------------------------------------ shared web-style pieces

/** Official shield logo. Never circle-crop; keep the 0.66:1 aspect and fit the full artwork. */
private const val LogoAspect = 0.6606f

@Composable
fun BadgeLogo(size: Dp) {
    Image(
        painterResource(R.drawable.logo_shield),
        contentDescription = null,
        modifier = Modifier.height(size).aspectRatio(LogoAspect),
        contentScale = ContentScale.Fit,
    )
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
fun UpdateCard(version: String, url: String, mandatory: Boolean = false, busy: Boolean = false, error: String? = null) {
    val ctx = LocalContext.current
    val bg = if (mandatory) Color(0xFFFFE4E4) else WebWarning.copy(alpha = 0.15f)
    val border = if (mandatory) Color(0xFFB42318).copy(alpha = 0.55f) else WebWarning.copy(alpha = 0.4f)
    val fg = if (mandatory) Color(0xFF8A1C12) else WebWarning
    val message = when {
        busy -> "กำลังดาวน์โหลดเวอร์ชัน $version…"
        !error.isNullOrBlank() -> error
        mandatory -> "จำเป็นต้องอัปเดตเป็นเวอร์ชัน $version — แตะเพื่อติดตั้ง"
        else -> "มีแอปเวอร์ชันใหม่ $version — แตะเพื่อดาวน์โหลดและติดตั้ง"
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                .background(bg).border(1.dp, border, RoundedCornerShape(14.dp))
                .clickable(enabled = !busy) { RadioController.installUpdate(ctx) }
                .padding(start = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Default.Info, null, tint = fg); Spacer(Modifier.width(8.dp))
            Text(message, Modifier.weight(1f), fontSize = 14.sp, fontWeight = if (mandatory) FontWeight.SemiBold else FontWeight.Normal, color = if (mandatory) fg else Color.Unspecified)
            IconButton({ RadioController.dismissUpdate() }) { Icon(Icons.Default.Close, "ปิด") }
        }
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

// ------------------------------------------------------------------ radio (gold card, exactly the reference screenshot)

private val OnGold: Color get() = WebOnPrimary

/**
 * The radio tab holds the room title + chevron, connection/speaker row,
 * "เปิดพูดอัตโนมัติ", the PTT button, RX/TX meters, the hint line, and the "ปิดวิทยุ" button.
 * The circular chat button sits in the top-right of the gold card, beside the VOX row.
 */
@Composable
fun RadioScreen(ui: RadioUiState, chatUnread: Int, onChannels: () -> Unit, onPowerOff: () -> Unit, onOpenChat: () -> Unit) {
    val linked = ui.linkUp || ui.connection == ConnectionState.CONNECTED
    val ready = ui.pttEnabled
    val ctx = LocalContext.current
    val checks = readiness(ctx)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 12.dp)) {
        if (ui.updateVersion != null && ui.updateUrl != null) {
            UpdateCard(ui.updateVersion!!, ui.updateUrl!!, ui.updateMandatory, ui.updateBusy, ui.updateError)
        }
        if (ui.wantOn && (!checks.battery || checks.backgroundRestricted)) {
            Text(
                "วิทยุอาจถูกปิดตอนพักหน้าจอ แตะเพื่อตั้งค่าให้ทำงานต่อเนื่อง (ยกเว้นแบตเตอรี่ / ไม่จำกัดพื้นหลัง)",
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFFFFF4D6))
                    .clickable { if (!checks.battery) requestIgnoreBattery(ctx) else openAppDetails(ctx) }
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF5C4A12), textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(8.dp))
        }
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(WebPrimary)) {
            CompositionLocalProvider(LocalContentColor provides OnGold) {
                TalkerHero(ui, onChannels)
                Box(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(horizontal = 16.dp)) {
                    Column(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Row(
                            Modifier.height(40.dp).clip(RoundedCornerShape(50))
                                .background(if (ui.vox) OnGold.copy(alpha = 0.12f) else Color.Transparent)
                                .clickable { RadioController.setVox(!ui.vox) }.padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Outlined.Mic, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(if (ui.vox) "ปิดพูดอัตโนมัติ" else "เปิดพูดอัตโนมัติ", fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
                        }
                        Spacer(Modifier.height(12.dp))
                        PttButton(ui, ready)
                        Spacer(Modifier.height(14.dp))
                        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            MeterBar("RX", ui.rx)
                            MeterBar("TX", if (ui.transmitting) ui.tx else 0.0)
                        }
                        ReplayDock()
                        Row(Modifier.padding(top = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Lock, null, Modifier.size(16.dp), tint = OnGold.copy(alpha = 0.8f))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                when {
                                    ui.talkSecondsLeft != null && ui.talkSecondsLeft <= 15 -> "ตัดอัตโนมัติใน ${ui.talkSecondsLeft} วินาที"
                                    ready -> "กดค้างไว้ขณะพูด แล้วปล่อยเมื่อพูดจบ"
                                    else -> "ปุ่มส่งเสียงจะพร้อมเมื่อเชื่อมต่อระบบวิทยุ"
                                },
                                fontSize = 14.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = OnGold.copy(alpha = 0.8f), textAlign = TextAlign.Center,
                            )
                        }
                        // Same as the web: a one-line status message under the hint, only while there is one.
                        val status = userFacingStatusMessage(ui.admin, linked, ui.statusMessage)
                            ?: ui.notice?.takeIf { ui.admin || !isQuotaStatusMessage(it) }
                        status?.let {
                            Text(
                                it,
                                Modifier.padding(top = 8.dp).clickable { RadioController.clearNotice() },
                                fontSize = 13.sp,
                                lineHeight = 20.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = if (ThemeState.night) Color(0xFF4A120E) else Color(0xFFFFD0CB),
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
                // 4. power button: the last thing on the screen
                Spacer(Modifier.height(16.dp))
                Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 16.dp)) {
                    Button(
                        { if (ui.remoteOff || !ui.wantOn) RadioController.powerOn(fromUser = true) else onPowerOff() },
                        Modifier.fillMaxWidth().height(54.dp), shape = RoundedCornerShape(27.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = WebSecondary, contentColor = WebOnSecondary),
                    ) {
                        Icon(Icons.Outlined.Lock, null, Modifier.size(19.dp)); Spacer(Modifier.width(10.dp))
                        Text(if (ui.remoteOff) "เปิดวิทยุ" else "ปิดวิทยุ", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                }
                ChatFab(
                    chatUnread,
                    onOpenChat,
                    Modifier.align(Alignment.TopEnd).padding(top = 4.dp, end = 8.dp),
                )
                }
            }
        }
        Spacer(Modifier.height(16.dp))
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
        Modifier.size(176.dp)
            .then(if (ready) Modifier.shadow(22.dp, CircleShape, ambientColor = WebRed, spotColor = WebRed) else Modifier)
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
            Icon(if (ready) Icons.Outlined.Mic else Icons.Outlined.Lock, null, Modifier.size(if (ready) 22.dp else 26.dp), tint = content)
            Spacer(Modifier.height(8.dp))
            Text(
                when { ui.transmitting -> "กำลังพูด"; ready -> "กดค้างเพื่อพูด"; busy -> "ช่องไม่ว่าง"; else -> "ยังไม่พร้อม" },
                color = content, fontWeight = FontWeight.ExtraBold, fontSize = 19.sp, lineHeight = 26.sp,
            )
        }
    }
}

/** Web `Meter`: label on the left (RX above TX), 10 segments. */
@Composable
private fun MeterBar(label: String, level: Double) {
    val lit = LevelMeter.litSegments(level)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(30.dp), fontSize = 11.sp, fontWeight = FontWeight.Bold, color = OnGold.copy(alpha = 0.8f))
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            for (i in 0 until LevelMeter.SEGMENTS) {
                val c = when (LevelMeter.segmentColor(i)) {
                    LevelMeter.Color.GREEN -> MeterGreen; LevelMeter.Color.YELLOW -> MeterYellow
                    LevelMeter.Color.ORANGE -> MeterOrange; LevelMeter.Color.RED -> MeterRed
                }
                Box(Modifier.weight(1f).height(10.dp).clip(RoundedCornerShape(2.dp)).background(if (i < lit) c else c.copy(alpha = 0.25f)))
            }
        }
    }
}

// ------------------------------------------------------------------ ช่องสื่อสาร (web ChannelsPanel)

@Composable
fun ChannelsScreen(ui: RadioUiState, done: () -> Unit) {
    val linked = ui.linkUp || ui.connection == ConnectionState.CONNECTED
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        PageHeading("ช่องสื่อสาร", "เลือกห้อง แล้วกลับไปพูดที่หน้าวิทยุ")
        listOf(
            Triple(RadioChannel.MAIN, true, if (linked) "เชื่อมต่อแล้ว" else "ยังไม่ได้เชื่อมต่อ"),
            Triple(RadioChannel.BACKUP, ui.backupEnabled, when {
                !ui.backupEnabled -> "ยังไม่ได้ตั้งค่า"
                ui.backupStatus == BackupStatus.IDLE -> "ยังไม่ได้เชื่อมต่อ"
                ui.backupStatus == BackupStatus.CONNECTED || ui.backupStatus == BackupStatus.RECEIVING || ui.backupStatus == BackupStatus.TRANSMITTING -> "เชื่อมต่อแล้ว"
                ui.backupStatus == BackupStatus.CONNECTING -> "กำลังเชื่อมต่อ"
                else -> "ขาดการเชื่อมต่อ"
            }),
            Triple(RadioChannel.ZELLO, ui.zelloEnabled, zelloStatusText(ui.zello, ui.zelloEnabled)),
        ).forEach { (c, enabled, status) ->
            val active = ui.channel == c
            val copy = channelCopy(c)
            Row(
                Modifier.fillMaxWidth().padding(bottom = 14.dp).clip(RoundedCornerShape(24.dp))
                    .background(if (active) WebGold.copy(alpha = 0.10f) else WebCard)
                    .border(1.dp, if (active) WebGold else WebBorder, RoundedCornerShape(24.dp))
                    .clickable(enabled = enabled) { RadioController.selectChannel(c); done() }
                    .padding(18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(52.dp).clip(RoundedCornerShape(16.dp)).background(WebGold.copy(alpha = if (enabled) 1f else 0.4f)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.CellTower, null, tint = WebOnGold)
                }
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(copy.title, Modifier.weight(1f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = WebMutedFg)
                        if (active) Text("กำลังใช้", Modifier.clip(RoundedCornerShape(8.dp)).background(WebGold).padding(horizontal = 8.dp, vertical = 2.dp),
                            fontSize = 12.sp, fontWeight = FontWeight.Bold, color = WebOnGold)
                    }
                    Text(copy.detail, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = if (enabled) WebForeground else WebMutedFg)
                    Text(status, fontSize = 13.sp, color = WebMutedFg)
                }
            }
        }
        WebPanel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.WarningAmber, null, tint = WebRed); Spacer(Modifier.width(10.dp))
                Text("ช่องฉุกเฉิน", fontWeight = FontWeight.Bold, fontSize = 17.sp)
            }
            Text("ยังไม่มีการตั้งค่าช่องฉุกเฉินในข้อมูลที่ได้รับ จึงไม่แสดงช่องที่อาจทำให้เข้าใจผิดว่าใช้งานได้",
                Modifier.padding(top = 8.dp), fontSize = 14.sp, color = WebMutedFg)
        }
    }
}

// ------------------------------------------------------------------ บันทึกการสื่อสาร (web ActivityPanel)

@Composable
fun LogScreen() {
    val ui by RadioController.ui.collectAsState()
    if (ui.admin) {
        Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp)) {
            PageHeading("ศูนย์สั่งการ", "แผนที่และประวัติการสื่อสารแบบเรียลไทม์สำหรับผู้ดูแล")
            DispatchScreen(Modifier.weight(1f).fillMaxWidth())
        }
        return
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        PageHeading("บันทึกการสื่อสาร", "ติดตามเวลา ผู้ส่ง ช่องสื่อสาร และสถานะเหตุการณ์")
        WebPanel {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text("รายการล่าสุด", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text("ข้อมูลกิจกรรมจะปรากฏเมื่อบริการวิทยุพร้อมใช้งาน", fontSize = 13.sp, color = WebMutedFg)
                }
                Icon(Icons.Default.Tune, null, tint = WebMutedFg)
            }
            Spacer(Modifier.height(16.dp))
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(WebMuted.copy(alpha = 0.35f))
                    .border(1.dp, WebBorder, RoundedCornerShape(20.dp)).padding(vertical = 36.dp, horizontal = 16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(Modifier.size(56.dp).clip(CircleShape).background(WebMuted), contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.ShowChart, null, tint = WebGold)
                }
                Spacer(Modifier.height(14.dp))
                Text("ยังไม่มีบันทึก", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text("ชุดระบบที่ได้รับไม่มีบริการบันทึกประวัติการสื่อสาร", fontSize = 13.sp, color = WebMutedFg, textAlign = TextAlign.Center)
            }
        }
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
            if (ui.updateVersion != null && ui.updateUrl != null) UpdateCard(ui.updateVersion!!, ui.updateUrl!!, ui.updateMandatory, ui.updateBusy, ui.updateError)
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
fun MembersScreen(ui: RadioUiState) {
    val profiles by ProfileStore.profiles.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize()) {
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
                        val profile = ProfileStore.get(m.identity) ?: profiles[m.identity]
                        val title = when {
                            m.role == MemberRole.ZELLO -> m.identity.removePrefix("zello:")
                            profile != null && profile.callsign.isNotBlank() ->
                                if (profile.displayName.isNotBlank() && profile.displayName != profile.callsign)
                                    "${profile.callsign} · ${profile.displayName}"
                                else profile.callsign
                            else -> m.identity
                        }
                        ProfileAvatar(
                            identity = profile?.identity ?: m.identity,
                            photoVersion = if (m.role == MemberRole.ZELLO) 0 else (profile?.photoVersion ?: 0),
                            initials = if (m.role == MemberRole.ZELLO) "Z" else initialsOf(profile?.callsign ?: m.identity),
                            modifier = Modifier.size(40.dp),
                            fontSize = 12.sp,
                            tint = WebOnGold,
                            background = WebGold.copy(alpha = 0.18f),
                        )
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(title + if (m.isLocal) " (คุณ)" else "", fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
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
fun SettingsScreen(ui: RadioUiState, activity: MainActivity, open: (Screen) -> Unit) {
    val prefs = RadioController.prefs
    var volume by remember { mutableFloatStateOf(prefs.volume.toFloat()) }
    var noise by remember { mutableStateOf(prefs.noiseSuppression) }
    var voxSens by remember { mutableStateOf(prefs.voxSensitivity) }
    var maxTalk by remember { mutableFloatStateOf(prefs.maxTalkSeconds.toFloat()) }
    var allowRemoteWake by remember { mutableStateOf(prefs.allowRemoteWake) }
    var chatMuted by remember { mutableStateOf(prefs.chatMuted) }
    var server by remember { mutableStateOf(prefs.serverUrl) }
    val sliderColors = SliderDefaults.colors(thumbColor = WebGold, activeTrackColor = WebGold, inactiveTrackColor = WebMuted)
    Column(Modifier.fillMaxSize()) {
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
                HorizontalDivider(Modifier.padding(vertical = 8.dp), color = WebBorder)
                ToneSettingsBlock(TonePlayer.Kind.START)
                HorizontalDivider(Modifier.padding(vertical = 8.dp), color = WebBorder)
                ToneSettingsBlock(TonePlayer.Kind.END)
                HorizontalDivider(Modifier.padding(vertical = 8.dp), color = WebBorder)
                SwitchRow("พูดอัตโนมัติ (VOX)", ui.vox, "ส่งเสียงเองเมื่อไมค์ได้ยินเสียงพูด ใช้ได้ขณะเปิดแอปอยู่บนจอ (ระบบหลักและระบบสำรอง)") { RadioController.setVox(it) }
                if (ui.vox) {
                    Text("ความไวไมค์", Modifier.padding(top = 4.dp), fontWeight = FontWeight.SemiBold)
                    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("high" to "สูง", "medium" to "กลาง", "low" to "ต่ำ", "extreme" to "ต่ำมาก").forEach { (k, label) ->
                            val sel = voxSens == k
                            Text(label, Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).background(if (sel) WebGold else WebMuted)
                                .clickable { voxSens = k; RadioController.setVoxSensitivity(k) }.padding(vertical = 8.dp),
                                textAlign = TextAlign.Center, fontWeight = FontWeight.SemiBold, color = if (sel) WebOnGold else WebForeground)
                        }
                    }
                    VoxMeterBar()
                }
                SwitchRow(
                    "รับคำสั่งปลุกวิทยุจากศูนย์",
                    allowRemoteWake,
                    "อนุญาตให้แอดมินสั่งเปิดวิทยุระยะไกลแม้กดปิดวิทยุไว้ (ปิดได้เมื่อออกเวร)",
                ) { allowRemoteWake = it; RadioController.setAllowRemoteWake(it) }
                SwitchRow("ปิดเสียงแจ้งเตือนแชท", chatMuted, "ไม่ส่งการแจ้งเตือนข้อความกลุ่มเมื่อเปิดไว้") {
                    chatMuted = it; RadioController.setChatMuted(it)
                }
                SwitchRow("ธีมกลางคืน", ThemeState.night) { ThemeState.night = it; prefs.nightMode = it }
                Text("ตัดการส่งอัตโนมัติเมื่อพูดเกิน ${maxTalk.toInt()} วินาที", Modifier.padding(top = 6.dp), fontWeight = FontWeight.SemiBold)
                Slider(maxTalk, { maxTalk = it }, valueRange = 30f..300f, steps = 26,
                    onValueChangeFinished = { RadioController.setMaxTalk(maxTalk.toInt()) }, colors = sliderColors)
            }
            Spacer(Modifier.height(14.dp))
            FloatingPttSettingsBlock()
            Spacer(Modifier.height(14.dp))
            WebPanel {
                SettingsLink(Icons.Default.Person, "โปรไฟล์ของฉัน", "รูป ชื่อเรียก และข้อมูลฉุกเฉิน") { open(Screen.PROFILE) }
                SettingsLink(Icons.Default.Keyboard, "PTT ขั้นสูง", "ปุ่มข้างเครื่อง / บลูทูธ / USB / หูฟัง") { open(Screen.PTT) }
                SettingsLink(Icons.Default.BatteryChargingFull, "ตรวจความพร้อม", "สิทธิ์ แบตเตอรี่ และคู่มือ vivo/ยี่ห้ออื่น") { open(Screen.READINESS) }
                if (ui.admin) SettingsLink(Icons.Default.AdminPanelSettings, "ผู้ดูแล", "นำออก / แบน / สั่งปิด-เปิดวิทยุ / ประกาศ") { open(Screen.ADMIN) }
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
            if (ui.updateVersion != null && ui.updateUrl != null) {
                UpdateCard(ui.updateVersion!!, ui.updateUrl!!, ui.updateMandatory, ui.updateBusy, ui.updateError)
            }
        }
    }
}

/** Start / End tone controls inside ตั้งค่าวิทยุ › เสียง (same patterns as the web TonePanel). */
@Composable
private fun ToneSettingsBlock(kind: TonePlayer.Kind) {
    val prefs = RadioController.prefs
    val key = kind.name
    val scope = rememberCoroutineScope()
    var enabled by remember { mutableStateOf(prefs.toneEnabled(key)) }
    var fileName by remember { mutableStateOf(prefs.toneFileName(key)) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<Pair<String, Boolean>?>(null) } // text, isError
    val start = kind == TonePlayer.Kind.START
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        busy = true; message = null
        scope.launch {
            val error = withContext(Dispatchers.IO) {
                RadioController.tonePlayer?.importFromUri(kind, uri) ?: "ระบบเสียงยังไม่พร้อม ลองอีกครั้ง"
            }
            busy = false
            if (error == null) {
                enabled = true
                fileName = prefs.toneFileName(key)
                message = "ใช้ไฟล์ ${fileName ?: ""} แล้ว" + (if (start) " · ตอนกดพูดเล่นไม่เกิน 1 วินาทีแรก" else "") to false
            } else message = error to true
        }
    }
    SwitchRow(
        if (start) "เสียงข้อความพร้อมส่ง (Start Tone)" else "เสียงสิ้นสุดข้อความ (End Tone)",
        enabled,
        if (start) "ดังทุกครั้งที่กดพูด ได้ยินเฉพาะคนกด ไม่ส่งออกไปในช่อง เสียงจบแล้วค่อยเริ่มส่ง (รอไม่เกิน 1 วินาที)"
        else "ดังในเครื่องนี้เมื่อคนอื่นพูดจบ (คนพูดเองไม่ได้ยิน ผู้ฟังได้ยิน)",
    ) { enabled = it; prefs.setToneEnabled(key, it) }
    Text(
        "เสียงที่ใช้ตอนนี้ · " + (fileName ?: "เสียงเริ่มต้นของระบบ"),
        Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(12.dp))
            .border(1.dp, WebBorder, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
        fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis,
    )
    Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedButton(
            { picker.launch(arrayOf("audio/*")) }, Modifier.weight(1f), enabled = !busy,
            shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
        ) { Text(if (busy) "กำลังบันทึก…" else "เลือก/เพิ่มไฟล์", fontSize = 13.sp, textAlign = TextAlign.Center) }
        OutlinedButton(
            {
                message = null
                val played = RadioController.tonePlayer?.play(kind, 3_000L)
                if (played == null) message = "เล่นเสียงไม่ได้ ลองเพิ่มเสียงสื่อในเครื่องแล้วกดอีกครั้ง" to true
                else scope.launch { delay(played.second); RadioController.tonePlayer?.stop(played.first) }
            },
            Modifier.weight(1f), shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
        ) { Text("▶ ฟังตัวอย่าง", fontSize = 13.sp, textAlign = TextAlign.Center) }
        OutlinedButton(
            {
                RadioController.tonePlayer?.restoreDefault(kind) ?: prefs.setToneCustom(key, null)
                fileName = null
                message = "กลับไปใช้เสียงเริ่มต้นของระบบแล้ว" to false
            },
            Modifier.weight(1f), enabled = fileName != null && !busy,
            shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
        ) { Text("คืนค่าเริ่มต้น", fontSize = 13.sp, textAlign = TextAlign.Center) }
    }
    Text("ไฟล์เสียงไม่เกิน 2 MB ยาวไม่เกิน 3 วินาที ถ้าไฟล์เสียหาย ระบบใช้เสียงเดิมให้เอง", fontSize = 12.sp, color = WebMutedFg)
    message?.let { (text, isError) -> Text(text, fontSize = 13.sp, color = if (isError) WebRed else WebGold) }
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
    var announceText by remember { mutableStateOf("") }
    var announceUrgent by remember { mutableStateOf(false) }
    var announceBusy by remember { mutableStateOf(false) }
    var banned by remember { mutableStateOf<List<String>>(emptyList()) }
    var knownMembers by remember { mutableStateOf<List<KnownMember>>(emptyList()) }
    var pendingBan by remember { mutableStateOf<String?>(null) }
    fun refreshBanned() {
        scope.launch {
            val directory = RadioController.adminDirectory()
            if (directory.banned != null) banned = directory.banned
            knownMembers = directory.knownMembers
            if (directory.error != null) result = directory.error
        }
    }
    LaunchedEffect(ui.admin, ui.callsign) {
        if (!ui.admin) return@LaunchedEffect
        while (true) {
            refreshBanned()
            delay(8_000)
        }
    }
    val roster = AdminRoster.merge(ui.members, knownMembers, ui.callsign)
    Column(Modifier.fillMaxSize()) {
        WebHeader("ผู้ดูแล", back)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
            result?.let { NoticeCard(it) }
            AdminAiBlock()
            Spacer(Modifier.height(16.dp))
            AdminMembersBlock()
            Spacer(Modifier.height(16.dp))
            Row {
                Button({ scope.launch { result = RadioController.adminPower(null, false) } }, colors = ButtonDefaults.buttonColors(containerColor = RescueRed)) { Text("ปิดวิทยุทุกเครื่อง") }
                Spacer(Modifier.width(8.dp))
                OutlinedButton({ scope.launch { result = RadioController.adminPower(null, true) } }) { Text("เปิดทุกเครื่อง") }
            }
            Text("คำสั่งเปิด/ปิดใช้กับแอป TAKBAIRESCUEPOC เท่านั้น (เว็บไม่รับคำสั่งนี้)", fontSize = 12.sp, color = Color.Gray)
            Spacer(Modifier.height(12.dp))
            OutlinedButton({ scope.launch { result = RadioController.submitProblemReport() } }, Modifier.fillMaxWidth()) {
                Text("ส่งรายงานปัญหา")
            }
            Text("ส่งเหตุผลที่เครื่องปิดเองและบันทึกข้อผิดพลาดให้ผู้ดูแลดูในหน้าเว็บ (ศูนย์ผู้ดูแล › ดูรายงานปัญหา) ไม่มีรหัสผ่านหรือโทเคนในรายงาน", fontSize = 12.sp, color = Color.Gray)
            Spacer(Modifier.height(16.dp))
            Text("ส่งประกาศ", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                announceText, { announceText = it }, Modifier.fillMaxWidth(),
                label = { Text("ข้อความประกาศ") }, minLines = 2, maxLines = 4,
            )
            SwitchRow("ประกาศด่วน", announceUrgent) { announceUrgent = it }
            Button(
                {
                    announceBusy = true
                    scope.launch {
                        result = RadioController.sendAnnouncementNow(announceText, announceUrgent)
                        if (result == "ส่งประกาศแล้ว" || result == "ส่งประกาศด่วนแล้ว") announceText = ""
                        announceBusy = false
                    }
                },
                Modifier.fillMaxWidth(),
                enabled = !announceBusy,
                colors = ButtonDefaults.buttonColors(containerColor = if (announceUrgent) RescueRed else WebGold, contentColor = if (announceUrgent) WebOnRed else WebOnGold),
            ) { Text(if (announceBusy) "กำลังส่ง…" else "ส่งประกาศ") }
            Spacer(Modifier.height(16.dp))
            Text("รายชื่อกำลังพล", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Text("สั่งเปิดหรือปิดวิทยุทีละคนได้ แม้เครื่องนั้นปิดวิทยุหรือออกจากห้องแล้ว", fontSize = 12.sp, color = WebMutedFg)
            Spacer(Modifier.height(8.dp))
            if (roster.isEmpty()) {
                Text("ยังไม่มีรายชื่อในระบบ", fontSize = 13.sp, color = WebMutedFg)
            }
            roster.forEach { m ->
                Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Column(Modifier.padding(12.dp)) {
                        Text(m.callsign, fontWeight = FontWeight.SemiBold)
                        Text("${m.statusLabel} · ${m.roleLabel}", fontSize = 12.sp, color = Color.Gray)
                        Row {
                            TextButton({ scope.launch { result = RadioController.adminPower(m.callsign, false) } }) { Text("ปิดวิทยุ") }
                            TextButton({ scope.launch { result = RadioController.adminPower(m.callsign, true) } }) { Text("เปิดวิทยุ") }
                            TextButton({ scope.launch { result = RadioController.adminKick(m.callsign) } }) { Text("นำออก", color = RescueRed) }
                            TextButton({ pendingBan = m.callsign }) { Text("แบน", color = RescueRed) }
                        }
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            Text("รายชื่อที่ถูกแบน", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Spacer(Modifier.height(8.dp))
            if (banned.isEmpty()) {
                Text("ยังไม่มีชื่อที่ถูกแบน", fontSize = 13.sp, color = WebMutedFg)
            } else banned.forEach { name ->
                Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(name, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                        TextButton({
                            scope.launch {
                                result = RadioController.adminUnban(name)
                                refreshBanned()
                            }
                        }) { Text("ปลดแบน") }
                    }
                }
            }
        }
    }
    pendingBan?.let { name ->
        AlertDialog(
            onDismissRequest = { pendingBan = null },
            containerColor = WebCard,
            title = { Text("แบน $name?", fontWeight = FontWeight.Bold) },
            text = { Text("ชื่อนี้จะเข้าห้องวิทยุไม่ได้ จนกว่าผู้ดูแลจะปลดแบน", color = WebMutedFg) },
            confirmButton = {
                TextButton({
                    pendingBan = null
                    scope.launch {
                        result = RadioController.adminBan(name)
                        refreshBanned()
                    }
                }) { Text("แบน", color = WebRed, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton({ pendingBan = null }) { Text("ยกเลิก") } },
        )
    }
}


@Composable
private fun AdminAiBlock() {
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var history by remember { mutableStateOf(listOf<Pair<String, String>>()) }
    var pending by remember { mutableStateOf(listOf<Triple<String, String, String>>()) }
    var incidents by remember { mutableStateOf(listOf<String>()) }
    var muted by remember { mutableStateOf(false) }
    var showLog by remember { mutableStateOf(false) }
    fun apply(body: org.json.JSONObject) {
        muted = body.optBoolean("groupMuted")
        val hist = body.optJSONArray("history")
        history = buildList {
            if (hist != null) for (i in 0 until hist.length()) {
                val o = hist.optJSONObject(i) ?: continue
                add((if (o.optString("role") == "user") "ผู้ดูแล" else "TAKBAIRESCUE AI") to o.optString("text"))
            }
        }
        val pend = body.optJSONArray("pending")
        pending = buildList {
            if (pend != null) for (i in 0 until pend.length()) {
                val o = pend.optJSONObject(i) ?: continue
                add(Triple(o.optString("id"), o.optString("action"), o.optString("summary")))
            }
        }
        val logs = body.optJSONArray("incidents")
        incidents = buildList {
            if (logs != null) for (i in 0 until logs.length()) {
                val o = logs.optJSONObject(i) ?: continue
                add("${o.optString("component")}: ${o.optString("symptom")} → ${o.optString("action")}")
            }
        }
    }
    fun call(action: String, fields: Map<String, Any?> = emptyMap()) {
        busy = true
        scope.launch {
            when (val r = RadioController.api().ai(action, RadioController.liveToken(), fields)) {
                is th.takbairescue.radio.net.ApiResult.Ok -> { apply(r.value); error = null }
                is th.takbairescue.radio.net.ApiResult.Err -> error = if (r.error == "unauthorized") "ต้องเข้าเป็นผู้ดูแลก่อนใช้ TAKBAIRESCUE AI" else "ติดต่อผู้ช่วย AI ไม่สำเร็จ"
            }
            busy = false
        }
    }
    LaunchedEffect(Unit) { call("status") }
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp)) {
            Text("TAKBAIRESCUE AI", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Text("แชทส่วนตัวผู้ดูแล · ไม่ปนกับแชทกลุ่ม", fontSize = 12.sp, color = WebMutedFg)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("เช็กสุขภาพระบบ", "ใครออนไลน์อยู่").forEach { chip ->
                    OutlinedButton({ call("chat", mapOf("text" to chip)) }, enabled = !busy) { Text(chip, fontSize = 12.sp) }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("สรุปปัญหาวันนี้", "วิเคราะห์ Zello Bridge").forEach { chip ->
                    OutlinedButton({ call("chat", mapOf("text" to chip)) }, enabled = !busy) { Text(chip, fontSize = 12.sp) }
                }
            }
            TextButton({ call(if (muted) "unmute-group" else "mute-group") }) {
                Text(if (muted) "เปิด @AI ในกลุ่ม" else "ปิด @AI ในกลุ่ม")
            }
            pending.forEach { (id, action, summary) ->
                Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Column(Modifier.padding(10.dp)) {
                        Text("รออนุมัติ · $action", fontWeight = FontWeight.SemiBold)
                        Text(summary, fontSize = 13.sp)
                        Row {
                            TextButton({ call("approve", mapOf("id" to id)) }) { Text("อนุมัติ") }
                            TextButton({ call("cancel", mapOf("id" to id)) }) { Text("ยกเลิก", color = WebRed) }
                        }
                    }
                }
            }
            history.takeLast(8).forEach { (who, line) ->
                Text("$who: $line", fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp))
            }
            OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), label = { Text("ถามผู้ช่วยผู้ดูแล…") })
            Button({
                val value = text.trim()
                if (value.isEmpty()) return@Button
                text = ""
                call("chat", mapOf("text" to value))
            }, enabled = !busy && text.isNotBlank(), modifier = Modifier.fillMaxWidth()) { Text("ส่ง") }
            TextButton({ showLog = !showLog }) { Text(if (showLog) "ซ่อนบันทึกเหตุการณ์" else "ดูบันทึกเหตุการณ์") }
            if (showLog) incidents.forEach { Text(it, fontSize = 12.sp, color = WebMutedFg) }
            error?.let { Text(it, color = WebRed, fontSize = 13.sp) }
        }
    }
}

@Composable
private fun ReplayDock() {
    val clips by ReplayRecorder.clips.collectAsState()
    val playing by ReplayRecorder.playing.collectAsState()
    val active = playing != null
    val enabled = clips.isNotEmpty() || active
    val night = ThemeState.night
    val bg = when {
        active -> Color(0xFFF0C14B)
        night -> Color(0xFF1A1406)
        else -> Color(0xFFFBF6E8)
    }
    val fg = when {
        active -> Color(0xFF1A1406)
        night -> Color(0xFFFBF6E8)
        else -> Color(0xFF1A1406)
    }
    Row(
        Modifier
            .padding(top = 12.dp)
            .heightIn(min = 40.dp)
            .background(bg, RoundedCornerShape(50))
            .border(1.dp, if (active) Color.Transparent else fg.copy(alpha = 0.28f), RoundedCornerShape(50))
            .clickable(enabled = enabled, onClick = {
                if (active) ReplayRecorder.stopPlayback() else ReplayRecorder.playLatest()
            })
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        val tint = fg.copy(alpha = if (enabled) 1f else 0.45f)
        Icon(Icons.Outlined.Replay, contentDescription = null, modifier = Modifier.size(18.dp), tint = tint)
        Spacer(Modifier.width(8.dp))
        Text(
            if (active) "หยุด" else "ฟังซ้ำ",
            color = tint,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 15.sp,
            lineHeight = 22.sp,
            maxLines = 1,
        )
    }
}


/** Live mic level vs the VOX threshold, so the owner can pick a sensitivity that opens on their voice. */
@Composable
fun VoxMeterBar() {
    val m by RadioController.voxMeterUi.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
        Text(
            when {
                !m.active -> "ระดับไมค์: รอเปิดวิทยุ (ใช้ได้ทั้งระบบหลักและระบบสำรอง)"
                m.open -> "กำลังส่งเสียงอัตโนมัติ"
                else -> "ระดับไมค์ · พูดให้แถบเกินขีดเพื่อส่งเสียง"
            },
            fontSize = 13.sp, color = if (m.open) WebRed else WebMutedFg,
        )
        Spacer(Modifier.height(4.dp))
        Box(Modifier.fillMaxWidth().height(12.dp).clip(RoundedCornerShape(6.dp)).background(WebMuted)) {
            Box(Modifier.fillMaxWidth(m.level.toFloat().coerceIn(0f, 1f)).fillMaxHeight()
                .background(if (m.open || (m.active && m.level >= m.gate)) WebRed else WebGold))
            if (m.active) {
                val g = m.gate.toFloat().coerceIn(0f, 1f)
                Row(Modifier.fillMaxSize()) {
                    if (g > 0f) Spacer(Modifier.weight(g))
                    Box(Modifier.width(2.dp).fillMaxHeight().background(WebForeground))
                    if (g < 1f) Spacer(Modifier.weight(1f - g))
                }
            }
        }
        Text("ไม่ติด: เลือกความไว \"สูง\" · ติดเองบ่อย: เลือก \"ต่ำ\"", fontSize = 12.sp, color = WebMutedFg, modifier = Modifier.padding(top = 4.dp))
    }
}
