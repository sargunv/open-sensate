package sensate

import com.juul.kable.PeripheralBuilder
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** File handles stay on their originating platform (a content URI, local path or browser File). */
interface Audio {
    suspend fun prepare(track: Track, loop: Boolean)

    fun play()

    fun pause()

    fun clear()

    fun volume(percent: Int)

    suspend fun pair(name: String, source: String?)
}

data class Session(
    val device: Device? = null,
    val connecting: Boolean = false,
    val choices: List<Nearby> = emptyList(),
    val tracks: List<String> = emptyList(),
    val battery: Battery? = null,
    val intensity: Int = 30,
    val light: Light = Light(),
    val playing: Track? = null,
    val starting: Track? = null,
    val phase: Phase = Phase.Stopped,
    val position: Long = 0,
    val loop: Boolean = false,
    val volume: Int = 80,
    val busy: String? = null,
    val transfer: Progress? = null,
    val notice: String? = null,
    val confirmation: Confirmation? = null,
) {
    val ready
        get() = device != null && busy == null
}

class Confirmation(
    val title: String,
    val detail: String,
    val action: String,
    val accept: () -> Unit,
)

/** Main-thread owner of a single physical connection, independent of the visible tab. */
class Sensate(private val scope: CoroutineScope, val catalog: Catalog, private val audio: Audio) {
    private val mutable = MutableStateFlow(Session())
    val state = mutable.asStateFlow()
    private var current: Session
        get() = mutable.value
        set(value) {
            mutable.value = value
        }

    private val history = MutableStateFlow<List<String>>(emptyList())
    val log = history.asStateFlow()

    fun clearLog() {
        history.value = emptyList()
    }

    fun notify(message: String?) {
        current = current.copy(notice = message)
    }

    private var rebootRequested = false
    private var connection: Job? = null
    private var commands: CoroutineScope? = null
    private var protocol: Protocol? = null
    private val mutex = Mutex()
    private val selected = MutableSharedFlow<Nearby>()

    internal fun scan(configure: PeripheralBuilder.() -> Unit) = connect {
        coroutineScope {
            val discovery = launch {
                nearby(configure).collect { device ->
                    if (current.choices.none { it.name == device.name }) {
                        current = current.copy(choices = current.choices + device)
                    }
                }
            }
            val pick = withTimeoutOrNull(30000) { selected.first() }
            discovery.cancelAndJoin()
            (pick ?: error("No device selected. Wake your Sensate and try again.")).open()
        }
    }

    fun select(device: Nearby) {
        scope.launch { selected.emit(device) }
    }

    fun connect(choose: suspend () -> Link?) {
        if (connection?.isActive == true) return
        rebootRequested = false
        current = current.copy(connecting = true, notice = null)
        connection = scope.launch {
            try {
                val link = choose() ?: return@launch
                current = current.copy(choices = emptyList())
                link.useConnection { gatt, name -> runSession(gatt, name) }
            } catch (e: Exception) {
                currentCoroutineContext().ensureActive()
                notify(
                    if (rebootRequested) "Sensate is restarting. Reconnect after it wakes."
                    else e.message ?: "Connection lost."
                )
            } finally {
                audio.clear()
                protocol = null
                commands = null
                current =
                    Session(volume = current.volume, notice = current.notice, loop = current.loop)
            }
        }
    }

    fun disconnect() {
        if (current.transfer == null) connection?.cancel()
    }

    private suspend fun runSession(gatt: Gatt, name: String): Unit = coroutineScope {
        val client = Protocol(gatt) { history.value = (history.value.takeLast(199) + it) }
        val device = client.device(name)
        val battery = client.battery()
        val tracks = client.tracks()
        val intensity = client.intensity()
        val light = client.light()
        val playback = client.status()
        commands = this
        protocol = client
        current =
            current.copy(
                device = device,
                connecting = false,
                battery = battery,
                tracks = tracks,
                light = light,
                intensity = intensity,
                phase = playback.phase,
                position = playback.position,
                playing = if (playback.phase == Phase.Stopped) null else track(playback.track),
            )
        launch {
            state
                .map { it.intensity }
                .distinctUntilChanged()
                .drop(1)
                .conflate()
                .collect { level ->
                    safely { mutex.withLock { client.intensity(level) } }
                }
        }
        launch {
            state
                .map { it.light }
                .distinctUntilChanged()
                .drop(1)
                .conflate()
                .collect { light ->
                    safely { mutex.withLock { client.light(light) } }
                }
        }
        var elapsed = 0
        while (isActive) {
            delay(1000)
            elapsed++
            if (current.busy != null) continue
            safely {
                mutex.withLock {
                    if (current.playing != null) follow(client.status())
                    if (elapsed >= 60) {
                        val reading = client.battery()
                        current = current.copy(battery = reading)
                        elapsed = 0
                    }
                }
            }
        }
    }

    private fun track(name: String) =
        catalog.freeTracks.find { it.trackName == name } ?: Track(name)

    private fun follow(status: Playback) {
        if (status.phase == Phase.Stopped) return ended()
        // Direct waveforms leave the previous MIDI filename in the status register.
        if (current.playing?.direct != true && status.track != current.playing?.trackName) {
            audio.clear()
            current = current.copy(playing = track(status.track))
        }
        if (status.phase != current.phase) {
            if (status.phase == Phase.Paused) audio.pause() else audio.play()
        }
        current = current.copy(phase = status.phase, position = status.position)
    }

