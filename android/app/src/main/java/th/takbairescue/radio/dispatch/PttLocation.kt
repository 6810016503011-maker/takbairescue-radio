package th.takbairescue.radio.dispatch

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat

/** Foreground / while-in-use only. Never blocks PTT: last-known first, then a short async fix. */
class PttLocation(private val context: Context) {
    data class Fix(val lat: Double, val lng: Double, val at: Long = System.currentTimeMillis())

    @Volatile var last: Fix? = null
        private set

    private val main = Handler(Looper.getMainLooper())
    private var watch: LocationListener? = null
    private var held = false

    fun permitted(): Boolean {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @SuppressLint("MissingPermission")
    fun peek(): Fix? {
        if (!permitted()) return last
        last?.let { return it }
        val lm = manager() ?: return last
        val candidates = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)
        var best: Location? = null
        for (provider in candidates) {
            if (!lm.isProviderEnabled(provider)) continue
            val loc = runCatching { lm.getLastKnownLocation(provider) }.getOrNull() ?: continue
            if (best == null || loc.time > best!!.time) best = loc
        }
        return best?.let { remember(it) } ?: last
    }

    fun onHeld(held: Boolean, send: (Fix) -> Unit) {
        this.held = held
        if (!held) {
            stopWatch()
            return
        }
        peek()?.let(send)
        requestFresh(2_000L) { fix ->
            if (this.held && fix != null) send(fix)
            if (this.held) startWatch(send)
        }
    }

    @SuppressLint("MissingPermission")
    private fun requestFresh(timeoutMs: Long, done: (Fix?) -> Unit) {
        if (!permitted()) { done(last); return }
        val lm = manager() ?: run { done(last); return }
        var finished = false
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (finished) return
                finished = true
                main.removeCallbacksAndMessages(this)
                runCatching { lm.removeUpdates(this) }
                done(remember(location))
            }
            @Deprecated("deprecated") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        val provider = when {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> null
        }
        if (provider == null) { done(last); return }
        runCatching { lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper()) }
            .onFailure { done(last); return }
        main.postDelayed({
            if (finished) return@postDelayed
            finished = true
            runCatching { lm.removeUpdates(listener) }
            done(last)
        }, timeoutMs)
    }

    @SuppressLint("MissingPermission")
    private fun startWatch(send: (Fix) -> Unit) {
        stopWatch()
        if (!permitted() || !held) return
        val lm = manager() ?: return
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (!held) { stopWatch(); return }
                send(remember(location))
            }
            @Deprecated("deprecated") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        watch = listener
        val provider = if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) LocationManager.GPS_PROVIDER else LocationManager.NETWORK_PROVIDER
        runCatching { lm.requestLocationUpdates(provider, 3_000L, 5f, listener, Looper.getMainLooper()) }
    }

    private fun stopWatch() {
        val listener = watch ?: return
        watch = null
        manager()?.let { runCatching { it.removeUpdates(listener) } }
    }

    private fun remember(location: Location): Fix {
        val fix = Fix(location.latitude, location.longitude)
        last = fix
        return fix
    }

    private fun manager(): LocationManager? =
        context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
}
