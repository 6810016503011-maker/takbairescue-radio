package th.takbairescue.radio.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import th.takbairescue.radio.MainActivity
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioUiState

@Composable
fun MemberGateScreen(ui: RadioUiState, activity: MainActivity) {
    val prefs = RadioController.prefs
    var tab by remember { mutableStateOf("login") }
    var username by remember { mutableStateOf(prefs.memberUsername) }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var adminOpen by remember { mutableStateOf(false) }
    var adminName by remember { mutableStateOf("ผู้ดูแล") }
    var adminPin by remember { mutableStateOf("") }
    var fullName by remember { mutableStateOf(prefs.memberFullName) }
    var radioId by remember { mutableStateOf(prefs.memberRadioId) }
    var phone by remember { mutableStateOf(prefs.memberPhone) }

    LaunchedEffect(prefs.session, prefs.memberStatus) {
        while (true) {
            if (prefs.session.startsWith("ms1.")) RadioController.refreshMemberStatus()
            delay(15_000)
        }
    }

    val stage = when {
        prefs.session.startsWith("ms1.") && !prefs.memberProfileComplete -> "profile"
        prefs.session.startsWith("ms1.") && prefs.memberStatus == "pending" -> "pending"
        prefs.session.startsWith("ms1.") && (prefs.memberStatus == "rejected" || prefs.memberStatus == "suspended") -> "blocked"
        else -> "auth"
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("วิทยุสื่อสารตากใบ", fontWeight = FontWeight.Bold, fontSize = 22.sp, color = WebForeground)
        Spacer(Modifier.height(12.dp))
        ui.loginError?.let { Text(it, color = Color(0xFFB42318), fontSize = 14.sp) }
        when (stage) {
            "profile" -> {
                Text("โปรไฟล์ของฉัน", fontWeight = FontWeight.Bold, fontSize = 20.sp, color = WebForeground)
                Text("รูปโปรไฟล์ไม่บังคับ", color = WebMutedFg, fontSize = 13.sp)
                OutlinedTextField(fullName, { fullName = it }, Modifier.fillMaxWidth(), label = { Text("ชื่อ-นามสกุล") })
                OutlinedTextField(radioId, { radioId = it }, Modifier.fillMaxWidth(), label = { Text("รหัสวิทยุ / นามเรียกขาน") })
                OutlinedTextField(phone, { phone = it }, Modifier.fillMaxWidth(), label = { Text("เบอร์โทรศัพท์") })
                Button(
                    { RadioController.saveMemberProfile(fullName, radioId, phone, null) },
                    Modifier.fillMaxWidth().padding(top = 12.dp),
                    enabled = !ui.pending,
                ) { Text("บันทึกโปรไฟล์") }
                TextButton({ RadioController.signOut() }) { Text("ออกจากระบบ") }
            }
            "pending" -> {
                Text("รอแอดมินอนุมัติ", fontWeight = FontWeight.Bold, fontSize = 20.sp, color = WebForeground)
                Text("รอผู้ดูแลอนุมัติ", color = WebGold, fontWeight = FontWeight.SemiBold)
                Text("ชื่อ-นามสกุล: ${prefs.memberFullName}", color = WebForeground)
                Text("รหัสวิทยุ: ${prefs.memberRadioId}", color = WebForeground)
                Text("ชื่อผู้ใช้: ${prefs.memberUsername}", color = WebForeground)
                Button({ RadioController.refreshMemberStatus() }, Modifier.fillMaxWidth().padding(top = 12.dp)) {
                    Text("ตรวจสอบสถานะอีกครั้ง")
                }
                TextButton({ RadioController.signOut() }) { Text("ออกจากระบบ") }
            }
            "blocked" -> {
                Text(if (prefs.memberStatus == "suspended") "บัญชีถูกระงับ" else "บัญชีถูกปฏิเสธ", fontWeight = FontWeight.Bold, fontSize = 20.sp)
                Text("กรุณาติดต่อผู้ดูแล", color = WebMutedFg)
                TextButton({ RadioController.signOut() }) { Text("ออกจากระบบ") }
            }
            else -> {
                Row {
                    Button({ tab = "login" }, colors = ButtonDefaults.buttonColors(containerColor = if (tab == "login") WebGold else WebCard)) { Text("เข้าสู่ระบบ") }
                    Spacer(Modifier.width(8.dp))
                    Button({ tab = "register" }, colors = ButtonDefaults.buttonColors(containerColor = if (tab == "register") WebGold else WebCard)) { Text("สมัครสมาชิกใหม่") }
                }
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(username, { username = it }, Modifier.fillMaxWidth(), label = { Text("ชื่อผู้ใช้") })
                OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(), label = { Text("รหัสผ่าน") }, visualTransformation = PasswordVisualTransformation())
                if (tab == "register") {
                    OutlinedTextField(confirm, { confirm = it }, Modifier.fillMaxWidth(), label = { Text("ยืนยันรหัสผ่าน") }, visualTransformation = PasswordVisualTransformation())
                }
                Button(
                    {
                        if (tab == "register" && password != confirm) return@Button
                        activity.requestCorePermissions {
                            RadioController.memberLogin(username, password, tab == "register")
                        }
                    },
                    Modifier.fillMaxWidth().padding(top = 12.dp),
                    enabled = !ui.pending && username.isNotBlank() && password.isNotBlank(),
                ) { Text(if (tab == "login") "เข้าสู่ระบบ" else "สมัครสมาชิก") }
                TextButton({ adminOpen = !adminOpen }) { Text("เข้าสู่ระบบผู้ดูแล (Admin PIN)") }
                if (adminOpen) {
                    OutlinedTextField(adminName, { adminName = it }, Modifier.fillMaxWidth(), label = { Text("ชื่อเรียกผู้ดูแล") })
                    OutlinedTextField(adminPin, { adminPin = it }, Modifier.fillMaxWidth(), label = { Text("รหัสผู้ดูแล") }, visualTransformation = PasswordVisualTransformation())
                    Button(
                        { activity.requestCorePermissions { RadioController.login(adminName, adminPin, "", true) } },
                        Modifier.fillMaxWidth(),
                    ) { Text("เข้าแผงผู้ดูแล") }
                }
            }
        }
    }
}
