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
    private val pikafish = WeightedEngine("Pikafish", "libdkt_pikafish.so", "dkt-pikafish", "pikafish.nnue")
    // Gradle expands .gz assets. Keep the gzip bytes under an alias for KataGo's cache.
    private val katago = WeightedEngine(
        "KataGo", "libdkt_katago.so", "dkt-katago", "model.txt.gz",
        assetWeights = "model.gz.bin", supports16KiB = true
    )

    private data class WeightedEngine(
        val name: String,
        val program: String,
        val assets: String,
        val weights: String,
        val assetWeights: String = weights,
        val supports16KiB: Boolean = false
    )

    private fun installedProgram(filename: String): File {
        val program = File(context.applicationInfo.nativeLibraryDir, filename)
        check(program.isFile && program.canExecute()) { "Android engine executable is missing: $filename" }
        return program
    }

    private fun requireNativeArm64(engine: String, supports16KiB: Boolean = false) {
        check(Build.SUPPORTED_ABIS.firstOrNull() == "arm64-v8a") {
            "This packaged $engine build requires arm64-v8a as the device's primary ABI"
        }
        val pageSize = Os.sysconf(OsConstants._SC_PAGESIZE)
        check(pageSize == 4096L || (supports16KiB && pageSize == 16384L)) {
            "This packaged $engine build does not support ${pageSize / 1024} KiB memory pages"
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

    private fun weightedProgram(engine: WeightedEngine): File {
        requireNativeArm64(engine.name, engine.supports16KiB)
        return installedProgram(engine.program)
    }

    @Command
    fun pikafishInstalled(invoke: Invoke) = weightedEngineInstalled(pikafish, invoke)

    @Command
    fun katagoInstalled(invoke: Invoke) = weightedEngineInstalled(katago, invoke)

    private fun weightedEngineInstalled(engine: WeightedEngine, invoke: Invoke) {
        try {
            weightedProgram(engine)
            context.assets.open("${engine.assets}/weights.txt").close()
            context.assets.open("${engine.assets}/${engine.assetWeights}").close()
            invoke.resolve(JSObject())
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Android ${engine.name} lookup failed")
        }
    }

    @Command
    fun preparePikafish(invoke: Invoke) = prepareWeightedEngine(pikafish, invoke)

    @Command
    fun prepareKataGo(invoke: Invoke) = prepareWeightedEngine(katago, invoke)

    private fun prepareWeightedEngine(engine: WeightedEngine, invoke: Invoke) {
        Thread({
            try {
                val program = weightedProgram(engine)
                val directory = synchronized(weightLock) {
                    prepareWeights(engine.assets, engine.weights, engine.assetWeights)
                }
                invoke.resolve(JSObject().apply {
                    put("program", program.absolutePath)
                    put("network", File(directory, engine.weights).absolutePath)
                })
            } catch (error: Exception) {
                invoke.reject(error.message ?: "Android ${engine.name} preparation failed")
            }
        }, engine.assets).start()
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

    private fun prepareWeights(assetDirectory: String, filename: String, assetFilename: String = filename): File {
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
            val size = context.assets.open("$assetDirectory/$assetFilename").use { asset ->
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
