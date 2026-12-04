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
    private val pikafishAssets = "dkt-pikafish"
    private val pikafishWeights = "pikafish.nnue"

    private fun installedProgram(filename: String): File {
        val program = File(context.applicationInfo.nativeLibraryDir, filename)
        check(program.isFile && program.canExecute()) { "Android engine executable is missing: $filename" }
        return program
    }

    // These official releases contain 4 KiB PT_LOAD segments.
    private fun requireNativeArm64(engine: String) {
        check(Build.SUPPORTED_ABIS.firstOrNull() == "arm64-v8a") {
            "This packaged $engine build requires arm64-v8a as the device's primary ABI"
        }
        check(Os.sysconf(OsConstants._SC_PAGESIZE) == 4096L) {
            "This packaged $engine build requires 4 KiB memory pages"
        }
    }

    @Command
    fun stockfishProgram(invoke: Invoke) {
        try {
            requireNativeArm64("Stockfish")
            val program = installedProgram("libdkt_stockfish.so")
            invoke.resolve(JSObject().apply { put("program", program.absolutePath) })
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Android Stockfish lookup failed")
        }
    }

    private fun pikafishProgram(): File {
        requireNativeArm64("Pikafish")
        return installedProgram("libdkt_pikafish.so")
    }

    @Command
    fun pikafishInstalled(invoke: Invoke) {
        try {
            pikafishProgram()
            context.assets.open("$pikafishAssets/weights.txt").close()
            context.assets.open("$pikafishAssets/$pikafishWeights").close()
            invoke.resolve(JSObject())
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Android Pikafish lookup failed")
        }
    }

    @Command
    fun preparePikafish(invoke: Invoke) {
        Thread({
            try {
                val program = pikafishProgram()
                val directory = synchronized(weightLock) { prepareWeights(pikafishAssets, pikafishWeights) }
                invoke.resolve(JSObject().apply {
                    put("program", program.absolutePath)
                    put("network", File(directory, pikafishWeights).absolutePath)
                })
            } catch (error: Exception) {
                invoke.reject(error.message ?: "Android Pikafish preparation failed")
            }
        }, "dkt-android-pikafish").start()
    }

    @Command
    fun prepare(invoke: Invoke) {
        Thread({
            try {
                val program = installedProgram("libdkt_yaneuraou.so")
                val directory = synchronized(weightLock) { prepareWeights("dkt-cpu", "nn.bin") }
                invoke.resolve(JSObject().apply {
                    put("program", program.absolutePath)
                    put("evalDirectory", directory.absolutePath)
                })
            } catch (error: Exception) {
                invoke.reject(error.message ?: "Android engine preparation failed")
            }
        }, "dkt-android-engine").start()
    }

    private fun prepareWeights(assetDirectory: String, filename: String): File {
        val metadata = context.assets.open("$assetDirectory/weights.txt").bufferedReader().use { it.readText().trim() }
        val fields = metadata.split(' ')
        check(fields.size == 2 && fields[0].matches(Regex("[a-f0-9]{64}"))) { "Invalid weights metadata" }
        val expectedBytes = fields[1].toLong()
        check(expectedBytes > 0) { "Invalid weights size" }
        val directory = File(context.cacheDir, assetDirectory)
        check(directory.isDirectory || directory.mkdirs()) { "Cannot create the weights cache" }
        val weights = File(directory, filename)
        val stamp = File(directory, "weights.txt")
        if (weights.length() == expectedBytes && stamp.isFile && stamp.readText() == metadata) return directory

        val partial = File(directory, "$filename.partial")
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            val size = context.assets.open("$assetDirectory/$filename").use { asset ->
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
