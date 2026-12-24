package th.takbairescue.radio.radio

import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.launch
import th.takbairescue.radio.core.ChatFcm
import th.takbairescue.radio.core.RemoteWake
import th.takbairescue.radio.radio.ChatStore

class RadioFirebaseMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        RadioController.init(this)
        RadioController.onNewFcmToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        RadioController.init(this)
        val chat = ChatFcm.parse(message.data)
        if (chat != null) {
            val prefs = RadioController.prefs
            if (ChatFcm.shouldNotify(prefs.allowRemoteWake, prefs.chatMuted, prefs.session)) {
                RadioService.notifyChat(this, chat)
                RadioController.scope.launch { ChatStore.refresh() }
            }
            return
        }
        val command = RemoteWake.parseFcm(message.data) ?: return
        val prefs = RadioController.prefs
        if (!prefs.allowRemoteWake || prefs.session.isEmpty()) return
        try {
            RadioService.startBackground(this)
            RadioController.applyRemotePower(command)
        } catch (e: Exception) {
            Log.w(TAG, "background radio wake refused", e)
            RadioService.notifyRemoteWake(this, command.id)
        }
    }

    companion object {
        private const val TAG = "RadioFcm"

        fun refreshToken(context: android.content.Context) {
            val ready = runCatching { FirebaseApp.getApps(context).isNotEmpty() || FirebaseApp.initializeApp(context) != null }
                .getOrDefault(false)
            if (!ready) return
            runCatching {
                FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                    if (!token.isNullOrBlank()) {
                        RadioController.init(context)
                        RadioController.onNewFcmToken(token)
                    }
                }
            }
        }
    }
}
