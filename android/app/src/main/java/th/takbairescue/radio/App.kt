package th.takbairescue.radio

import android.app.Application
import th.takbairescue.radio.radio.RadioController
import th.takbairescue.radio.radio.RadioService

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        RadioController.init(this)
        RadioService.createChannels(this)
    }
}