    private suspend fun safely(action: suspend () -> Unit) {
        try {
            action()
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            notify(e.message ?: "Couldn't complete the operation.")
        }
    }

    private fun perform(
        label: String,
        starting: Track? = null,
        action: suspend Protocol.() -> Unit,
    ) {
        val client = protocol ?: return notify("Connect your Sensate first.")
        if (current.busy != null) return
        current = current.copy(busy = label, notice = null, starting = starting)
        commands?.launch {
            try {
                safely { mutex.withLock { client.action() } }
            } finally {
                current = current.copy(busy = null, transfer = null, starting = null)
            }
        }
    }

    fun setLoop(loop: Boolean) {
        current = current.copy(loop = loop)
    }

    fun setIntensity(value: Int) {
        current = current.copy(intensity = value.coerceIn(0, 95))
    }

    fun setLight(light: Light) {
        current = current.copy(light = light)
    }

    fun volume(percent: Int) {
        audio.volume(percent)
        current = current.copy(volume = percent)
    }

    private fun ended() {
        audio.clear()
        current = current.copy(playing = null, phase = Phase.Stopped, position = 0)
    }

    private suspend fun Protocol.unload() {
        if (current.playing != null) stop()
        ended()
    }

    fun play(track: Track) =
        perform("Starting", track) {
            unload()
            begin(track)
        }

    private suspend fun Protocol.begin(track: Track) {
        val repeat = current.loop
        try {
            audio.prepare(track, repeat)
            audio.volume(current.volume)
            start(track.trackName, repeat)
        } catch (e: Exception) {
            audio.clear()
            throw e
        }
        current = current.copy(playing = track, phase = Phase.Playing, position = 0)
        audio.play()
    }

    fun toggle() =
        perform("Updating") {
            when (current.phase) {
                Phase.Playing -> {
                    pause()
                    audio.pause()
                    current = current.copy(phase = Phase.Paused)
                }
                Phase.Paused -> {
                    resume()
                    current = current.copy(phase = Phase.Playing)
                    audio.play()
                }
                Phase.Stopped -> Unit
            }
        }

    fun stop() = perform("Stopping") { unload() }

    fun refresh() =
        perform("Refreshing") {
            val names = tracks()
            current = current.copy(tracks = names)
        }

    fun dismiss() {
        current = current.copy(confirmation = null)
    }

    private fun confirm(title: String, detail: String, action: String, accepted: () -> Unit) {
        current =
            current.copy(
                confirmation =
                    Confirmation(title, detail, action) {
                        dismiss()
                        accepted()
                    }
            )
    }

    fun remove(name: String) =
        confirm(
            "Remove $name?",
            "Deletes the vibration track from this Sensate and removes its local audio pairing.",
            "Remove",
        ) {
            perform("Removing") {
                if (name == current.playing?.trackName) unload()
                delete(name, current.device!!.firmware)
                val names = tracks()
                current = current.copy(tracks = names)
                audio.pair(name, null)
            }
        }

    fun pair(name: String, source: String?) {
        scope.launch {
            safely {
                audio.pair(name, source)
                notify(if (source == null) "Audio removed." else "Audio paired with $name.")
            }
        }
    }

    private fun progress(value: Progress) {
        if (value.stage == Stage.Restarting) rebootRequested = true
        current = current.copy(transfer = value)
    }

    fun install(
        filename: String,
        data: ByteArray,
        source: String? = null,
        playAfter: Boolean = false,
    ) {
        val info =
            try {
                inspectMidi(data)
            } catch (e: Exception) {
                return notify(e.message ?: "Invalid MIDI file.")
            }
        val name =
            if (source == null) catalog.match(filename, data.size)?.trackName ?: trackName(filename)
            else trackName(filename)
        val action = if (name in current.tracks) "Replace" else "Add"
        val detail =
            listOf(
                    "${clock((info.duration * 1000).toLong())} · ${info.notes} notes",
                    info.voices.joinToString(),
                    *info.warnings.toTypedArray(),
                )
                .joinToString("\n")
        confirm("$action $name?", detail, action) {
            perform("Uploading") {
                unload()
                upload(name, data, ::progress)
                val names = tracks()
                current = current.copy(tracks = names)
                if (source != null) audio.pair(name, source)
                if (playAfter) {
                    val next = track(name)
                    current = current.copy(transfer = null, starting = next)
                    begin(next)
                } else notify("$name is ready to play.")
            }
        }
    }

    fun firmware(filename: String, data: ByteArray) {
        val version =
            try {
                inspectFirmware(data)
            } catch (e: Exception) {
                return notify(e.message ?: "Invalid firmware.")
            }
        confirm(
            "Install $filename?",
            "$version\nUse only official V2.9 firmware. Keep the app open and Sensate nearby until it restarts.",
            "Install",
        ) {
            perform("Updating firmware") {
                unload()
                flash(data, ::progress)
                notify("Sensate is restarting. Reconnect after it wakes.")
            }
        }
    }
}
