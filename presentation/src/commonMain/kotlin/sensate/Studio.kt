package sensate

import androidx.compose.runtime.*
import kotlinx.coroutines.*

enum class Page {
    Listen,
    Create,
    Device,
}

enum class Import {
    Audio,
    Midi,
    Firmware,
    Pair,
}

/** Holds the analysis across tab changes, so settings never require a second decode. */
class Studio(val player: Sensate, private val scope: CoroutineScope) {
    var analyzing by mutableStateOf(false)
        private set

    var analysis by mutableStateOf<Analysis?>(null)
        private set

    var name by mutableStateOf("")
    var settings by mutableStateOf(Settings())
    private var source = ""

    fun load(filename: String, handle: String, decode: suspend () -> Analysis) {
        if (analyzing) return
        analyzing = true
        scope.launch {
            try {
                analysis = decode()
                source = handle
                name = trackName(filename.substringBeforeLast('.'))
                settings = Settings()
            } catch (e: Exception) {
                currentCoroutineContext().ensureActive()
                player.notify(e.message ?: "Unable to analyze this audio.")
            } finally {
                analyzing = false
            }
        }
    }

    fun upload(result: Vibration, playAfter: Boolean) {
        player.install(trackName(name), result.midi, source, playAfter)
    }
}

val Session.connectionLabel: String
    get() =
        when {
            connecting -> "Cancel"
            device != null -> "Disconnect"
            else -> "Connect"
        }

val Session.summary: String
    get() =
        when {
            connecting -> "Looking for Sensate…"
            device != null ->
                listOfNotNull(device?.name, battery?.let { "${it.percent}%" }).joinToString(" · ")
            else -> "Press the button on your Sensate to wake it."
        }

val Session.activity: String?
    get() = transfer?.let { "${it.stage} · ${(it.fraction * 100).toInt()}%" } ?: busy

val Session.playLabel: String
    get() = if (phase == Phase.Playing) "Pause" else "Resume"

fun Sensate.importFile(firmware: Boolean, name: String, data: ByteArray, expected: String?) {
    when {
        firmware -> firmware(name, data)
        expected != null && catalog.match(name, data.size)?.trackName != expected ->
            notify("Choose the vibration file downloaded for $expected.")
        else -> install(name, data)
    }
}
