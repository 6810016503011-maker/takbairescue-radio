package th.takbairescue.radio.radio

import org.json.JSONObject

data class AppUpdateOffer(
    val version: String,
    val url: String,
    val versionCode: Int,
    val mandatory: Boolean,
    val apkName: String,
)

/**
 * Decide whether a published APK is newer than the running app.
 * Prefer [latestVersionCode] so 1.0.15 (code 16) can offer 1.0.16 (code 17).
 */
object AppUpdate {
    private val NAME = Regex("""TAKBAIRESCUEPOC-([0-9]+(?:\.[0-9]+)*)\.apk""")

    fun versionFromApkName(name: String): String? = NAME.find(name)?.groupValues?.get(1)

    fun compareVersions(a: String, b: String): Int {
        val left = a.split('.').map { it.toIntOrNull() ?: 0 }
        val right = b.split('.').map { it.toIntOrNull() ?: 0 }
        val n = maxOf(left.size, right.size)
        for (i in 0 until n) {
            val d = left.getOrElse(i) { 0 } - right.getOrElse(i) { 0 }
            if (d != 0) return d
        }
        return 0
    }

    fun offer(
        currentCode: Int,
        currentName: String,
        latestCode: Int,
        latestApk: String?,
        latestVersion: String?,
        mandatory: Boolean,
        baseUrl: String,
        dismissedVersion: String?,
    ): AppUpdateOffer? {
        val apk = latestApk?.trim()?.takeIf { it.endsWith(".apk") }
        val version = latestVersion?.trim()?.takeIf { it.isNotEmpty() }
            ?: apk?.let { versionFromApkName(it) }
            ?: return null
        val newer = if (latestCode > 0) latestCode > currentCode else compareVersions(version, currentName) > 0
        if (!newer) return null
        if (dismissedVersion == version) return null
        val name = apk ?: "TAKBAIRESCUEPOC-$version.apk"
        val url = baseUrl.trimEnd('/') + "/app/" + name
        return AppUpdateOffer(version, url, latestCode, mandatory, name)
    }

    fun offerFrom(body: JSONObject, currentCode: Int, currentName: String, baseUrl: String, dismissedVersion: String?): AppUpdateOffer? {
        val latest = body.optString("latest").ifEmpty { body.optString("latestApk") }
        val version = body.optString("latestVersion").ifEmpty { null }
        val code = body.optInt("latestVersionCode", 0)
        return offer(
            currentCode = currentCode,
            currentName = currentName,
            latestCode = code,
            latestApk = latest.ifEmpty { null },
            latestVersion = version,
            mandatory = body.optBoolean("mandatory"),
            baseUrl = baseUrl,
            dismissedVersion = dismissedVersion,
        )
    }
}
