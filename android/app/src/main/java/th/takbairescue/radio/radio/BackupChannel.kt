package th.takbairescue.radio.radio

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Process
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import th.takbairescue.radio.core.LevelMeter
import th.takbairescue.radio.dispatch.ReplayRecorder
import th.takbairescue.radio.core.MuLaw
import th.takbairescue.radio.core.MemberRole
import th.takbairescue.radio.core.MemberStatus
import th.takbairescue.radio.core.RadioMember
import th.takbairescue.radio.core.ReconnectPolicy
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

enum class BackupStatus { IDLE, CONNECTING, CONNECTED, RECEIVING, TRANSMITTING, DISCONNECTED }

data class BackupState(
    val status: BackupStatus = BackupStatus.IDLE,
    val busy: String? = null,
    val rx: Double = 0.0,
    val tx: Double = 0.0,
    val members: List<RadioMember> = emptyList(),
)

/**
 * Port of src/lib/backup-channel.ts: WebSocket {url}/room/{room}, auth with a backup ticket,
 * {"type":"ptt","down":bool} control, 168-byte μ-law frames (seq, ts, 160 samples @ 8 kHz).
 */
class BackupChannel(
    private val scope: CoroutineScope,
    private val url: String,
    private val room: String,
    private val getTicket: suspend () -> String?,
    private val onEnded: (String) -> Unit,
    private val fallbackUrl: String? = null,
) {
    private val _state = MutableStateFlow(BackupState())
    val state: StateFlow<BackupState> = _state

    private val client = OkHttpClient.Builder().pingInterval(15, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    private var socket: WebSocket? = null
    @Volatile private var closed = true
    private var attempt = 0
    private var retryJob: Job? = null
    private var heartbeatJob: Job? = null
    private var urlIndex = 0
    @Volatile private var wantMic = false
    @Volatile private var transmitting = false
    private var capture: Thread? = null
    private var playback: Playback? = null
    private var seq = 0L
    private var rxLevel = 0.0
    private var lastMeterAt = 0L

    fun connect() {
        closed = false
        open()
    }

    fun disconnect() {
        closed = true
        wantMic = false
        stopMic()
        retryJob?.cancel(); retryJob = null
        stopHeartbeat()
        runCatching { socket?.close(1000, "bye") }
        socket = null
        playback?.close(); playback = null
        _state.value = BackupState()
    }

    fun sendControl(o: JSONObject) { send(o) }

    fun setHeld(held: Boolean) {
        wantMic = held
        if (held) {
            send(JSONObject().put("type", "ptt").put("down", true))
            return
        }
        stopMic()
        send(JSONObject().put("type", "ptt").put("down", false))
        if (socket != null) status(BackupStatus.CONNECTED)
    }

    private fun status(s: BackupStatus) = _state.update { it.copy(status = s) }

    private fun relayUrls(): List<String> =
        listOf(url, fallbackUrl ?: "")
            .map { it.trim().trimEnd('/') }
            .filter { it.isNotEmpty() }
            .distinct()

    private fun open() {
        if (closed) return
        status(BackupStatus.CONNECTING)
        val urls = relayUrls()
        val base = urls[urlIndex % urls.size]
        val target = "$base/room/$room"
        val ws = client.newWebSocket(Request.Builder().url(target).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                scope.launch {
                    val ticket = getTicket()
                    if (webSocket !== socket) return@launch
                    if (ticket == null) { webSocket.close(4000, "no ticket"); return@launch }
                    webSocket.send(JSONObject().put("type", "auth").put("ticket", ticket).toString())
                }
            }
            override fun onMessage(webSocket: WebSocket, text: String) { if (webSocket === socket) runCatching { onControl(text) } }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { if (webSocket === socket) runCatching { onAudio(bytes.toByteArray()) } }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
        })
        socket = ws
    }

    private fun lost(ws: WebSocket) {
        if (ws !== socket || closed) return
        stopMic()
        stopHeartbeat()
        status(BackupStatus.DISCONNECTED)
        val urls = relayUrls()
        if (urls.size > 1) urlIndex = (urlIndex + 1) % urls.size
        val delayMs = ReconnectPolicy.backupDelay(attempt)
        attempt += 1
        retryJob = scope.launch { delay(delayMs); if (!closed) open() }
    }

    private fun startHeartbeat() {
        stopHeartbeat()
        heartbeatJob = scope.launch {
            while (!closed) {
                delay(15_000)
                socket?.send("""{"type":"ping"}""")
            }
        }
    }

    private fun stopHeartbeat() {
        heartbeatJob?.cancel()
        heartbeatJob = null
    }

    private fun onControl(raw: String) {
        val m = runCatching { JSONObject(raw) }.getOrNull() ?: return
        when (m.optString("type")) {
            "ok" -> { attempt = 0; startHeartbeat(); status(if (transmitting) BackupStatus.TRANSMITTING else BackupStatus.CONNECTED) }
            "pong" -> Unit
            "deny" -> socket?.close(4001, "deny")
            "grant" -> if (!wantMic) send(JSONObject().put("type", "ptt").put("down", false)) else startMic()
            "busy" -> {
                wantMic = false; stopMic()
                val holder = m.optString("holder")
                _state.update { it.copy(busy = holder, status = BackupStatus.CONNECTED) }
                if (holder.isNotEmpty()) {
                    ReplayRecorder.notifyLiveReceive(true)
                    ReplayRecorder.start(holder, 8000)
                }
            }
            "end" -> {
                val who = m.optString("identity")
                if (who.isNotEmpty()) {
                    ReplayRecorder.end()
                    ReplayRecorder.notifyLiveReceive(false)
                    _state.update { it.copy(busy = null, status = if (transmitting) it.status else BackupStatus.CONNECTED) }
                    onEnded(who)
                }
            }
            "loc" -> Unit
            "announce" -> RadioController.offerAnnouncement(m)
            "profile_updated" -> RadioController.offerProfileUpdate(m)
            "roster" -> _state.update { it.copy(members = parseRoster(m)) }
        }
        if (m.optString("t") == "announce" && m.optString("type") != "announce") RadioController.offerAnnouncement(m)
    }

    private fun onAudio(data: ByteArray) {
        val pcm = MuLaw.decodeFrame(data) ?: return
        val p = playback ?: Playback().also { playback = it }
        p.play(pcm)
        if (!transmitting) ReplayRecorder.pushPcm16(pcm, 8000)
        rxLevel = LevelMeter.smoothLevel(rxLevel, LevelMeter.rmsToDisplay(MuLaw.frameRms(pcm)))
        val now = System.currentTimeMillis()
        if (now - lastMeterAt >= 200) {
            lastMeterAt = now
            _state.update { it.copy(rx = rxLevel, tx = 0.0, status = if (transmitting) it.status else BackupStatus.RECEIVING) }
        }
    }

    @SuppressLint("MissingPermission")
    private fun startMic() {
        if (!wantMic || capture != null) return
        val minBuf = AudioRecord.getMinBufferSize(8000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, 8000, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(minBuf, 3200))
        } catch (e: Exception) { null }
        if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) {
            rec?.release(); wantMic = false
            send(JSONObject().put("type", "ptt").put("down", false)); return
        }
        transmitting = true
        _state.update { it.copy(busy = null, status = BackupStatus.TRANSMITTING) }
        capture = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val frame = ShortArray(MuLaw.FRAME_SAMPLES)
            var txLevel = 0.0
            try {
                rec.startRecording()
                while (transmitting && !Thread.currentThread().isInterrupted) {
                    var read = 0
                    while (read < frame.size && transmitting) {
                        val n = rec.read(frame, read, frame.size - read)
                        if (n <= 0) break
                        read += n
                    }
                    if (read < frame.size) continue
                    seq += 1
                    socket?.send(MuLaw.encodeFrame(seq, System.currentTimeMillis() and 0xffffffffL, frame).toByteString())
                    txLevel = LevelMeter.smoothLevel(txLevel, LevelMeter.rmsToDisplay(MuLaw.frameRms(frame)))
                    _state.update { it.copy(tx = txLevel, rx = 0.0) }
                }
            } catch (e: Exception) {
                Log.w("BackupChannel", "capture", e)
            } finally {
                runCatching { rec.stop() }; rec.release()
            }
        }, "backup-capture").also { it.start() }
    }

    private fun stopMic() {
        transmitting = false
        val cap = capture
        capture = null
        cap?.interrupt()
        runCatching { cap?.join(500) }
        _state.update { it.copy(tx = 0.0, rx = 0.0) }
    }

    private fun send(o: JSONObject) { socket?.send(o.toString()) }

    private fun parseRoster(m: JSONObject): List<RadioMember> {
        val arr = m.optJSONArray("members") ?: return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val identity = o.optString("identity")
                if (identity.isEmpty()) continue
                val status = when (o.optString("status")) {
                    "talking" -> MemberStatus.TALKING
                    "reconnecting" -> MemberStatus.RECONNECTING
                    else -> MemberStatus.ONLINE
                }
                val role = when (o.optString("role")) {
                    "admin" -> MemberRole.ADMIN
                    "zello" -> MemberRole.ZELLO
                    else -> MemberRole.USER
                }
                add(RadioMember(identity, status, role, isLocal = false))
            }
        }
    }


    /** Small jitter buffer (~80 ms prefill) on an 8 kHz AudioTrack. */
    private class Playback {
        private val queue = ArrayBlockingQueue<ShortArray>(50)
        @Volatile private var running = true
        private val track: AudioTrack = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(8000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(8000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), 3200))
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        private val thread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            try {
                track.play()
                var primed = false
                while (running) {
                    if (!primed && queue.size < 4) { Thread.sleep(10); continue }
                    primed = true
                    val f = queue.poll(200, TimeUnit.MILLISECONDS)
                    if (f == null) { primed = false; continue }
                    track.write(f, 0, f.size)
                }
            } catch (_: InterruptedException) {
            } finally {
                runCatching { track.stop() }; track.release()
            }
        }, "backup-playback").also { it.start() }

        fun play(pcm: ShortArray) { if (!queue.offer(pcm)) { queue.poll(); queue.offer(pcm) } }
        fun close() { running = false; thread.interrupt(); runCatching { thread.join(500) } }
    }
}
