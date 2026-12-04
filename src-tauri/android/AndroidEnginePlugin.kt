package com.ray011116.dragon_kings_table

import android.app.Activity
import android.os.Build
import android.system.Os
import android.system.OsConstants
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

    private fun installedProgram(filename: String): File {
        val program = File(context.applicationInfo.nativeLibraryDir, filename)
        check(program.isFile && program.canExecute()) { "Android engine executable is missing: $filename" }
        return program
    }

    @Command
    fun stockfishProgram(invoke: Invoke) {
        try {
            check(Build.SUPPORTED_ABIS.firstOrNull() == "arm64-v8a") {
                "This packaged Stockfish build requires arm64-v8a as the device's primary ABI"
            }
            // The official Stockfish 19 executable has 4 KiB PT_LOAD segments.
            check(Os.sysconf(OsConstants._SC_PAGESIZE) == 4096L) {
                "This packaged Stockfish build requires 4 KiB memory pages"
            }
            val program = installedProgram("libdkt_stockfish.so")
            invoke.resolve(JSObject().apply { put("program", program.absolutePath) })
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Android Stockfish lookup failed")
        }
    }

    @Command
    fun prepare(invoke: Invoke) {
        Thread({
            try {
                val program = installedProgram("libdkt_yaneuraou.so")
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
