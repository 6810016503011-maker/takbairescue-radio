package th.takbairescue.radio.radio

import android.media.AudioAttributes
import android.media.AudioManager
import io.livekit.android.AudioType

import android.content.Context
import android.util.Log
import io.livekit.android.AudioOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.audio.AudioSwitchHandler
import io.livekit.android.events.DisconnectReason
import io.livekit.android.events.RoomEvent
import io.livekit.android.room.Room
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.track.AudioTrack
import io.livekit.android.room.track.DataPublishReliability
import io.livekit.android.room.track.LocalAudioTrack
import io.livekit.android.room.track.LocalAudioTrackOptions
import io.livekit.android.room.track.RemoteAudioTrack
import io.livekit.android.room.track.Track
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import livekit.org.webrtc.AudioTrackSink
import th.takbairescue.radio.core.ConnectionState
import th.takbairescue.radio.core.EndOfTransmission
import th.takbairescue.radio.core.Eot
import th.takbairescue.radio.core.FloorRules
import th.takbairescue.radio.core.FloorTalker
import th.takbairescue.radio.core.LevelMeter
import th.takbairescue.radio.core.MemberStatus
import th.takbairescue.radio.core.RadioMember
import th.takbairescue.radio.core.RadioRole
import io.livekit.android.util.flow
import th.takbairescue.radio.core.mapLiveKitConnection
import th.takbairescue.radio.core.memberRoleOf
import th.takbairescue.radio.net.PowerCommand
import th.takbairescue.radio.net.RadioApi
import th.takbairescue.radio.dispatch.ReplayRecorder
import th.takbairescue.radio.net.TokenResult
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap

data class EngineState(
    val liveKitState: String = "disconnected",
    val connection: ConnectionState = ConnectionState.OFFLINE,
    val members: List<RadioMember> = emptyList(),
    val activeSpeaker: String? = null,
    val busyHolder: String? = null,
    val transmitting: Boolean = false,
    val localMicLive: Boolean = false,
    val remoteTalkers: List<String> = emptyList(),
    val rx: Double = 0.0,
    val tx: Double = 0.0,
)

/**
 * Port of src/hooks/use-livekit-radio.ts for Android:
 * same mic queue (one mic command at a time), same floor rules, same EOT packet on topic "eot",
 * mute/unmute of one published mic track (the Zello bridge relies on mute + EOT).
 */
