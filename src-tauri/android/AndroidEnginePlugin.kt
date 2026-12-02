package com.ray011116.dragon_kings_table

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.DigestInputStream
import java.security.MessageDigest

@TauriPlugin
class AndroidEnginePlugin(activity: Activity) : Plugin(activity) {
    private val context = activity.applicationContext
    private val weightLock = Any()

    @Command
    fun prepare(invoke: Invoke) {
        Thread({
            try {
                val program = File(context.applicationInfo.nativeLibraryDir, "libdkt_yaneuraou.so")
                check(program.canExecute()) { "Android USI executable is missing or not executable" }
                val directory = synchronized(weightLock) { prepareWeights() }
                invoke.resolve(JSObject().apply {
                    put("program", program.absolutePath)
                    put("evalDirectory", directory.absolutePath)
                })
            } catch (error: Exception) {
                invoke.reject(error.message ?: "Android engine preparation failed")
            }
        }, "dkt-android-engine").start()
    }

    private fun prepareWeights(): File {
        val metadata = context.assets.open("dkt-cpu/weights.txt").bufferedReader().use { it.readText().trim() }
        val fields = metadata.split(' ')
        check(fields.size == 2 && fields[0].matches(Regex("[a-f0-9]{64}"))) { "Invalid weights metadata" }
        val expectedBytes = fields[1].toLong()
        check(expectedBytes > 0) { "Invalid weights size" }
        val directory = File(context.cacheDir, "dkt-cpu")
        check(directory.isDirectory || directory.mkdirs()) { "Cannot create the weights cache" }
        val weights = File(directory, "nn.bin")
        val stamp = File(directory, "weights.txt")
        if (weights.length() == expectedBytes && stamp.isFile && stamp.readText() == metadata) return directory

        val partial = File(directory, "nn.bin.partial")
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            val size = context.assets.open("dkt-cpu/nn.bin").use { asset ->
                DigestInputStream(asset, digest).use { input ->
                    partial.outputStream().use { output -> input.copyTo(output, 64 * 1024) }
                }
            }
            val hash = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
            check(size == expectedBytes && hash == fields[0]) { "Invalid packaged weights" }
            check(partial.renameTo(weights)) { "Cannot install the engine weights" }
            stamp.writeText(metadata)
        } finally {
            partial.delete()
        }
        return directory
    }
}
