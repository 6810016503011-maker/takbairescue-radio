package th.takbairescue.radio.ui

import android.annotation.SuppressLint
import android.graphics.Color
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import org.json.JSONArray
import org.json.JSONObject
import th.takbairescue.radio.radio.RadioController
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.max
import kotlin.math.roundToInt

private const val DISPATCH_UA =
    "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36 TAKBAIRESCUEPOC/1.0.11"
private const val TILE_REFERER = "https://takbairescue-radio.takbairescue.workers.dev/"

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun DispatchScreen(modifier: Modifier = Modifier.fillMaxSize()) {
    val ui by RadioController.ui.collectAsState()
    var webRef by remember { mutableStateOf<WebView?>(null) }
    var ready by remember { mutableStateOf(false) }
    var talkStart by remember { mutableStateOf(0L) }
    var mapHeightPx by remember { mutableStateOf(0) }

    val talker = if (ui.transmitting) ui.callsign else ui.activeSpeaker
    val orientation = LocalConfiguration.current.orientation
    val night = ThemeState.night
    LaunchedEffect(talker) {
        talkStart = if (talker != null) System.currentTimeMillis() else 0L
    }
    fun pushChrome(web: WebView, height: Int = mapHeightPx) {
        if (height > 0) {
            web.evaluateJavascript("if (window.setMapHeight) setMapHeight($height);", null)
        }
        web.evaluateJavascript("if (window.setDispatchTheme) setDispatchTheme(${if (night) "true" else "false"});", null)
        web.evaluateJavascript("if (window.mapInvalidate) mapInvalidate();", null)
    }
    LaunchedEffect(orientation, ready, webRef, mapHeightPx, night) {
        val web = webRef ?: return@LaunchedEffect
        if (!ready) return@LaunchedEffect
        repeat(3) {
            web.post { pushChrome(web) }
            delay(200)
        }
    }

    LaunchedEffect(webRef, ready, ui.callsign, ui.admin) {
        val web = webRef ?: return@LaunchedEffect
        if (!ready) return@LaunchedEffect
        while (isActive) {
            val payload = RadioController.dispatchSnapshot(talkStart)
            web.post { web.evaluateJavascript("window.applyDispatch(${JSONObject.quote(payload)})", null) }
            delay(1500)
        }
    }

    AndroidView(
        modifier = modifier
            .fillMaxWidth()
            .onSizeChanged { size ->
                val available = size.height
                val computed = (available * 0.60f).roundToInt().coerceIn(220, max(220, available - 200))
                mapHeightPx = computed
                webRef?.post { if (ready) pushChrome(webRef!!, computed) }
            },
        factory = { ctx ->
            WebView(ctx).apply {
                setBackgroundColor(Color.TRANSPARENT)
                setLayerType(View.LAYER_TYPE_HARDWARE, null)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.databaseEnabled = true
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                settings.allowFileAccess = true
                settings.allowFileAccessFromFileURLs = true
                @Suppress("DEPRECATION")
                settings.allowUniversalAccessFromFileURLs = true
                settings.loadsImagesAutomatically = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                settings.userAgentString = DISPATCH_UA
                addJavascriptInterface(object {
                    @JavascriptInterface
                    fun postAnnounce(text: String, priority: Boolean, lat: String, lng: String) {
                        RadioController.sendAnnouncement(
                            text,
                            priority,
                            lat.toDoubleOrNull(),
                            lng.toDoubleOrNull(),
                        )
                    }
                }, "Android")
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, url: String?) {
                        ready = true
                        view?.post { pushChrome(view) }
                    }

                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?,
                    ): WebResourceResponse? {
                        val url = request?.url ?: return super.shouldInterceptRequest(view, request)
                        val host = url.host ?: return super.shouldInterceptRequest(view, request)
                        if (!host.endsWith("tile.openstreetmap.org")) {
                            return super.shouldInterceptRequest(view, request)
                        }
                        return fetchOsmTile(url.toString()) ?: super.shouldInterceptRequest(view, request)
                    }
                }
                loadUrl("file:///android_asset/dispatch/index.html")
                webRef = this
            }
        },
        update = { webRef = it },
    )
}

private fun fetchOsmTile(url: String): WebResourceResponse? {
    return try {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 8_000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", DISPATCH_UA)
            setRequestProperty("Referer", TILE_REFERER)
            setRequestProperty("Accept", "image/png,image/*;q=0.8,*/*;q=0.5")
        }
        val code = conn.responseCode
        if (code !in 200..299) {
            conn.disconnect()
            return null
        }
        val mime = conn.contentType?.substringBefore(';')?.trim().orEmpty().ifBlank { "image/png" }
        WebResourceResponse(mime, null, conn.inputStream)
    } catch (_: Exception) {
        null
    }
}

fun dispatchStateFrom(json: JSONObject?): JSONObject {
    val state = JSONObject().put("positions", JSONObject()).put("history", JSONArray()).put("announcements", JSONArray())
    if (json == null) return state
    if (json.has("positions")) state.put("positions", json.optJSONObject("positions") ?: JSONObject())
    if (json.has("history")) state.put("history", json.optJSONArray("history") ?: JSONArray())
    if (json.has("announcements")) state.put("announcements", json.optJSONArray("announcements") ?: JSONArray())
    return state
}
