package sensate

import androidx.compose.runtime.*

/** Shared form behavior. Hosts supply Material, SwiftUI or semantic HTML controls. */
interface Controls {
    @Composable fun Group(title: String, content: @Composable () -> Unit)

    @Composable fun Note(text: String)

    @Composable fun Action(label: String, enabled: Boolean = true, click: () -> Unit)

    @Composable fun LinkTo(label: String, url: String)

    @Composable fun Field(label: String, value: String, change: (String) -> Unit)

    @Composable fun Choice(label: String, items: List<String>, index: Int, change: (Int) -> Unit)

    @Composable fun Switch(label: String, value: Boolean, change: (Boolean) -> Unit)

    @Composable fun Range(label: String, value: Int, bounds: IntRange, change: (Int) -> Unit)

    @Composable fun Preview(result: Vibration)

    fun save(name: String, midi: ByteArray)

    fun pick(kind: Import, track: String? = null)
}

@Composable
fun Controls.Create(studio: Studio, state: Session) {
    Group("Soundscape") {
        Note("Make a vibration track from a recording. The audio stays on this device.")
        Action(if (studio.analyzing) "Analyzing…" else "Choose audio", !studio.analyzing) {
            pick(Import.Audio)
        }
    }
    val result = studio.analysis
    if (result != null) {
        Group("Vibration") {
            val root = result.root?.let { pitches[it] } ?: "No clear key"
            Note("${clock((result.duration * 1000).toLong())} · $root")
            Field("Track name", studio.name) { studio.name = it }
            val settings = studio.settings
            Choice("Texture", Texture.entries.map { it.name }, settings.texture.ordinal) {
                studio.settings = settings.copy(texture = Texture.entries[it])
            }
            Choice("Pitch", listOf("Automatic") + pitches, (settings.pitch ?: -1) + 1) {
                studio.settings = settings.copy(pitch = if (it == 0) null else it - 1)
            }
            if (settings.pitch == null && result.root != null) {
                Switch("Follow harmony", settings.followHarmony) {
                    studio.settings = settings.copy(followHarmony = it)
                }
            }
            Switch("Gentle swells", settings.swells) {
                studio.settings = settings.copy(swells = it)
            }
            val clean = trackName(studio.name)
            if (clean != studio.name) Note("Saved as $clean")
        }
        val vibration = remember(result, studio.settings) { result.generate(studio.settings) }
        Group("Preview") {
            val count = vibration.notes.size
            val description = if (count == 1) "1 note" else "$count notes"
            Note("$description · ${vibration.voices.keys.joinToString()}")
            Preview(vibration)
            val enabled = state.ready && !studio.analyzing && studio.name.isNotBlank()
            Action("Add and play", enabled) { studio.upload(vibration, true) }
            Action("Add to Sensate", enabled) { studio.upload(vibration, false) }
            Action("Save MIDI", !studio.analyzing) {
                save(trackName(studio.name) + ".mid", vibration.midi)
            }
        }
    }
    Group("Already have a vibration track?") {
        Note("Import a Sensate format 1 MIDI file.")
        Action("Choose MIDI", state.ready) { pick(Import.Midi) }
    }
}

@Composable
fun Controls.Tones(player: Sensate, state: Session) {
    var tone by remember { mutableStateOf(Tone.Sine) }
    var frequency by remember { mutableStateOf(40) }
    var step by remember { mutableStateOf(4) }
    Group("Built-in tones") {
        Choice("Tone", Tone.entries.map { it.label }, tone.ordinal) { tone = Tone.entries[it] }
        when (tone) {
            Tone.Sine -> Range("Frequency (Hz)", frequency, 10..250) { frequency = it }
            Tone.Ramp -> Range("Ramp speed", step, 1..20) { step = it }
            else -> Unit
        }
        Action("Play tone", state.ready) {
            player.play(tone.track(if (tone == Tone.Sine) frequency else step))
        }
    }
}

@Composable
fun Controls.Device(player: Sensate, state: Session) {
    val device = state.device
    if (device != null) {
        Group("About") {
            Note("Hardware ${device.hardware} · Firmware ${device.firmware}")
            state.battery?.let {
                Note(
                    "${it.percent}% · ${it.millivolts} mV · " +
                        if (it.usb) "USB connected" else "Battery"
                )
            }
            Note("Serial ${device.serial}")
            Action("Refresh tracks", state.ready, player::refresh)
        }
        Group("Indicator light") {
            val light = state.light
            Choice("Mode", listOf("Off", "Solid", "Blink"), light.mode) {
                player.setLight(light.copy(mode = it))
            }
            if (light.mode != 0) {
                Range("Red", light.red, 0..255) { player.setLight(light.copy(red = it)) }
                Range("Green", light.green, 0..255) { player.setLight(light.copy(green = it)) }
                Range("Blue", light.blue, 0..255) { player.setLight(light.copy(blue = it)) }
            }
            Action("Restore cyan", state.ready) { player.setLight(Light()) }
        }
    }
    Group("Firmware") {
        player.catalog.firmware.forEach { release ->
            val label =
                when {
                    release.version == device?.firmware -> " · installed"
                    release.isCurrent -> " · latest"
                    else -> ""
                }
            release.downloadUrl?.let { LinkTo("Download ${release.version}$label", it) }
        }
        Note("Choose a downloaded V2.9 image to inspect it before installing.")
        Action("Choose firmware", state.ready) { pick(Import.Firmware) }
    }
    Group("Bluetooth log") {
        var expanded by remember { mutableStateOf(false) }
        Action(if (expanded) "Hide messages" else "Show messages") { expanded = !expanded }
        if (expanded) {
            val log by player.log.collectAsState()
            Action("Clear", log.isNotEmpty(), player::clearLog)
            Note(log.asReversed().joinToString("\n").ifEmpty { "No messages yet." })
        }
    }
}

@Composable
fun Controls.TrackOptions(player: Sensate, state: Session, track: Track) {
    val name = track.trackName
    track.audioUrl?.let { LinkTo("Open soundscape", it) }
    if (name in state.tracks) {
        Action("Pair audio", state.ready) { pick(Import.Pair, name) }
        Action("Unpair audio", state.ready) { player.pair(name, null) }
        Action("Remove from Sensate", state.ready) { player.remove(name) }
    } else {
        track.midiUrl?.let { LinkTo("Download vibration track", it) }
        Note("Choose the downloaded MIDI file to add this session.")
        Action("Choose MIDI", state.ready) { pick(Import.Midi, name) }
    }
}
