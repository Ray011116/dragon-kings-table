package com.ray011116.dragon_kings_table

import android.app.Activity
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

private const val localNetwork = "localNetwork"

@TauriPlugin(permissions = [
    Permission(strings = ["android.permission.ACCESS_LOCAL_NETWORK"], alias = localNetwork)
])
class LanAccessPlugin(private val activity: Activity) : Plugin(activity) {
    private var multicast: WifiManager.MulticastLock? = null

    @Command
    fun prepare(invoke: Invoke) {
        val needsPermission = Build.VERSION.SDK_INT >= 37 && activity.applicationInfo.targetSdkVersion >= 37
        if (needsPermission && getPermissionState(localNetwork) != PermissionState.GRANTED) {
            requestPermissionForAlias(localNetwork, invoke, "afterPermission")
        } else {
            startDiscovery(invoke)
        }
    }

    @PermissionCallback
    fun afterPermission(invoke: Invoke) {
        if (getPermissionState(localNetwork) == PermissionState.GRANTED) {
            startDiscovery(invoke)
        } else {
            invoke.reject("请在 Android 设置中允许局域网访问，再重试好友联机。")
        }
    }

    @Synchronized
    private fun startDiscovery(invoke: Invoke) {
        if (multicast == null) {
            val wifi = activity.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            try {
                multicast = wifi?.createMulticastLock("dragon-kings-table.lan")?.apply {
                    setReferenceCounted(false)
                    acquire()
                }
            } catch (_: SecurityException) {
                // Direct-address connections still work without multicast reception.
            }
        }
        invoke.resolve()
    }

    @Command
    @Synchronized
    fun release(invoke: Invoke) {
        multicast?.let { if (it.isHeld) it.release() }
        multicast = null
        invoke.resolve()
    }
}
