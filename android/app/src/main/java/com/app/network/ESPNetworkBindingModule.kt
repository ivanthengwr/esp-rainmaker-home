/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

package com.app.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Binds the app process to the Wi-Fi [Network] so WebRTC/UDP sockets use the
 * Wi-Fi interface even when Android keeps the default route on cellular
 * (Wi-Fi without validated internet, IoT VLANs). Used by the camera local
 * streaming path; released via [unbind] when streaming stops or falls back to
 * the cloud path.
 */
class ESPNetworkBindingModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun getName(): String = "ESPNetworkBindingModule"

    /**
     * Requests a Wi-Fi network (NOT requiring validated internet — local-only
     * Wi-Fi is exactly the case that matters) and binds the process to it.
     * Resolves true when bound, false when no Wi-Fi network appears within
     * [timeoutMs] (e.g. Wi-Fi off, or the phone itself is the hotspot).
     */
    @ReactMethod
    fun bindToWifi(timeoutMs: Double, promise: Promise) {
        val cm = reactContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        if (cm == null) {
            promise.resolve(false)
            return
        }
        // Release any previous request before taking a new one.
        releaseCallback(cm)

        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .build()
        val settled = AtomicBoolean(false)
        val handler = Handler(Looper.getMainLooper())

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (settled.compareAndSet(false, true)) {
                    val ok = try {
                        cm.bindProcessToNetwork(network)
                    } catch (_: Exception) {
                        false
                    }
                    promise.resolve(ok)
                }
                // Keep the callback registered so the request pins the network
                // alive for the duration of the stream; released in unbind().
            }
        }
        networkCallback = callback

        try {
            cm.requestNetwork(request, callback)
        } catch (_: Exception) {
            networkCallback = null
            if (settled.compareAndSet(false, true)) promise.resolve(false)
            return
        }

        handler.postDelayed({
            if (settled.compareAndSet(false, true)) {
                // No Wi-Fi network appeared — clean up and report unbound.
                releaseCallback(cm)
                promise.resolve(false)
            }
        }, timeoutMs.toLong())
    }

    /** Clears the process network binding and releases the network request. */
    @ReactMethod
    fun unbind(promise: Promise) {
        val cm = reactContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        if (cm == null) {
            promise.resolve(false)
            return
        }
        try {
            cm.bindProcessToNetwork(null)
        } catch (_: Exception) {
            // Nothing bound — fine.
        }
        releaseCallback(cm)
        promise.resolve(true)
    }

    private fun releaseCallback(cm: ConnectivityManager) {
        networkCallback?.let {
            try {
                cm.unregisterNetworkCallback(it)
            } catch (_: Exception) {
                // Already unregistered.
            }
        }
        networkCallback = null
    }
}