class LiveKitEngine(
    private val context: Context,
    private val scope: CoroutineScope,
    private val api: () -> RadioApi,
    private val listener: Listener,
) {
    interface Listener {
        fun onRemoteEnded(identity: String, transmissionId: String?)
        fun onKicked()
        fun onLinkLost()
        fun onControl(command: PowerCommand)
        fun onMicDenied()
        fun onFloorDenied(holder: String?)
    }

    private val _state = MutableStateFlow(EngineState())
    val state: StateFlow<EngineState> = _state

    @Volatile private var room: Room? = null
    @Volatile private var identity = ""
    @Volatile private var role = RadioRole.REGULAR
    @Volatile private var token = ""
    @Volatile var pttHeld = false
        private set
    @Volatile var noiseSuppression = true
    @Volatile private var volume = 1.0
    private var transmission: EndOfTransmission? = null
    private val micKick = Channel<Unit>(Channel.CONFLATED)
    private var eventsJob: Job? = null
    private var micJob: Job? = null
    private var meterJob: Job? = null

    // Real audio levels from the WebRTC sinks (not animation).
    private val rxLevels = ConcurrentHashMap<AudioTrack, Pair<Double, Long>>()
    private val rxSinks = ConcurrentHashMap<AudioTrack, AudioTrackSink>()
    @Volatile private var txRms = 0.0 to 0L
    private var txSinkTrack: LocalAudioTrack? = null
    /** VOX taps what we send so it can close after the speaker stops (mono 16-bit, sample rate). */
    @Volatile var txTap: ((ShortArray, Int, Int) -> Unit)? = null
    private var tapBuf = ShortArray(0)
    private val txSink = AudioTrackSink { data, _, sampleRate, channels, frames, _ ->
        txRms = LevelMeter.rmsPcm16(data, frames, channels) to System.currentTimeMillis()
        val tap = txTap
        if (tap != null && frames > 0) runCatching {
            val b = data.duplicate().order(java.nio.ByteOrder.LITTLE_ENDIAN)
            val ch = maxOf(1, channels)
            val n = minOf(frames, b.limit() / 2 / ch)
            if (tapBuf.size < n) tapBuf = ShortArray(n)
            for (i in 0 until n) tapBuf[i] = b.getShort(i * ch * 2)
            tap(tapBuf, n, sampleRate)
        }
    }

    val isConnected: Boolean get() = room != null

    @Volatile var lastConnectError: String? = null
        private set

    /** Raw mic RMS (0..1) of what we are sending right now (0 when not transmitting). */
    fun rawTxRms(): Double {
        val (rms, at) = txRms
        return if (_state.value.transmitting && System.currentTimeMillis() - at < 300) rms else 0.0
    }

    suspend fun connect(result: TokenResult): Boolean {
        disconnect()
        lastConnectError = null
        identity = result.identity; role = result.role; token = result.token
        // Media audio, not a phone call: MODE_NORMAL + USAGE_MEDIA/STREAM_MUSIC, so Android shows no
        // in-call indicator and the volume keys change media volume. Output follows the system media
        // route (speaker, wired or Bluetooth A2DP headset). The mic still captures in MODE_NORMAL
        // (VOICE_COMMUNICATION source + WebRTC software AEC/NS); PTT is half-duplex anyway.
        val audioHandler = AudioSwitchHandler(context).apply {
            audioMode = AudioManager.MODE_NORMAL
            audioStreamType = AudioManager.STREAM_MUSIC
            audioAttributeUsageType = AudioAttributes.USAGE_MEDIA
            audioAttributeContentType = AudioAttributes.CONTENT_TYPE_SPEECH
            forceHandleAudioRouting = false
            manageAudioFocus = true
            focusMode = AudioManager.AUDIOFOCUS_GAIN
        }
        val mediaAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val r = LiveKit.create(
            context.applicationContext,
            RoomOptions(
                adaptiveStream = false,
                dynacast = false,
                audioTrackCaptureDefaults = LocalAudioTrackOptions(
                    noiseSuppression = noiseSuppression,
                    echoCancellation = true,
                    autoGainControl = true,
                    highPassFilter = true,
                    typingNoiseDetection = true,
                ),
            ),
            LiveKitOverrides(
                audioOptions = AudioOptions(
                    audioOutputType = AudioType.MediaAudioType(),
                    audioHandler = audioHandler,
                    javaAudioDeviceModuleCustomizer = { builder -> builder.setAudioAttributes(mediaAttributes) },
                    disableCommunicationModeWorkaround = true,
                ),
            ),
        )
        room = r
        pttHeld = false
        publish(liveKitState = "connecting")
        eventsJob = scope.launch {
            // Room.state is the source of truth (connect() can return late on slow devices).
            launch { r::state.flow.collect { st -> if (room === r) publish(liveKitState = st.name.lowercase()) } }
            r.events.events.collect { ev -> runCatching { onEvent(r, ev) } }
        }
        micJob = scope.launch { for (u in micKick) applyMic() }
        meterJob = scope.launch { meterLoop() }
        return try {
            val ok = withTimeoutOrNull(5_000) {
                r.connect(result.url, result.token)
                true
            } == true
            if (!ok) {
                lastConnectError = "livekit_connect_timeout"
                if (room === r) teardown(r, notify = false)
                return false
            }
            publish(liveKitState = r.state.name.lowercase())
            refresh(r)
            true
        } catch (e: Exception) {
            Log.w(TAG, "connect failed", e)
            lastConnectError = listOf(e.message, e.cause?.message, e.toString()).filterNotNull().joinToString(" ")
            if (room === r) teardown(r, notify = false)
            false
        }
    }

    fun disconnect() {
        val r = room ?: return
        teardown(r, notify = false)
    }

    private fun teardown(r: Room, notify: Boolean) {
        if (room === r) room = null
        pttHeld = false
        eventsJob?.cancel(); eventsJob = null
        micJob?.cancel(); micJob = null
        meterJob?.cancel(); meterJob = null
        detachTxSink()
        for ((track, sink) in rxSinks) runCatching { track.removeSink(sink) }
        rxSinks.clear(); rxLevels.clear()
        runCatching { r.disconnect() }
        runCatching { r.release() }
        _state.value = EngineState()
        if (notify) listener.onLinkLost()
    }

    fun publishDispatch(bytes: ByteArray) {
        val r = room ?: return
        scope.launch { runCatching { r.localParticipant.publishData(bytes, DataPublishReliability.RELIABLE, "dispatch") } }
    }

    fun setPtt(held: Boolean) {
        pttHeld = held
        micKick.trySend(Unit)
    }

    fun setVolume(percent: Int) {
        volume = percent.coerceIn(0, 100) / 100.0
        applyRemoteVolume()
    }

    fun currentToken(): String = token
    fun currentIdentity(): String = identity
    fun currentRole(): RadioRole = role

    private suspend fun onEvent(r: Room, event: RoomEvent) {
        if (room !== r) return
        when (event) {
            is RoomEvent.Disconnected -> {
                if (event.reason == DisconnectReason.PARTICIPANT_REMOVED) {
                    teardown(r, notify = false)
                    listener.onKicked()
                } else {
                    teardown(r, notify = true)
                }
                return
            }
            is RoomEvent.Reconnecting -> publish(liveKitState = "reconnecting")
            is RoomEvent.Reconnected -> publish(liveKitState = "connected")
            is RoomEvent.TrackSubscribed -> {
                val t = event.track
                if (t is RemoteAudioTrack) {
                    attachRx(t)
                    if (event.participant.identity?.value != identity) {
                        ReplayRecorder.notifyLiveReceive(true)
                        ReplayRecorder.start(event.participant.identity?.value ?: "ไม่ทราบชื่อ")
                    }
                }
            }
            is RoomEvent.TrackUnsubscribed -> {
                val t = event.track
                if (t is AudioTrack) detachRx(t)
                if (event.publications.source == Track.Source.MICROPHONE) ended(event.participant.identity?.value, null)
            }
            is RoomEvent.TrackMuted -> {
                val p = event.participant
                if (event.publication.source == Track.Source.MICROPHONE && p.identity?.value != identity) ended(p.identity?.value, null)
            }
            is RoomEvent.TrackUnmuted -> {
                val p = event.participant
                if (event.publication.source == Track.Source.MICROPHONE && p.identity?.value != identity) {
                    ReplayRecorder.notifyLiveReceive(true)
                    ReplayRecorder.start(p.identity?.value ?: "ไม่ทราบชื่อ")
                }
            }
            is RoomEvent.DataReceived -> onData(r, event)
            is RoomEvent.ParticipantDisconnected -> ended(event.participant.identity?.value, null)
            is RoomEvent.ActiveSpeakersChanged -> {
                val live = event.speakers.firstOrNull { micLive(it) }
                _state.update { it.copy(activeSpeaker = live?.identity?.value) }
            }
            else -> Unit
        }
        refresh(r)
    }

    private fun onData(r: Room, event: RoomEvent.DataReceived) {
        val topic = event.topic
        if (topic == "dispatch") {
            runCatching {
                val o = org.json.JSONObject(String(event.data, Charsets.UTF_8))
                val kind = o.optString("t").ifEmpty { o.optString("type") }
                if (kind == "announce") RadioController.offerAnnouncement(o)
                if (kind == "profile_updated") RadioController.offerProfileUpdate(o)
            }
            return
        }
        if (topic == "control") {
            // Only the server (no participant) may send control commands; users can publish data too.
            if (event.participant != null) return
            RadioApi.parseControlPacket(event.data)?.let { listener.onControl(it) }
            return
        }
        if (topic != null && topic != Eot.TOPIC) return
        val eot = Eot.decode(event.data) ?: return
        val sender = event.participant?.identity?.value
        if (sender != null && sender != eot.identity) return
        if (eot.identity == identity) return
        listener.onRemoteEnded(eot.identity, eot.transmissionId)
        refresh(r)
    }

    private fun ended(who: String?, txId: String?) {
        if (who == null || who == identity) return
        ReplayRecorder.end()
        ReplayRecorder.notifyLiveReceive(false)
        _state.update { if (it.activeSpeaker == who) it.copy(activeSpeaker = null) else it }
        listener.onRemoteEnded(who, txId)
    }

    private fun micLive(p: Participant): Boolean {
        for (pub in p.trackPublications.values) {
            if (pub.source != Track.Source.MICROPHONE && pub.source != Track.Source.UNKNOWN) continue
            if (pub.muted) continue
            if (pub.track != null) return true
        }
        return false
    }

    private data class Snapshot(val localMicLive: Boolean, val remote: List<FloorTalker>)

    private fun snapshot(r: Room?): Snapshot {
        if (r == null) return Snapshot(false, emptyList())
        val remote = r.remoteParticipants.values.filter { micLive(it) }.mapNotNull { p ->
            val id = p.identity?.value ?: return@mapNotNull null
            FloorTalker(id, RadioRole.fromWire(p.attributes["radioRole"]))
        }
        return Snapshot(micLive(r.localParticipant), remote)
    }

    private fun refresh(r: Room) {
        if (room !== r) return
        val snap = snapshot(r)
        val busy = FloorRules.busyIdentity(identity, role, snap.localMicLive, snap.remote)
        val st = r.state.name.lowercase()
        val reconnecting = st == "reconnecting"
        val people: List<Participant> = listOf(r.localParticipant) + r.remoteParticipants.values
        val members = if (st == "connected" || reconnecting) people.mapNotNull { p ->
            val id = p.identity?.value ?: return@mapNotNull null
            val local = p === r.localParticipant
            RadioMember(
                identity = id,
                status = when {
                    micLive(p) -> MemberStatus.TALKING
                    local && reconnecting -> MemberStatus.RECONNECTING
                    else -> MemberStatus.ONLINE
                },
                role = memberRoleOf(id, p.name, p.attributes),
                isLocal = local,
            )
        }.sortedWith(compareBy(FloorRules.IdentityOrder) { it.identity }) else emptyList()
        _state.update {
            it.copy(members = members, busyHolder = busy, localMicLive = snap.localMicLive,
                remoteTalkers = snap.remote.map { t -> t.identity })
        }
    }

    private fun publish(liveKitState: String) {
        _state.update { it.copy(liveKitState = liveKitState, connection = mapLiveKitConnection(liveKitState, room != null)) }
        if (!FloorRules.canTransmitOverRadio(_state.value.connection, room != null) && pttHeld) {
            pttHeld = false
            micKick.trySend(Unit)
        }
    }

    /** One mic command at a time (enqueueMic in the web hook). */
    private suspend fun applyMic() {
        val r = room
        val snap = snapshot(r)
        val wants = pttHeld
        val connection = _state.value.connection
        val allowed = FloorRules.localMayTransmit(wants, connection, r != null, identity, role, snap.localMicLive, snap.remote)
        if (!allowed && wants) {
            pttHeld = false
            listener.onFloorDenied(FloorRules.busyIdentity(identity, role, snap.localMicLive, snap.remote))
        }
        val enable = allowed && wants && FloorRules.canTransmitOverRadio(connection, r != null)
        _state.update { it.copy(transmitting = enable) }
        applyRemoteVolume(enable)
        if (r == null) return
        try {
            val wasLive = snap.localMicLive
            r.localParticipant.setMicrophoneEnabled(enable)
            if (enable) attachTxSink(r) else detachTxSink()
            if (enable && !wasLive) transmission = Eot.newTransmission(identity)
            if (!enable && wasLive) publishEnd(r)
            if (enable && role == RadioRole.PRIORITY) scope.launch { api().claimFloor(token, identity) }
        } catch (e: Exception) {
            Log.w(TAG, "mic failed", e)
            pttHeld = false
            _state.update { it.copy(transmitting = false) }
            listener.onMicDenied()
            runCatching { if (r.localParticipant.isMicrophoneEnabled) r.localParticipant.setMicrophoneEnabled(false) }
        }
        refresh(r)
    }

    private suspend fun publishEnd(r: Room) {
        val event = transmission ?: return
        transmission = null
        runCatching { r.localParticipant.publishData(Eot.encode(event), DataPublishReliability.RELIABLE, Eot.TOPIC) }
    }

    private fun attachRx(track: RemoteAudioTrack) {
        if (rxSinks.containsKey(track)) return
        val sink = AudioTrackSink { data: ByteBuffer, _, sampleRate, channels, frames, _ ->
            val pos = data.position()
            rxLevels[track] = LevelMeter.rmsPcm16(data, frames, channels) to System.currentTimeMillis()
            data.position(pos)
            ReplayRecorder.pushFromByteBuffer(data, frames, channels, sampleRate)
            data.position(pos)
        }
        rxSinks[track] = sink
        runCatching { track.addSink(sink) }
        runCatching { track.setVolume(if (_state.value.transmitting) 0.0 else volume) }
    }

    private fun detachRx(track: AudioTrack) {
        rxSinks.remove(track)?.let { runCatching { track.removeSink(it) } }
        rxLevels.remove(track)
    }

    private fun attachTxSink(r: Room) {
        val t = r.localParticipant.getTrackPublication(Track.Source.MICROPHONE)?.track as? LocalAudioTrack ?: return
        if (txSinkTrack === t) return
        detachTxSink()
        txSinkTrack = t
        runCatching { t.addSink(txSink) }
    }

    private fun detachTxSink() {
        txSinkTrack?.let { runCatching { it.removeSink(txSink) } }
        txSinkTrack = null
        txRms = 0.0 to 0L
    }

    /** While we transmit, incoming audio is muted (anti-howl), like the web. WebRTC volume: 1.0 = normal. */
    private fun applyRemoteVolume(transmitting: Boolean = _state.value.transmitting) {
        val v = if (transmitting) 0.0 else volume
        for (track in rxSinks.keys) (track as? RemoteAudioTrack)?.let { runCatching { it.setVolume(v) } }
    }

    private suspend fun meterLoop() {
        var rx = 0.0; var tx = 0.0
        while (scope.isActive) {
            delay(200)
            val now = System.currentTimeMillis()
            val st = _state.value
            val rawRx = if (st.transmitting) 0.0 else rxLevels.values.filter { now - it.second < 200 }.maxOfOrNull { it.first } ?: 0.0
            val rawTx = if (st.transmitting && now - txRms.second < 200) txRms.first else 0.0
            rx = LevelMeter.smoothLevel(rx, LevelMeter.rmsToDisplay(rawRx))
            tx = if (st.transmitting) LevelMeter.smoothLevel(tx, LevelMeter.rmsToDisplay(rawTx)) else 0.0
            if (rx != st.rx || tx != st.tx) _state.update { it.copy(rx = rx, tx = tx) }
        }
    }

    companion object { private const val TAG = "LiveKitEngine" }
}
