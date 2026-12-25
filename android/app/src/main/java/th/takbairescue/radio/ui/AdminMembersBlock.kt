package th.takbairescue.radio.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONObject
import th.takbairescue.radio.net.ApiResult
import th.takbairescue.radio.radio.RadioController

@Composable
fun AdminMembersBlock() {
    val scope = rememberCoroutineScope()
    var members by remember { mutableStateOf(listOf<JSONObject>()) }
    var pendingCount by remember { mutableStateOf(0) }
    var message by remember { mutableStateOf<String?>(null) }
    fun reload() {
        scope.launch {
            val token = RadioController.liveToken()
            when (val result = RadioController.api().adminMembers(RadioController.prefs.adminPin, token, JSONObject().put("action", "list"))) {
                is ApiResult.Ok -> {
                    pendingCount = result.value.optInt("pendingCount")
                    val arr = result.value.optJSONArray("members")
                    members = buildList {
                        if (arr != null) for (i in 0 until arr.length()) arr.optJSONObject(i)?.let(::add)
                    }
                }
                is ApiResult.Err -> message = result.error
            }
        }
    }
    LaunchedEffect(Unit) { reload() }
    Text("รออนุมัติ${if (pendingCount > 0) " ($pendingCount)" else ""}", fontWeight = FontWeight.Bold, fontSize = 18.sp, color = WebForeground)
    message?.let { Text(it, color = Color(0xFFB42318), fontSize = 13.sp) }
    members.filter { it.optString("status") == "pending" }.forEach { row ->
        Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Column(Modifier.padding(12.dp)) {
                Text(row.optString("fullName").ifBlank { row.optString("username") }, fontWeight = FontWeight.SemiBold)
                Text("${row.optString("username")} · ${row.optString("radioId")} · ${row.optString("phone")}", fontSize = 12.sp, color = Color.Gray)
                Row {
                    TextButton({
                        scope.launch {
                            RadioController.api().adminMembers(
                                RadioController.prefs.adminPin,
                                RadioController.liveToken(),
                                JSONObject().put("action", "approve").put("username", row.optString("username"))
                                    .put("radioId", row.optString("radioId")).put("fullName", row.optString("fullName")),
                            )
                            reload()
                        }
                    }) { Text("อนุมัติ", color = Color(0xFF067647)) }
                    TextButton({
                        scope.launch {
                            RadioController.api().adminMembers(
                                RadioController.prefs.adminPin,
                                RadioController.liveToken(),
                                JSONObject().put("action", "reject").put("username", row.optString("username")),
                            )
                            reload()
                        }
                    }) { Text("ปฏิเสธ", color = RescueRed) }
                }
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    Text("บัญชีสมาชิก", fontWeight = FontWeight.Bold, fontSize = 18.sp, color = WebForeground)
    members.filter { it.optString("status") == "approved" || it.optString("status") == "suspended" }.forEach { row ->
        Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Column(Modifier.padding(12.dp)) {
                Text("${row.optString("fullName")} · ${row.optString("radioId")}", fontWeight = FontWeight.SemiBold)
                Row {
                    TextButton({
                        scope.launch {
                            val result = RadioController.api().adminMembers(
                                RadioController.prefs.adminPin,
                                RadioController.liveToken(),
                                JSONObject().put("action", "reset-password").put("username", row.optString("username")),
                            )
                            message = if (result is ApiResult.Ok) "รหัสชั่วคราว: ${result.value.optString("temporaryPassword")}" else "รีเซ็ตไม่สำเร็จ"
                        }
                    }) { Text("รีเซ็ตรหัสผ่าน") }
                    TextButton({
                        scope.launch {
                            val action = if (row.optString("status") == "suspended") "unsuspend" else "suspend"
                            RadioController.api().adminMembers(
                                RadioController.prefs.adminPin,
                                RadioController.liveToken(),
                                JSONObject().put("action", action).put("username", row.optString("username")),
                            )
                            reload()
                        }
                    }) { Text(if (row.optString("status") == "suspended") "ยกเลิกระงับ" else "ระงับการใช้งาน", color = RescueRed) }
                }
            }
        }
    }
}
