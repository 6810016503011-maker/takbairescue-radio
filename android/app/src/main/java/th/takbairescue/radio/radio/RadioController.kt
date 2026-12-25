package th.takbairescue.radio.radio

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.util.Base64
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import th.takbairescue.radio.Prefs
import th.takbairescue.radio.core.ConnectionState
import th.takbairescue.radio.core.FloorRules
import th.takbairescue.radio.core.PttArbiter
import th.takbairescue.radio.core.RadioChannel
import th.takbairescue.radio.core.RadioMember
import th.takbairescue.radio.core.RadioRole
import th.takbairescue.radio.core.ToneRules
import th.takbairescue.radio.core.ReconnectPolicy
import th.takbairescue.radio.core.chooseTransport
import th.takbairescue.radio.core.TRANSPORT_MIN_DWELL_MS
import th.takbairescue.radio.core.TRANSPORT_STABLE_MS
import th.takbairescue.radio.CrashLog
import th.takbairescue.radio.core.KnownMember
import th.takbairescue.radio.core.RemoteWake
import th.takbairescue.radio.core.ZelloBridgeStatus
import th.takbairescue.radio.core.connectErrorMessage
import th.takbairescue.radio.core.disconnectErrorMessage
import th.takbairescue.radio.core.isFatalAuthError
import th.takbairescue.radio.core.isMinutesQuotaError
import th.takbairescue.radio.core.loginErrorMessage
import th.takbairescue.radio.core.MINUTES_QUOTA_MESSAGE
import th.takbairescue.radio.core.RECONNECTING_MESSAGE
import th.takbairescue.radio.core.normalizeCallsign
import th.takbairescue.radio.net.ApiResult
import th.takbairescue.radio.net.PowerCommand
import th.takbairescue.radio.net.RadioApi
import th.takbairescue.radio.net.TokenResult
import th.takbairescue.radio.dispatch.PttLocation
import th.takbairescue.radio.overlay.FloatingPttController

data class PendingAnnouncement(
    val id: String,
    val from: String,
    val text: String,
    val priority: Boolean,
    val at: String,
)

/** Everything the screens and the notification show. */
data class RadioUiState(
    val powered: Boolean = false,
    val wantOn: Boolean = false,
    val connection: ConnectionState = ConnectionState.OFFLINE,
    val callsign: String? = null,
    val role: RadioRole = RadioRole.REGULAR,
    val admin: Boolean = false,
    val channel: RadioChannel = RadioChannel.MAIN,
    val members: List<RadioMember> = emptyList(),
    val activeSpeaker: String? = null,
    val busyMessage: String? = null,
    val transmitting: Boolean = false,
    val pttEnabled: Boolean = false,
    val rx: Double = 0.0,
    val tx: Double = 0.0,
    val zello: ZelloBridgeStatus = ZelloBridgeStatus(),
    val zelloEnabled: Boolean = false,
    val backupEnabled: Boolean = false,
    val backupStatus: BackupStatus = BackupStatus.IDLE,
    val statusMessage: String? = null,
    val loginError: String? = null,
    val pending: Boolean = false,
    val reconnectAttempt: Int = 0,
    val remoteOff: Boolean = false,
    val notice: String? = null,
    val talkSecondsLeft: Int? = null,
    val vox: Boolean = false,
    val transportLabel: String? = null,
    val useBackup: Boolean = false,
    val linkUp: Boolean = false,
    val announcement: PendingAnnouncement? = null,
    val updateVersion: String? = null,
    val updateUrl: String? = null,
    val updateMandatory: Boolean = false,
    val updateBusy: Boolean = false,
    val updateError: String? = null,
)

/**
 * Single owner of the radio (lives in the app process, driven by [RadioService]).
 * The UI is only a remote control: closing the screen never stops the radio.
 * The radio turns off only by: user "ปิดวิทยุ" (+confirm), server power command, kick/ban.
 */
