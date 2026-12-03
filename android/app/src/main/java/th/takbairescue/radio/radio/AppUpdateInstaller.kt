package th.takbairescue.radio.radio

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import th.takbairescue.radio.net.RadioApi
import java.io.File

object AppUpdateInstaller {
    const val AUTHORITY_SUFFIX = ".update"

    suspend fun downloadAndInstall(context: Context, url: String): String? = withContext(Dispatchers.IO) {
        val dest = File(context.cacheDir, "takbairescuepoc-update.apk")
        runCatching { if (dest.exists()) dest.delete() }
        val request = Request.Builder().url(url).header("User-Agent", "TAKBAIRESCUEPOC/${th.takbairescue.radio.BuildConfig.VERSION_NAME}").build()
        RadioApi.defaultClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return@withContext "ดาวน์โหลดไม่สำเร็จ (${response.code})"
            val body = response.body ?: return@withContext "ดาวน์โหลดไม่สำเร็จ"
            dest.outputStream().use { out -> body.byteStream().copyTo(out) }
        }
        if (dest.length() < 1_000_000L) return@withContext "ไฟล์ที่ดาวน์โหลดมาไม่ครบ"
        withContext(Dispatchers.Main) {
            install(context, dest)
        }
        null
    }

    fun install(context: Context, file: File): String? {
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { context.startActivity(intent) }
            return "โปรดอนุญาตให้ติดตั้งแอปจากแหล่งนี้ แล้วแตะอัปเดตอีกครั้ง"
        }
        val uri = FileProvider.getUriForFile(context, context.packageName + AUTHORITY_SUFFIX, file)
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            null
        } catch (_: Exception) {
            "เปิดตัวติดตั้งไม่ได้"
        }
    }
}
