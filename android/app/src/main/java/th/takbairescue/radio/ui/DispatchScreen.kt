package th.takbairescue.radio.ui

import android.annotation.SuppressLint
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import org.json.JSONArray
import org.json.JSONObject
import th.takbairescue.radio.radio.RadioController

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun DispatchScreen() {
    val ui by RadioController.ui.collectAsState()
    var webRef by remember { mutableStateOf<WebView?>(null) }
    var ready by remember { mutableStateOf(false) }
    var talkStart by remember { mutableStateOf(0L) }

    val talker = if (ui.transmitting) ui.callsign else ui.activeSpeaker
    val orientation = LocalConfiguration.current.orientation
    LaunchedEffect(talker) {
        talkStart = if (talker != null) System.currentTimeMillis() else 0L
    }
    LaunchedEffect(orientation, ready, webRef) {
        val web = webRef ?: return@LaunchedEffect
        if (!ready) return@LaunchedEffect
        repeat(3) {
            web.post { web.evaluateJavascript("if (window.mapInvalidate) mapInvalidate();", null) }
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
        modifier = Modifier.fillMaxSize(),
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                settings.allowFileAccess = true
                settings.allowFileAccessFromFileURLs = true
                @Suppress("DEPRECATION")
                settings.allowUniversalAccessFromFileURLs = true
                settings.loadsImagesAutomatically = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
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
                    override fun onPageFinished(view: WebView?, url: String?) { ready = true; view?.evaluateJavascript("if (window.mapInvalidate) mapInvalidate(); else if (window.map && map.invalidateSize) map.invalidateSize(false);", null) }
                }
                loadUrl("file:///android_asset/dispatch/index.html")
                webRef = this
            }
        },
        update = { webRef = it },
    )
}

fun dispatchStateFrom(json: JSONObject?): JSONObject {
    val state = JSONObject().put("positions", JSONObject()).put("history", JSONArray()).put("announcements", JSONArray())
    if (json == null) return state
    if (json.has("positions")) state.put("positions", json.optJSONObject("positions") ?: JSONObject())
    if (json.has("history")) state.put("history", json.optJSONArray("history") ?: JSONArray())
    if (json.has("announcements")) state.put("announcements", json.optJSONArray("announcements") ?: JSONArray())
    return state
}