@SuppressLint("StaticFieldLeak")
object RadioController : LiveKitEngine.Listener {
    private const val TAG = "RadioController"
    private const val MIC_DENIED = "ไม่ได้รับอนุญาตให้ใช้ไมโครโฟน จึงรับฟังได้อย่างเดียว"
    private lateinit var app: Context
    private lateinit var location: PttLocation
    private var transmissionId = ""
    @Volatile private var lastDispatch: JSONObject? = null
    lateinit var prefs: Prefs
        private set
    private val crashHandler = CoroutineExceptionHandler { _, e -> CrashLog.record(e, fatal = false, where = "RadioController") }
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate + crashHandler)
    private val connectMutex = Mutex()

    private val _ui = MutableStateFlow(RadioUiState())
    val ui: StateFlow<RadioUiState> = _ui

    private lateinit var engine: LiveKitEngine
    private var backup: BackupChannel? = null
    private var backupJob: Job? = null
    private var current: TokenResult? = null
    private var setupBackupUrl: String? = null
    private var setupZelloUrl: String? = null
    private var reconnectJob: Job? = null
    private var refreshJob: Job? = null
    private var zelloJob: Job? = null
    private var controlPollJob: Job? = null
    private var tickJob: Job? = null
    private var inboxJob: Job? = null
    @Volatile var uiVisible = false
        set(v) { field = v; syncZelloPolling(); syncVox() }
    private val heard = LinkedHashSet<String>()
    private var tones: ToneGenerator? = null
    var tonePlayer: TonePlayer? = null
        private set
    private var startToneJob: Job? = null
    private var setupPollJob: Job? = null
    private var lastFailoverAt = 0L
    private var livekitSince = 0L
    private var wasUsingBackup = false
    private var promotingLiveKit = false

    lateinit var ptt: PttArbiter
        private set

    fun api() = RadioApi(prefs.serverUrl)

    fun liveToken(): String = current?.token.orEmpty()

    private fun preferBackup(): Boolean =
        prefs.preferBackup || prefs.minutesQuotaUntil > System.currentTimeMillis()

    private fun livekitStable(): Boolean =
        engine.isConnected && livekitSince > 0L && System.currentTimeMillis() - livekitSince >= TRANSPORT_STABLE_MS

    private fun transportChoice(s: RadioUiState, backupAvailable: Boolean) = chooseTransport(
        s.channel, s.wantOn && !s.remoteOff, engine.isConnected, backupAvailable,
        preferBackup = preferBackup(), livekitStable = livekitStable(), lastFailoverAt = lastFailoverAt,
    )

    fun init(context: Context) {
        if (::app.isInitialized) return
        app = context.applicationContext
        prefs = Prefs(app)
        ptt = PttArbiter(prefs.maxTalkSeconds * 1000L, onHeldChanged = { held, reason -> onPttHeld(held, reason) })
        location = PttLocation(app)
        engine = LiveKitEngine(app, scope, { api() }, this)
        engine.noiseSuppression = prefs.noiseSuppression
        engine.txTap = voxTap
        engine.setVolume(prefs.volume)
        tonePlayer = runCatching { TonePlayer(app, prefs) }.getOrNull()
        _ui.update {
            it.copy(channel = runCatching { RadioChannel.valueOf(prefs.channel) }.getOrDefault(RadioChannel.MAIN),
                wantOn = prefs.wantOn, remoteOff = prefs.remoteOff, vox = prefs.vox)
        }
        scope.launch { engine.state.collect { e -> mergeEngine(e) } }
        syncVox()
        startUpdateCheck()
        startControlWatch()
        registerFcmToken()
    }

    // ---------------------------------------------------------------- login / power

    private val voiceRecorder by lazy { PttVoiceRecorder(app) }

    fun applyMemberUser(user: org.json.JSONObject, session: String) {
        prefs.session = session
        prefs.memberUsername = user.optString("username")
        prefs.memberStatus = user.optString("status")
        prefs.memberFullName = user.optString("fullName")
        prefs.memberRadioId = user.optString("radioId")
        prefs.memberPhone = user.optString("phone")
        prefs.memberProfileComplete = user.optBoolean("profileComplete")
        if (user.optString("radioId").isNotBlank()) prefs.lastCallsign = user.optString("radioId")
    }

    fun memberLogin(username: String, password: String, register: Boolean) {
        _ui.update { it.copy(pending = true, loginError = null) }
        scope.launch {
            val result = if (register) api().authRegister(username, password) else api().authLogin(username, password)
            when (result) {
                is ApiResult.Err -> _ui.update { it.copy(pending = false, loginError = loginErrorMessage(result.error)) }
                is ApiResult.Ok -> {
                    val session = result.value.optString("session")
                    val user = result.value.optJSONObject("user")
                    if (session.isBlank() || user == null) {
                        _ui.update { it.copy(pending = false, loginError = "เข้าสู่ระบบไม่สำเร็จ") }
                        return@launch
                    }
                    applyMemberUser(user, session)
                    _ui.update { it.copy(pending = false, loginError = null) }
                    if (user.optString("status") == "approved" && user.optBoolean("profileComplete")) {
                        enterApprovedRadio(session)
                    }
                }
            }
        }
    }

    fun saveMemberProfile(fullName: String, radioId: String, phone: String, avatar: String?) {
        _ui.update { it.copy(pending = true, loginError = null) }
        scope.launch {
            val fields = org.json.JSONObject().put("fullName", fullName).put("radioId", radioId).put("phone", phone)
            if (!avatar.isNullOrBlank()) fields.put("avatar", avatar)
            when (val result = api().authProfile(prefs.session, fields)) {
                is ApiResult.Err -> _ui.update { it.copy(pending = false, loginError = loginErrorMessage(result.error)) }
                is ApiResult.Ok -> {
                    result.value.optJSONObject("user")?.let { applyMemberUser(it, prefs.session) }
                    _ui.update { it.copy(pending = false) }
                    if (prefs.memberStatus == "approved" && prefs.memberProfileComplete) enterApprovedRadio(prefs.session)
                }
            }
        }
    }

    fun refreshMemberStatus() {
        if (prefs.session.isEmpty() || !prefs.session.startsWith("ms1.")) return
        scope.launch {
            when (val me = api().authMe(prefs.session)) {
                is ApiResult.Err -> if (me.error == "login_required") signOut()
                is ApiResult.Ok -> {
                    me.value.optJSONObject("user")?.let { applyMemberUser(it, prefs.session) }
                    if (prefs.memberStatus == "approved" && prefs.memberProfileComplete && !prefs.wantOn) {
                        enterApprovedRadio(prefs.session)
                    }
                    if (prefs.memberStatus != "approved" && prefs.wantOn) {
                        sessionInvalid(loginErrorMessage(if (prefs.memberStatus == "suspended") "account_suspended" else "pending_approval"))
                    }
                }
            }
        }
    }

    private fun enterApprovedRadio(session: String) {
        scope.launch {
            when (val r = api().loginWithSession(session)) {
                is ApiResult.Err -> _ui.update { it.copy(loginError = loginErrorMessage(r.error), pending = false) }
                is ApiResult.Ok -> {
                    r.value.session?.let { prefs.session = it }
                    prefs.wantOn = true; prefs.remoteOff = false
                    _ui.update { it.copy(wantOn = true, remoteOff = false, pending = false) }
                    RadioService.start(app)
                    WatchdogReceiver.schedule(app)
                    connectWith(r.value)
                    registerFcmToken()
                }
            }
        }
    }

    fun login(callsign: String, accessCode: String, priorityCode: String, asAdmin: Boolean) {
        val normalized = normalizeCallsign(callsign)
        if (!asAdmin) {
            _ui.update { it.copy(loginError = loginErrorMessage("login_required")) }; return
        }
        if (normalized == null && !asAdmin) {
            _ui.update { it.copy(loginError = loginErrorMessage("invalid_callsign")) }; return
        }
        prefs.adminPin = accessCode
        _ui.update { it.copy(pending = true, loginError = null, statusMessage = null, notice = null) }
        scope.launch {
            when (val r = api().login(normalized ?: callsign.trim(), accessCode, priorityCode, asAdmin)) {
                is ApiResult.Err -> _ui.update { it.copy(pending = false, loginError = loginErrorMessage(r.error)) }
                is ApiResult.Ok -> {
                    prefs.lastCallsign = r.value.identity
                    r.value.session?.let { prefs.session = it }
                    prefs.wantOn = true; prefs.remoteOff = false
                    _ui.update { it.copy(wantOn = true, remoteOff = false) }
                    RadioService.start(app)
                    WatchdogReceiver.schedule(app)
                    val ok = connectWith(r.value)
                    _ui.update { it.copy(pending = false, loginError = null,
                        statusMessage = if (ok) it.statusMessage else connectErrorMessage(engine.lastConnectError)) }
                    if (!ok) scheduleReconnect()
                    registerFcmToken()
                }
            }
        }
    }

    val hasSession: Boolean get() = prefs.session.isNotEmpty()

    /** "เปิดวิทยุ" with the remembered session (or auto start from the service). */
    fun powerOn(fromUser: Boolean) {
        if (prefs.session.isEmpty()) return
        if (fromUser) { prefs.remoteOff = false; _ui.update { it.copy(remoteOff = false, notice = null) } }
        prefs.wantOn = true
        _ui.update { it.copy(wantOn = true, pending = true) }
        RadioService.start(app)
        FloatingPttController.sync(app)
        WatchdogReceiver.schedule(app)
        if (prefs.remoteOff) { _ui.update { it.copy(pending = false) }; enterRemoteOff(); return }
        scope.launch {
            val ok = restoreAndConnect()
            _ui.update { it.copy(pending = false) }
            if (!ok) scheduleReconnect()
        }
    }

    /** User pressed "ปิดวิทยุ" and confirmed. */
    fun powerOff() {
        prefs.wantOn = false
        stopEverything()
        _ui.update { it.copy(wantOn = false) }
        WatchdogReceiver.cancel(app)
        RadioService.stop(app)
        FloatingPttController.sync(app)
        startControlWatch()
    }

    fun signOut() {
        val s = prefs.session
        val fcm = prefs.fcmToken
        val live = current?.token.orEmpty()
        val memberSession = prefs.session
        prefs.session = ""
        prefs.memberStatus = ""
        prefs.memberUsername = ""
        ChatStore.stop()
        if (memberSession.startsWith("ms1.")) scope.launch { api().authLogout(memberSession) }
        powerOff()
        controlPollJob?.cancel(); controlPollJob = null
        if (s.isNotEmpty() || fcm.isNotEmpty()) scope.launch {
            if (live.isNotEmpty() || s.isNotEmpty()) {
                runCatching { api().registerFcm(live, s, fcm, prefs.allowRemoteWake, remove = true) }
            }
            if (s.isNotEmpty()) api().logout(s)
        }
        _ui.update { RadioUiState(channel = it.channel, updateVersion = it.updateVersion, updateUrl = it.updateUrl, updateMandatory = it.updateMandatory, updateBusy = it.updateBusy, updateError = it.updateError) }
    }

    private fun stopEverything() {
        reconnectJob?.cancel(); refreshJob?.cancel(); controlPollJob?.cancel(); tickJob?.cancel(); setupPollJob?.cancel(); inboxJob?.cancel()
        livekitSince = 0L; promotingLiveKit = false
        ptt.releaseAll("power-off")
        FloatingPttController.sync(app)
        stopBackup()
        engine.disconnect()
        current = null
        _ui.update { it.copy(powered = false, connection = ConnectionState.OFFLINE, members = emptyList(),
            transmitting = false, activeSpeaker = null, busyMessage = null, rx = 0.0, tx = 0.0, reconnectAttempt = 0) }
    }

    private suspend fun restoreAndConnect(): Boolean {
        val cached = current
        // Reuse a still-valid LiveKit token (avoids a KV write per reconnect attempt on the Worker).
        if (cached != null && jwtSecondsLeft(cached.token) > 600) return connectWith(cached)
        return when (val r = api().restore(prefs.session)) {
            is ApiResult.Ok -> { r.value.session?.let { prefs.session = it }; connectWith(r.value) }
            is ApiResult.Err -> {
                if (isFatalAuthError(r.error)) {
                    sessionInvalid(if (r.error == "banned") loginErrorMessage("banned") else "ล็อกอินหมดอายุ กรุณาเข้าสู่ระบบใหม่")
                } else {
                    _ui.update {
                        it.copy(
                            wantOn = true,
                            connection = ConnectionState.RECONNECTING,
                            statusMessage = connectErrorMessage(r.error),
                        )
                    }
                }
                false
            }
        }
    }

    private suspend fun connectWith(result: TokenResult): Boolean = connectMutex.withLock {
        if (!prefs.wantOn || prefs.remoteOff) return false
        current = result
        result.control?.let { applyControl(it) }
        registerFcmToken()
        ChatStore.start()
        if (prefs.remoteOff) return false
        _ui.update {
            it.copy(
                callsign = result.identity, role = result.role, admin = result.admin,
                powered = true, wantOn = true,
            )
        }
        ProfileStore.configure(api().base, result.token)
        loadSetup()
        startSessionRefresh()
        startTick()
        startInbox()
        checkControl()
        startControlWatch()
        startSetupPoll()
        syncBackupTransport()
        val skipLiveKit = preferBackup()
        val ok = if (skipLiveKit) false else engine.connect(result)
        if (ok) {
            livekitSince = System.currentTimeMillis()
            _ui.update { it.copy(powered = true, reconnectAttempt = 0, statusMessage = if (micGranted()) null else MIC_DENIED) }
        } else if (isMinutesQuotaError(engine.lastConnectError)) {
            prefs.preferBackup = true
            runCatching { api().reportLinkEvent("minutes_quota", result.token) }
        }
        syncBackupTransport()
        ok || _ui.value.linkUp
    }

    private suspend fun loadSetup() {
        val s = api().setup()
        if (s != null) {
            if (!s.backupUrl.isNullOrBlank()) prefs.lastBackupUrl = s.backupUrl
            setupBackupUrl = s.backupUrl ?: prefs.lastBackupUrl.ifEmpty { null }
            setupZelloUrl = s.zelloUrl
            val prefer = s.minutesQuota || s.preferBackup
            val wasPrefer = preferBackup()
            prefs.preferBackup = prefer
            if (prefer) {
                val until = if (s.quotaUntil > 0L) s.quotaUntil else prefs.minutesQuotaUntil
                if (until > prefs.minutesQuotaUntil) prefs.minutesQuotaUntil = until
            } else {
                prefs.minutesQuotaUntil = 0L
                if (wasPrefer) scope.launch { promoteLiveKit() }
            }
            _ui.update { it.copy(backupEnabled = setupBackupUrl != null, zelloEnabled = s.zelloUrl != null) }
        } else if (prefs.lastBackupUrl.isNotEmpty()) {
            setupBackupUrl = prefs.lastBackupUrl
            _ui.update { it.copy(backupEnabled = true) }
        }
        val warmup = setupZelloUrl ?: setupBackupUrl
            ?.replace(Regex("^wss:"), "https:")
            ?.replace(Regex("^ws:"), "http:")
        if (!warmup.isNullOrBlank()) runCatching { api().warmup(warmup) }
        syncZelloPolling()
    }

    private fun sessionInvalid(message: String) {
        prefs.session = ""; prefs.wantOn = false
        stopEverything()
        _ui.update { it.copy(wantOn = false, notice = message) }
        WatchdogReceiver.cancel(app)
        RadioService.stop(app)
    }

    /** Endless reconnect; never turns the radio off by itself. */
    fun scheduleReconnect(immediate: Boolean = false) {
        if (!prefs.wantOn || prefs.remoteOff || prefs.session.isEmpty()) return
        if (engine.isConnected) return
        // Quota flag is set: stay on the working backup. Do not hunt LiveKit from the client.
        if (preferBackup() && _ui.value.linkUp) return
        if (immediate) reconnectJob?.cancel()
        if (reconnectJob?.isActive == true) return
        reconnectJob = scope.launch {
            var attempt = _ui.value.reconnectAttempt
            while (isActive && prefs.wantOn && !prefs.remoteOff && !engine.isConnected) {
                if (preferBackup() && _ui.value.linkUp) return@launch
                val quota = preferBackup() || isMinutesQuotaError(engine.lastConnectError)
                val alreadyUp = _ui.value.linkUp
                if (!immediate || attempt > 0 || alreadyUp) delay(ReconnectPolicy.delayFor(attempt, quota))
                attempt += 1
                if (!alreadyUp) {
                    _ui.update {
                        it.copy(
                            reconnectAttempt = attempt,
                            connection = ConnectionState.RECONNECTING,
                            statusMessage = if (quota) MINUTES_QUOTA_MESSAGE else RECONNECTING_MESSAGE,
                        )
                    }
                }
                if (preferBackup()) {
                    syncBackupTransport()
                    continue
                }
                if (restoreAndConnect()) {
                    val mic = if (micGranted()) null else MIC_DENIED
                    _ui.update { it.copy(statusMessage = if (engine.isConnected) mic else it.statusMessage) }
                    if (engine.isConnected || _ui.value.linkUp) break
                }
            }
        }
    }

    /** Network came back (or changed Wi-Fi <-> 4G): retry now. */
    fun onNetworkAvailable() {
        if (!engine.isConnected) scheduleReconnect(immediate = true)
        backup?.let { if (it.state.value.status == BackupStatus.DISCONNECTED) { stopBackup(); startBackup() } }
    }

    private fun startSessionRefresh() {
        refreshJob?.cancel()
        refreshJob = scope.launch {
            while (isActive) {
                val left = current?.token?.let { jwtSecondsLeft(it) } ?: 0L
                // Refresh the LiveKit JWT before the 6 h expiry; otherwise every 2–3 h.
                val waitMs = if (left in 1..1_800) (left - 600).coerceAtLeast(30) * 1000L
                else (120 + (0..60).random()) * 60_000L
                delay(waitMs)
                val s = prefs.session.ifEmpty { break }
                when (val r = api().restore(s)) {
                    is ApiResult.Ok -> { r.value.session?.let { prefs.session = it }; current = r.value }
                    is ApiResult.Err -> if (isFatalAuthError(r.error)) sessionInvalid(if (r.error == "banned") loginErrorMessage("banned") else "ล็อกอินหมดอายุ กรุณาเข้าสู่ระบบใหม่")
                }
            }
        }
    }

    private var updateJob: Job? = null
    private var manifestEtag: String? = null
    private var dismissedUpdateVersion: String? = null

    private fun startUpdateCheck() {
        if (updateJob?.isActive == true) return
        updateJob = scope.launch {
            while (isActive) {
                runCatching { checkAppUpdate() }
                delay(60 * 60 * 1000L)
            }
        }
    }

    /** Called from MainActivity when the app is opened or returns to the foreground. */
    fun onAppOpened() {
        dismissedUpdateVersion = null
        scope.launch { runCatching { checkAppUpdate() } }
    }

    private suspend fun checkAppUpdate() {
        val (body, etag) = api().appManifest(manifestEtag)
        if (etag != null) manifestEtag = etag
        if (body != null) offerUpdate(body)
    }

    private fun offerUpdate(body: org.json.JSONObject) {
        val offer = AppUpdate.offerFrom(
            body,
            th.takbairescue.radio.BuildConfig.VERSION_CODE,
            th.takbairescue.radio.BuildConfig.VERSION_NAME,
            api().base,
            dismissedUpdateVersion,
        ) ?: return
        _ui.update {
            it.copy(updateVersion = offer.version, updateUrl = offer.url, updateMandatory = offer.mandatory, updateError = null)
        }
    }

    fun dismissUpdate() {
        dismissedUpdateVersion = _ui.value.updateVersion
        _ui.update { it.copy(updateVersion = null, updateUrl = null, updateMandatory = false, updateBusy = false, updateError = null) }
    }

    fun installUpdate(context: android.content.Context) {
        val url = _ui.value.updateUrl ?: return
        if (_ui.value.updateBusy) return
        _ui.update { it.copy(updateBusy = true, updateError = null) }
        scope.launch {
            val error = AppUpdateInstaller.downloadAndInstall(context, url)
            _ui.update { it.copy(updateBusy = false, updateError = error) }
        }
    }

    /** Compare TAKBAIRESCUEPOC-x.y.z.apk against the running versionName. Kept for tests and older callers. */
    internal fun newerApkVersion(latestName: String, current: String): String? {
        val ver = AppUpdate.versionFromApkName(latestName) ?: return null
        return if (AppUpdate.compareVersions(ver, current) > 0) ver else null
    }

    private fun startInbox() {
        inboxJob?.cancel()
        inboxJob = scope.launch {
            while (isActive) {
                refreshInbox()
                delay(3_000)
            }
        }
    }

    private suspend fun refreshInbox() {
        val token = current?.token ?: return
        runCatching { ProfileStore.refresh(api(), token) }
        val body = api().getDispatch(token) ?: return
        lastDispatch = body
        offerUpdate(body)
        val me = current?.identity
        val arr = body.optJSONArray("announcements") ?: JSONArray()
        var pending: PendingAnnouncement? = null
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val acks = o.optJSONArray("acks")
            val already = (0 until (acks?.length() ?: 0)).any {
                acks?.optJSONObject(it)?.optString("identity") == me
            }
            if (!already) {
                pending = PendingAnnouncement(
                    id = o.optString("id"),
                    from = o.optString("from"),
                    text = o.optString("text"),
                    priority = o.optBoolean("priority"),
                    at = o.optString("at"),
                )
                break
            }
        }
        val prev = _ui.value.announcement
        if (pending != null && pending.id != prev?.id) {
            RadioService.notifyAnnouncement(app, pending)
        }
        if (prev?.id != pending?.id) _ui.update { it.copy(announcement = pending) }
    }

    fun offerAnnouncement(payload: JSONObject) {
        val id = payload.optString("id")
        if (id.isEmpty()) return
        val me = current?.identity
        if (me != null && me == payload.optString("from")) return
        val pending = PendingAnnouncement(
            id = id,
            from = payload.optString("from"),
            text = payload.optString("text"),
            priority = payload.optBoolean("priority"),
            at = payload.optString("at"),
        )
        if (_ui.value.announcement?.id == id) return
        RadioService.notifyAnnouncement(app, pending)
        _ui.update { it.copy(announcement = pending) }
    }

    fun ackAnnouncement() {
        val item = _ui.value.announcement ?: return
        val token = current?.token ?: return
        _ui.update { it.copy(announcement = null) }
        scope.launch { api().ackAnnouncement(token, item.id) }
    }

    suspend fun saveProfile(fields: Map<String, Any?>): Result<th.takbairescue.radio.radio.PublicProfile> {
        val token = current?.token ?: return Result.failure(IllegalStateException("auth"))
        val result = ProfileStore.save(api(), token, fields)
        result.getOrNull()?.let { broadcastProfile(it) }
        return result
    }

    fun offerProfileUpdate(payload: JSONObject) {
        val identity = payload.optString("identity")
        if (identity.isEmpty()) return
        // applyUpdate keeps the higher photoVersion so a stale isolate cannot roll a peer back.
        ProfileStore.applyUpdate(payload)
    }

    private fun broadcastProfile(profile: th.takbairescue.radio.radio.PublicProfile) {
        val payload = JSONObject()
            .put("t", "profile_updated")
            .put("type", "profile_updated")
            .put("identity", profile.identity)
            .put("callsign", profile.callsign)
            .put("displayName", profile.displayName)
            .put("unit", profile.unit)
            .put("photoVersion", profile.photoVersion)
            .put("updatedAt", java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.format(java.util.Date()))
        runCatching { backup?.sendControl(payload) }
        runCatching { engine.publishDispatch(payload.toString().toByteArray(Charsets.UTF_8)) }
    }

    private fun startTick() {
        tickJob?.cancel()
        tickJob = scope.launch {
            while (isActive) {
                delay(250)
                val left = ptt.tick()
                val secs = left?.let { ((it + 999) / 1000).toInt() }
                if (secs == 10) beep(ToneGenerator.TONE_PROP_BEEP2)
                if (_ui.value.talkSecondsLeft != secs) _ui.update { it.copy(talkSecondsLeft = secs) }
            }
        }
    }

    // ---------------------------------------------------------------- PTT

    /** Every PTT source ends here (screen, notification, side key, media, HFP, HID, accessibility). */
    fun pttDown(source: String, mode: PttArbiter.Mode = PttArbiter.Mode.HOLD, deviceId: String? = null) {
        if (!::ptt.isInitialized) return
        ptt.press(source, mode, deviceId)
    }

    fun pttUp(source: String) {
        if (!::ptt.isInitialized) return
        ptt.release(source)
    }

    private fun onPttHeld(held: Boolean, reason: String) {
        val st = _ui.value
        if (held) {
            if (!RadioService.micActive && micGranted()) {
                beep(ToneGenerator.TONE_PROP_NACK)
                ptt.releaseAll("mic-background")
                _ui.update { it.copy(statusMessage = "แตะเปิดแอปหนึ่งครั้งเพื่อเปิดไมโครโฟน (Android ไม่ให้เปิดไมค์จากเบื้องหลังหลังรีสตาร์ท)") }
                return
            }
            if (!st.pttEnabled) {
                beep(ToneGenerator.TONE_PROP_NACK)
                ptt.releaseAll("busy")
                if (!micGranted()) _ui.update { it.copy(statusMessage = MIC_DENIED) }
                return
            }
            runCatching { voiceRecorder.start() }
            val c = current
            val backupUrl = setupBackupUrl
            if (c != null && backupUrl != null) scope.launch {
                api().notifyTalk(backupUrl, c.token, when (st.channel) {
                    RadioChannel.BACKUP -> "ช่องสื่อสารสำรอง"; RadioChannel.ZELLO -> "Zello"; RadioChannel.MAIN -> "ช่องหลัก"
                })
            }
        } else {
            val token = current?.token.orEmpty()
            if (token.isNotEmpty()) scope.launch { runCatching { voiceRecorder.finishAndUpload(token) } }
        }
        if (!held && reason == "timeout") {
            beep(ToneGenerator.TONE_PROP_NACK)
            _ui.update { it.copy(statusMessage = "ตัดการส่งอัตโนมัติ (พูดเกิน ${prefs.maxTalkSeconds} วินาที)") }
        } else if (reason.startsWith("release:") && !reason.startsWith("release:screen") && !reason.startsWith("release:vox")) {
            beep(ToneGenerator.TONE_PROP_ACK)
        }
        startToneJob?.cancel(); startToneJob = null
        if (held && !reason.startsWith("press:vox") && prefs.startTone) {
            // Start tone: only this phone hears it; the mic stays closed until it ends (max 1 s).
            val playing = tonePlayer?.play(TonePlayer.Kind.START, ToneRules.START_MAX_WAIT_MS)
            if (playing != null) {
                val (stream, waitMs) = playing
                startToneJob = scope.launch {
                    try {
                        delay(waitMs)
                    } finally {
                        tonePlayer?.stop(stream)
                    }
                    if (ptt.held) routePtt(true)
                }
                return
            }
        }
        routePtt(held)
    }

    private fun routePtt(held: Boolean) {
        if (useBackupTransport()) backup?.setHeld(held) else engine.setPtt(held)
        val token = current?.token
        val identity = current?.identity
        val channel = if (useBackupTransport()) "backup" else "main"
        if (!held) location.onHeld(false) {}
        if (token.isNullOrEmpty() || identity.isNullOrEmpty()) return
        if (held) {
            transmissionId = "tx-${System.currentTimeMillis()}"
            scope.launch {
                runCatching {
                    api().postDispatch(token, "talk", mapOf("phase" to "start", "channel" to channel, "transmissionId" to transmissionId))
                }
            }
            location.onHeld(true) { fix -> sendLoc(identity, token, channel, fix) }
        } else {
            val id = transmissionId
            scope.launch {
                runCatching {
                    api().postDispatch(token, "talk", mapOf("phase" to "end", "channel" to channel, "transmissionId" to id))
                }
            }
        }
    }

    private fun sendLoc(identity: String, token: String, channel: String, fix: PttLocation.Fix) {
        val payload = JSONObject()
            .put("t", "loc").put("type", "loc").put("i", identity).put("identity", identity)
            .put("lat", fix.lat).put("lng", fix.lng).put("down", true).put("ch", channel).put("id", transmissionId)
        if (useBackupTransport()) backup?.sendControl(payload)
        else engine.publishDispatch(payload.toString().toByteArray(Charsets.UTF_8))
        val id = transmissionId
        scope.launch {
            runCatching {
                api().postDispatch(token, "position", mapOf(
                    "channel" to channel, "transmissionId" to id, "lat" to fix.lat, "lng" to fix.lng,
                ))
            }
        }
    }

    suspend fun dispatchSnapshot(talkStart: Long): String {
        val token = current?.token
        if (!token.isNullOrEmpty()) {
            lastDispatch = api().getDispatch(token) ?: lastDispatch
        }
        val ui = _ui.value
        val talker = if (ui.transmitting) ui.callsign else ui.activeSpeaker
        val tx = if (!talker.isNullOrEmpty() && talkStart > 0) {
            val sec = ((System.currentTimeMillis() - talkStart) / 1000L).toInt().coerceAtLeast(0)
            String.format("%02d:%02d", sec / 60, sec % 60)
        } else "00:00"
        val live = JSONObject()
            .put("online", ui.linkUp)
            .put("count", ui.members.size)
            .put("talker", talker ?: "")
            .put("channel", if (ui.useBackup) "ช่องสำรอง" else "ช่องหลัก")
            .put("tx", tx)
            .put("transmitting", ui.transmitting)
        val stored = lastDispatch
        val state = JSONObject()
            .put("positions", stored?.optJSONObject("positions") ?: JSONObject())
            .put("history", stored?.optJSONArray("history") ?: JSONArray())
            .put("announcements", stored?.optJSONArray("announcements") ?: JSONArray())
        val photos = JSONObject()
        val labels = JSONObject()
        for (profile in ProfileStore.profiles.value.values) {
            val label = profile.callsign.ifBlank { profile.displayName }.ifBlank { profile.identity }
            labels.put(profile.identity, label)
            if (profile.callsign.isNotBlank()) labels.put(profile.callsign, label)
            val url = ProfileStore.photoUrl(profile.identity, profile.photoVersion) ?: continue
            photos.put(profile.identity, url)
            if (profile.callsign.isNotBlank()) photos.put(profile.callsign, url)
        }
        return JSONObject().put("state", state).put("live", live).put("photos", photos).put("labels", labels).toString()
    }

    fun sendAnnouncement(text: String, priority: Boolean, lat: Double?, lng: Double?) {
        scope.launch { sendAnnouncementNow(text, priority, lat, lng) }
    }

    suspend fun sendAnnouncementNow(text: String, priority: Boolean, lat: Double? = null, lng: Double? = null): String {
        val token = current?.token ?: return "ยังไม่ได้เชื่อมต่อ"
        val identity = current?.identity ?: return "ยังไม่ได้เชื่อมต่อ"
        if (!_ui.value.admin) return "ไม่มีสิทธิ์ผู้ดูแล"
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return "กรุณาพิมพ์ข้อความประกาศ"
        val fields = mutableMapOf<String, Any?>("text" to trimmed, "priority" to priority)
        if (lat != null && lng != null) { fields["lat"] = lat; fields["lng"] = lng }
        val res = api().postDispatch(token, "announce", fields) ?: return "ส่งประกาศไม่สำเร็จ"
        if (!res.optBoolean("ok")) {
            return when (res.optString("error")) {
                "admin_only" -> "ไม่มีสิทธิ์ผู้ดูแล"
                "text" -> "กรุณาพิมพ์ข้อความประกาศ"
                "rate" -> "ส่งประกาศถี่เกินไป รอสักครู่"
                else -> "ส่งประกาศไม่สำเร็จ (${res.optString("error").ifEmpty { "unavailable" }})"
            }
        }
        val ann = res.optJSONObject("announcement") ?: return "ส่งประกาศไม่สำเร็จ"
        val payload = JSONObject()
            .put("t", "announce").put("type", "announce")
            .put("id", ann.optString("id"))
            .put("from", ann.optString("from", identity))
            .put("text", ann.optString("text", trimmed))
            .put("priority", ann.optBoolean("priority", priority))
            .put("at", ann.optString("at"))
        if (ann.has("lat") && !ann.isNull("lat")) payload.put("lat", ann.optDouble("lat"))
        if (ann.has("lng") && !ann.isNull("lng")) payload.put("lng", ann.optDouble("lng"))
        if (useBackupTransport()) backup?.sendControl(payload)
        else engine.publishDispatch(payload.toString().toByteArray(Charsets.UTF_8))
        return if (priority) "ส่งประกาศด่วนแล้ว" else "ส่งประกาศแล้ว"
    }

    override fun onFloorDenied(holder: String?) {
        scope.launch { ptt.releaseAll("denied"); beep(ToneGenerator.TONE_PROP_NACK) }
    }

    override fun onMicDenied() {
        scope.launch { ptt.releaseAll("mic-denied"); _ui.update { it.copy(statusMessage = MIC_DENIED) } }
    }

    // ---------------------------------------------------------------- channels

    fun selectChannel(next: RadioChannel) {
        if (next == RadioChannel.BACKUP && !_ui.value.backupEnabled) return
        if (next == RadioChannel.ZELLO && !_ui.value.zelloEnabled) return
        ptt.releaseAll("channel")
        prefs.channel = next.name
        _ui.update { it.copy(channel = next) }
        syncBackupTransport()
        syncZelloPolling()
    }

    private fun startBackup() {
        val url = setupBackupUrl ?: return
        val c = current ?: return
        if (backup != null) return
        val ch = BackupChannel(scope, url, "${c.room}-backup", { api().backupTicket(current?.token ?: "") },
            { who -> if (who != current?.identity) playEndTone("$who:${System.currentTimeMillis() / 1200}") })
        ch.txTap = voxTap
        backup = ch
        ch.connect()
        backupJob = scope.launch { ch.state.collect { b -> _ui.update { recompute(it.copy(backupStatus = b.status)) } } }
    }

    private fun stopBackup() {
        backupJob?.cancel(); backupJob = null
        backup?.disconnect(); backup = null
        _ui.update { it.copy(backupStatus = BackupStatus.IDLE) }
    }

    private fun syncZelloPolling() {
        val url = setupZelloUrl
        val want = url != null && engine.isConnected && (uiVisible || _ui.value.channel == RadioChannel.ZELLO)
        if (!want) { zelloJob?.cancel(); zelloJob = null; return }
        if (zelloJob?.isActive == true) return
        zelloJob = scope.launch {
            while (isActive) {
                val body = api().zelloStatus(url!!)
                val status = if (body == null) ZelloBridgeStatus(livekit = "disconnected", zello = "disconnected")
                else ZelloBridgeStatus.parse(body)
                _ui.update { recompute(it.copy(zello = status)) }
                delay(2000)
            }
        }
    }

    // ---------------------------------------------------------------- state merge

    private var transmittingMainCache = false
    private var busyMainCache: String? = null

    private fun mergeEngine(e: EngineState) {
        transmittingMainCache = e.transmitting
        busyMainCache = e.busyHolder
        val connection = when {
            engine.isConnected -> e.connection
            prefs.wantOn && !prefs.remoteOff && reconnectJob?.isActive == true -> ConnectionState.RECONNECTING
            else -> ConnectionState.OFFLINE
        }
        _ui.update {
            if (engine.isConnected && livekitSince == 0L) livekitSince = System.currentTimeMillis()
            if (!engine.isConnected) livekitSince = 0L
            val keepPower = engine.isConnected || (prefs.wantOn && !prefs.remoteOff && current != null)
            recompute(it.copy(connection = connection, members = e.members, activeSpeaker = e.activeSpeaker,
                rx = e.rx, tx = e.tx, powered = keepPower))
        }
    }

    /** Same derivation as console.tsx (panelBusy / panelPtt / sending). */
    private fun recompute(s: RadioUiState): RadioUiState {
        val connected = s.connection == ConnectionState.CONNECTED
        val mainBusy = busyMainCache?.let { "ช่องไม่ว่าง · $it กำลังพูด" }
        val mainPtt = FloorRules.pttAllowed(connected, engine.isConnected, s.role, busyMainCache, transmittingMainCache) && micGranted()
        val b = backup?.state?.value
        val backupBusy = b?.busy?.let { "ช่องไม่ว่าง · $it กำลังพูด" }
        val zelloBusy = if (s.zello.busy) (s.zello.speaker?.let { "ช่องไม่ว่าง · $it กำลังพูด" } ?: "ช่องไม่ว่าง") else null
        val backupAvailable = setupBackupUrl != null && current != null && s.wantOn && !s.remoteOff
        val choice = transportChoice(s, backupAvailable)
        val backupReady = b != null && (
            b.status == BackupStatus.CONNECTED ||
            b.status == BackupStatus.RECEIVING ||
            b.status == BackupStatus.TRANSMITTING
        )
        val busy = if (choice.useBackup) backupBusy else when (s.channel) {
            RadioChannel.ZELLO -> zelloBusy ?: mainBusy
            else -> mainBusy
        }
        val pttEnabled = if (choice.useBackup) {
            s.wantOn && !s.remoteOff && backupReady && b?.busy == null && micGranted()
        } else when (s.channel) {
            RadioChannel.ZELLO -> mainPtt && !s.zello.busy
            else -> mainPtt
        }
        val onBackup = choice.useBackup && b != null
        val transmitting = if (onBackup) b!!.status == BackupStatus.TRANSMITTING else transmittingMainCache
        val backupMembers = b?.members?.map { m -> m.copy(isLocal = m.identity == current?.identity) } ?: emptyList()
        val backupSpeaker = backupMembers.firstOrNull { it.status == th.takbairescue.radio.core.MemberStatus.TALKING }?.identity
        val connectedState = when {
            engine.isConnected -> ConnectionState.CONNECTED
            backupReady && choice.useBackup -> ConnectionState.CONNECTED
            else -> s.connection
        }
        return s.copy(
            busyMessage = busy, pttEnabled = pttEnabled, transmitting = transmitting,
            rx = if (onBackup) b!!.rx else s.rx, tx = if (onBackup) b!!.tx else if (transmitting) s.tx else 0.0,
            transportLabel = choice.label,
            useBackup = choice.useBackup,
            linkUp = if (choice.useBackup) backupReady else engine.isConnected,
            members = if (choice.useBackup) backupMembers else s.members,
            activeSpeaker = if (choice.useBackup) backupSpeaker else s.activeSpeaker,
            connection = connectedState,
            powered = s.powered || engine.isConnected || (choice.useBackup && backupReady),
        )
    }

    private fun useBackupTransport(): Boolean = _ui.value.useBackup

    private fun syncBackupTransport() {
        val s = _ui.value
        val backupAvailable = setupBackupUrl != null && current != null && s.wantOn && !s.remoteOff
        val choice = transportChoice(s, backupAvailable)
        if (choice.useBackup && !wasUsingBackup) lastFailoverAt = System.currentTimeMillis()
        wasUsingBackup = choice.useBackup
        if (choice.useBackup) startBackup() else if (s.channel != RadioChannel.BACKUP) stopBackup()
        _ui.update { recompute(it) }
    }

    private fun startSetupPoll() {
        if (setupPollJob?.isActive == true) return
        setupPollJob = scope.launch {
            while (isActive && prefs.wantOn) {
                delay(60_000)
                runCatching { loadSetup() }
                syncBackupTransport()
            }
        }
    }

    /** Start LiveKit beside the working backup; switch only after it is stable and the dwell has elapsed. */
    private suspend fun promoteLiveKit() {
        if (preferBackup() || !prefs.wantOn || prefs.remoteOff || promotingLiveKit) return
        if (System.currentTimeMillis() - lastFailoverAt < TRANSPORT_MIN_DWELL_MS && _ui.value.linkUp) return
        val result = current ?: return
        promotingLiveKit = true
        try {
            val ok = engine.connect(result)
            if (ok) {
                livekitSince = System.currentTimeMillis()
                delay(TRANSPORT_STABLE_MS)
                if (engine.isConnected && !preferBackup()) syncBackupTransport()
            } else if (isMinutesQuotaError(engine.lastConnectError)) {
                prefs.preferBackup = true
                runCatching { api().reportLinkEvent("minutes_quota", result.token) }
                if (engine.isConnected) engine.disconnect()
            } else {
                if (engine.isConnected) engine.disconnect()
            }
        } finally {
            promotingLiveKit = false
            syncBackupTransport()
        }
    }

    suspend fun submitProblemReport(): String {
        val c = current ?: return "ยังไม่ได้เชื่อมต่อ"
        val report = CrashLog.buildReport(app, _ui.value)
        return when (val r = api().admin("submit-report", c.token, mapOf("report" to report))) {
            is ApiResult.Ok -> "ส่งรายงานแล้ว รหัส " + r.value.optString("id", "-")
            is ApiResult.Err -> if (r.error == "unauthorized") "ไม่มีสิทธิ์ผู้ดูแล" else "ส่งรายงานไม่สำเร็จ (" + r.error + ")"
        }
    }


    // ---------------------------------------------------------------- engine callbacks

    override fun onRemoteEnded(identity: String, transmissionId: String?) {
        val key = transmissionId ?: "$identity:${System.currentTimeMillis() / 1200}"
        playEndTone(key)
    }

    private fun playEndTone(key: String) {
        if (!heard.add(key)) return
        while (heard.size > 200) heard.remove(heard.first())
        if (prefs.endTone && !_ui.value.transmitting) tonePlayer?.play(TonePlayer.Kind.END, ToneRules.MAX_DURATION_MS)
    }

    override fun onKicked() {
        scope.launch {
            prefs.session = ""; prefs.wantOn = false
            stopEverything()
            _ui.update { it.copy(wantOn = false, notice = "คุณถูกนำออกจากช่องโดยผู้ดูแล") }
            RadioService.stop(app)
        }
    }

    override fun onLinkLost() {
        scope.launch {
            livekitSince = 0L
            lastFailoverAt = System.currentTimeMillis()
            ptt.releaseAll("link-lost")
            _ui.update {
                it.copy(
                    powered = false,
                    connection = ConnectionState.RECONNECTING,
                    statusMessage = disconnectErrorMessage(engine.lastConnectError),
                )
            }
            scheduleReconnect()
            syncBackupTransport()
        }
    }

    override fun onControl(command: PowerCommand) {
        scope.launch { applyControl(command) }
    }

    fun onBackupPower(raw: String) {
        RadioApi.parseControlPacket(raw.toByteArray(Charsets.UTF_8))?.let { onControl(it) }
    }

    // ---------------------------------------------------------------- remote power (server command)

    fun applyRemotePower(command: PowerCommand) {
        scope.launch { applyControl(command) }
    }

    private fun applyControl(command: PowerCommand) {
        if (command.id == prefs.lastAppliedControlId) return
        prefs.lastAppliedControlId = command.id
        if (!command.on) {
            prefs.remoteOff = true
            enterRemoteOff()
        } else if (!RemoteWake.honorOn(prefs.wantOn, prefs.allowRemoteWake)) {
            // User turned the radio off and opted out of remote wake.
        } else if (prefs.remoteOff) {
            prefs.remoteOff = false
            if (!prefs.wantOn) prefs.wantOn = true
            _ui.update { it.copy(remoteOff = false, wantOn = true, notice = RemoteWake.NOTICE_REOPEN) }
            startRadioFromRemote()
            FloatingPttController.sync(app)
        } else if (!prefs.wantOn && prefs.allowRemoteWake) {
            prefs.wantOn = true
            _ui.update { it.copy(wantOn = true, remoteOff = false, notice = RemoteWake.NOTICE_WAKE) }
            startRadioFromRemote()
            FloatingPttController.sync(app)
        }
        startControlWatch()
    }

    private fun startRadioFromRemote() {
        val started = runCatching { RadioService.start(app) }.isSuccess
        WatchdogReceiver.schedule(app)
        if (!started) RadioService.notifyRemoteWake(app)
        scope.launch { if (!restoreAndConnect()) scheduleReconnect() }
    }

    fun setChatMuted(on: Boolean) {
        prefs.chatMuted = on
        registerFcmToken()
    }

    fun setAllowRemoteWake(on: Boolean) {
        prefs.allowRemoteWake = on
        if (!on && !prefs.wantOn) {
            controlPollJob?.cancel(); controlPollJob = null
        } else {
            startControlWatch()
        }
        registerFcmToken()
    }

    fun onNewFcmToken(token: String) {
        if (token.isBlank()) return
        prefs.fcmToken = token
        registerFcmToken()
    }

    fun registerFcmToken() {
        if (!::prefs.isInitialized) return
        val fcm = prefs.fcmToken
        val session = prefs.session
        if (fcm.isEmpty() || session.isEmpty()) return
        scope.launch {
            val live = current?.token
                ?: (api().restore(session) as? ApiResult.Ok)?.value?.also {
                    current = it
                    it.session?.let { next -> prefs.session = next }
                }?.token
                ?: ""
            runCatching { api().registerFcm(live, prefs.session, fcm, prefs.allowRemoteWake, chatMuted = prefs.chatMuted) }
        }
    }

    /** Radio is off by server command: audio disconnected, service stays as a light standby polling for "on". */
    private fun enterRemoteOff() {
        reconnectJob?.cancel()
        ptt.releaseAll("remote-off")
        stopBackup()
        engine.disconnect()
        _ui.update { it.copy(remoteOff = true, powered = false, connection = ConnectionState.OFFLINE,
            members = emptyList(), notice = "ผู้ดูแลสั่งปิดวิทยุ") }
        FloatingPttController.sync(app)
        startControlWatch()
    }

    /** Poll the latest power command. 10 s after remote off, 30 s standby after a manual off. */
    private fun startControlWatch() {
        if (!::prefs.isInitialized) return
        if (!RemoteWake.watchWanted(prefs.wantOn, prefs.session, prefs.allowRemoteWake)) {
            controlPollJob?.cancel(); controlPollJob = null
            return
        }
        if (controlPollJob?.isActive == true) return
        controlPollJob = scope.launch {
            while (isActive && RemoteWake.watchWanted(prefs.wantOn, prefs.session, prefs.allowRemoteWake)) {
                val wait = RemoteWake.pollDelayMs(prefs.wantOn, prefs.remoteOff, prefs.session, prefs.allowRemoteWake) ?: break
                delay(wait)
                checkControl()
            }
        }
    }

    /** Read-only poll (no KV write): POST /api/radio-admin {action:"control", token}. Old servers answer an error -> ignored. */
    private suspend fun checkControl() {
        if (prefs.session.isEmpty()) return
        val c = current ?: run {
            // Need a token: restore once (rare, standby only).
            (api().restore(prefs.session) as? ApiResult.Ok)?.value?.also { current = it; it.session?.let { s -> prefs.session = s } }
        } ?: return
        when (val r = api().control(c.token)) {
            is ApiResult.Ok -> r.value?.let { applyControl(it) }
            // Expired LiveKit token while in standby: drop it so the next poll restores the session once.
            is ApiResult.Err -> if (r.status == 401 && !engine.isConnected && jwtSecondsLeft(c.token) <= 0) current = null
        }
    }

    // ---------------------------------------------------------------- admin (small)

    suspend fun adminKick(callsign: String): String = adminCall("kick", mapOf("callsign" to callsign), "นำ $callsign ออกแล้ว")

    suspend fun adminPower(callsign: String?, on: Boolean): String =
        adminCall("radio-power", mapOf("callsign" to (callsign ?: "*"), "enabled" to on),
            (if (on) "สั่งเปิดวิทยุ " else "สั่งปิดวิทยุ ") + (callsign ?: "ทุกเครื่อง") + " แล้ว")

    suspend fun adminBan(callsign: String): String {
        val banned = adminCall("ban", mapOf("callsign" to callsign), "แบน $callsign แล้ว")
        if (banned.startsWith("แบน ")) {
            adminCall("kick", mapOf("callsign" to callsign), "")
        }
        return banned
    }

    suspend fun adminUnban(callsign: String): String =
        adminCall("unban", mapOf("callsign" to callsign), "ปลดแบน $callsign แล้ว")

    suspend fun adminBannedList(): Pair<List<String>?, String?> {
        val directory = adminDirectory()
        return directory.banned to directory.error
    }

    data class AdminDirectory(
        val banned: List<String>? = null,
        val knownMembers: List<KnownMember> = emptyList(),
        val error: String? = null,
    )

    suspend fun adminDirectory(): AdminDirectory {
        val c = current ?: run {
            val session = prefs.session
            if (session.isEmpty()) return AdminDirectory(error = "ยังไม่ได้เชื่อมต่อ")
            (api().restore(session) as? ApiResult.Ok)?.value?.also { current = it }
        } ?: return AdminDirectory(error = "ยังไม่ได้เชื่อมต่อ")
        return when (val r = api().admin("list", c.token)) {
            is ApiResult.Ok -> {
                val bannedArr = r.value.optJSONArray("banned")
                val banned = buildList {
                    if (bannedArr != null) for (i in 0 until bannedArr.length()) {
                        val name = bannedArr.optString(i)
                        if (name.isNotEmpty()) add(name)
                    }
                }
                val knownArr = r.value.optJSONArray("knownMembers")
                val known = buildList {
                    if (knownArr != null) for (i in 0 until knownArr.length()) {
                        val o = knownArr.optJSONObject(i) ?: continue
                        val callsign = o.optString("callsign")
                        if (callsign.isNotEmpty()) add(
                            KnownMember(
                                callsign = callsign,
                                role = o.optString("role").ifEmpty { "regular" },
                                hasFcm = o.optBoolean("hasFcm"),
                                allowRemoteWake = o.optBoolean("allowRemoteWake", true),
                                lastSeenAt = o.optLong("lastSeenAt"),
                            ),
                        )
                    }
                }
                AdminDirectory(banned = banned, knownMembers = known)
            }
            is ApiResult.Err -> AdminDirectory(error = adminError(r.error))
        }
    }

    private suspend fun adminCall(action: String, fields: Map<String, Any?>, okText: String): String {
        val c = current ?: return "ยังไม่ได้เชื่อมต่อ"
        return when (val r = api().admin(action, c.token, fields)) {
            is ApiResult.Ok -> okText
            is ApiResult.Err -> adminError(r.error)
        }
    }

    private fun adminError(error: String): String = when (error) {
        "unauthorized" -> "ไม่มีสิทธิ์ผู้ดูแล"
        "not_in_room" -> "ไม่พบชื่อนี้ในช่อง"
        "invalid_callsign" -> "ชื่อเรียกไม่ถูกต้อง"
        "ban_list_full" -> "รายชื่อที่ถูกแบนเต็มแล้ว"
        "invalid_request" -> "เซิร์ฟเวอร์ยังไม่รองรับคำสั่งนี้"
        else -> "ทำรายการไม่สำเร็จ ($error)"
    }

    // ---------------------------------------------------------------- settings

    // ---------------------------------------------------------------- VOX ("เปิดพูดอัตโนมัติ")

    /** One VOX level for every mic path: the idle monitor, the backup capture and the WebRTC sink. */
    private val voxMeter = th.takbairescue.radio.core.VoxLevel()
    private val voxMonitor = VoxMonitor(voxMeter)
    private val voxTap: (ShortArray, Int, Int) -> Unit = { samples, n, rate -> if (voxHolding) voxMeter.push(samples, n, rate) }
    private var voxJob: Job? = null
    private var voxMoment = th.takbairescue.radio.core.Vox.Moment()
    @Volatile private var voxHolding = false
    private var voxRetryAt = 0L
    private var voxPressedAt = 0L
    private var voxMeterAt = 0L

    /** Live mic level for the VOX settings meter (display scale 0..1, same as the PTT meter). */
    data class VoxMeterUi(val active: Boolean = false, val level: Double = 0.0, val gate: Double = 0.0, val open: Boolean = false)
    private val _voxMeterUi = MutableStateFlow(VoxMeterUi())
    val voxMeterUi: StateFlow<VoxMeterUi> = _voxMeterUi

    fun setVox(on: Boolean) {
        prefs.vox = on
        voxRetryAt = 0L
        _ui.update { it.copy(vox = on, statusMessage = null) }
        syncVox()
    }

    fun setVoxSensitivity(level: String) {
        prefs.voxSensitivity = level
    }

    /**
     * VOX runs while the app is on screen, the radio is on and the link that PTT would use is up.
     * 1.0.16 and older also required a LiveKit room (engine.isConnected) and a non-backup channel,
     * so on the Render WebSocket backup (e.g. while the LiveKit minutes quota is used up) VOX
     * never even opened the mic.
     */
    private fun voxWanted(): Boolean {
        val st = _ui.value
        return st.vox && uiVisible && st.wantOn && !st.remoteOff && st.linkUp && micGranted()
    }

    private fun syncVox() {
        if (!::prefs.isInitialized) return
        if (!prefs.vox) { stopVox(); return }
        if (voxJob?.isActive == true) return
        voxJob = scope.launch {
            while (isActive) {
                delay(50)
                runCatching { voxTick() }.onFailure { Log.w("RadioController", "vox", it) }
            }
        }
    }

    private fun stopVox() {
        voxJob?.cancel(); voxJob = null
        voxMonitor.stop()
        voxMoment = th.takbairescue.radio.core.Vox.Moment()
        voxMeter.reset()
        voxMeter.adaptNoise = true
        if (voxHolding) { voxHolding = false; pttUp("vox") }
        _voxMeterUi.value = VoxMeterUi()
    }

    private fun voxIdle(meterActive: Boolean = false) {
        voxMoment = th.takbairescue.radio.core.Vox.Moment()
        voxMeter.adaptNoise = true
        if (!meterActive) _voxMeterUi.value = VoxMeterUi()
    }

    private fun voxTick() {
        val st = _ui.value
        val now = System.currentTimeMillis()
        if (!voxWanted()) {
            voxMonitor.stop()
            if (voxHolding) { voxHolding = false; pttUp("vox") }
            voxIdle()
            return
        }
        // Denied / timed out / released elsewhere: start over (and back off if it was refused at once).
        if (voxHolding && !ptt.held) {
            voxHolding = false
            if (now - voxPressedAt < 1500) voxRetryAt = now + 2500
            voxIdle()
        }
        // Someone pressed a real PTT: VOX stays out of the way.
        if (!voxHolding && ptt.held) { voxMonitor.stop(); voxIdle(); return }
        if (!voxHolding) {
            if (!voxMonitor.isRunning) {
                if (now < voxRetryAt) return
                if (!voxMonitor.start()) {
                    voxRetryAt = now + 3000
                    _ui.update { it.copy(statusMessage = "เปิดไมโครโฟนสำหรับพูดอัตโนมัติไม่ได้") }
                    return
                }
            } else if (!voxMonitor.nonZeroSeen && now - voxMonitor.startedAt > 4000) {
                // The mic gives only zeros (another app or call holds it): reopen it.
                voxMonitor.stop()
                voxRetryAt = now + 1000
                _ui.update { it.copy(statusMessage = "ไมโครโฟนไม่ส่งเสียงให้พูดอัตโนมัติ (แอปอื่นอาจใช้ไมค์อยู่)") }
                return
            }
        }
        val fresh = now - voxMeter.lastFrameAt < 300
        val gate = th.takbairescue.radio.core.Vox.effectiveThreshold(prefs.voxSensitivity, voxMeter.noiseFloor)
        if (voxHolding && !fresh) {
            // The transmit path is still opening the mic (backup waits for the server's grant,
            // LiveKit publishes the track): keep sending for a moment instead of counting silence.
            if (now - voxPressedAt < 3000) { publishVoxMeter(now, 0.0, gate, true); return }
        }
        var level = if (fresh) voxMeter.level else 0.0
        if (!voxHolding && st.busyMessage != null) level = 0.0
        val next = th.takbairescue.radio.core.Vox.step(
            voxMoment, now, level, gate,
            canTransmit = voxHolding || st.pttEnabled,
        )
        voxMoment = next
        if (next.transmitting && !voxHolding) {
            voxMonitor.stop() // hand the mic to the transmit path (WebRTC or backup capture)
            voxHolding = true
            voxMeter.adaptNoise = false
            voxPressedAt = now
            pttDown("vox")
        } else if (!next.transmitting && voxHolding) {
            voxHolding = false
            voxMeter.adaptNoise = true
            pttUp("vox")
        }
        publishVoxMeter(now, level, gate, voxHolding)
    }

    private fun publishVoxMeter(now: Long, level: Double, gate: Double, open: Boolean) {
        if (now - voxMeterAt < 100) return
        voxMeterAt = now
        _voxMeterUi.value = VoxMeterUi(true, th.takbairescue.radio.core.LevelMeter.rmsToDisplay(level), th.takbairescue.radio.core.LevelMeter.rmsToDisplay(gate), open)
    }

    fun setNoiseSuppression(on: Boolean) { prefs.noiseSuppression = on; engine.noiseSuppression = on }
    fun setVolume(v: Int) { prefs.volume = v; engine.setVolume(v) }
    fun setMaxTalk(seconds: Int) { prefs.maxTalkSeconds = seconds; ptt.maxTalkMs = prefs.maxTalkSeconds * 1000L }
    fun clearNotice() = _ui.update { it.copy(notice = null, loginError = null) }

    fun micGranted(): Boolean =
        ContextCompat.checkSelfPermission(app, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun beep(tone: Int) {
        runCatching {
            val t = tones ?: ToneGenerator(AudioManager.STREAM_MUSIC, 60).also { tones = it }
            t.startTone(tone, 120)
        }
    }

    /** Seconds until a LiveKit JWT expires (0 if unreadable). */
    fun jwtSecondsLeft(jwt: String): Long = try {
        val part = jwt.split('.')[1]
        val payload = JSONObject(String(Base64.decode(part, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)))
        payload.optLong("exp") - System.currentTimeMillis() / 1000
    } catch (e: Exception) { Log.w(TAG, "jwt", e); 0 }

    fun openIntentForService(): Intent = Intent(app, th.takbairescue.radio.MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    val isAndroid14: Boolean get() = Build.VERSION.SDK_INT >= 34
}
