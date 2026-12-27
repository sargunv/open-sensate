@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class, kotlinx.cinterop.BetaInteropApi::class)

package sensate

import androidx.compose.runtime.*
import dev.nucleusframework.composeswiftui.*
import dev.nucleusframework.composeswiftui.Link as SwiftLink
import kotlin.math.roundToInt
import kotlinx.cinterop.*
import kotlinx.coroutines.*
import platform.Foundation.*
import platform.posix.memcpy

interface AppleHost {
    fun exportFile(name: String, data: NSData)

    fun choose(kind: String, track: String?)

    fun prepare(
        name: String,
        title: String,
        url: String?,
        repeating: Boolean,
        ready: (String?) -> Unit,
    )

    fun play()

    fun pause()

    fun clear()

    fun volume(percent: Int)

    fun pair(name: String, source: String?): Boolean
}

private class AppleAudio(val host: AppleHost) : Audio {
    override suspend fun prepare(track: Track, loop: Boolean) {
        val prepared = CompletableDeferred<Unit>()
        host.prepare(track.trackName, track.title, track.audioUrl, loop) { error ->
            if (error == null) prepared.complete(Unit)
            else prepared.completeExceptionally(IllegalStateException(error))
        }
        withTimeoutOrNull(20000) { prepared.await() } ?: error("Timed out loading the soundscape.")
    }

    override fun play() = host.play()

    override fun pause() = host.pause()

    override fun clear() = host.clear()

    override fun volume(percent: Int) = host.volume(percent)

    override suspend fun pair(name: String, source: String?) {
        check(host.pair(name, source)) { "Couldn't save the soundscape." }
    }
}

class AppleApp(private val host: AppleHost, catalog: String?) {
    private val scope = MainScope()
    private val player =
        Sensate(
            scope,
            runCatching { Catalog.parse(catalog) }.getOrDefault(Catalog()),
            AppleAudio(host),
        )
    private val studio = Studio(player, scope)

    fun failure(message: String) = player.notify(message)

    fun audioFile(name: String, path: String, pcm: NSData) {
        studio.load(name, path) {
            withContext(Dispatchers.Default) {
                val samples = FloatArray(pcm.length.toInt() / Float.SIZE_BYTES)
                require(samples.isNotEmpty()) { "Empty recording." }
                samples.usePinned { memcpy(it.addressOf(0), pcm.bytes, pcm.length) }
                analyze(samples)
            }
        }
    }

    fun pairFile(name: String, path: String) = player.pair(name, path)

    fun importFile(name: String, data: NSData, firmware: Boolean, expected: String?) {
        val bytes = ByteArray(data.length.toInt())
        if (bytes.isNotEmpty()) bytes.usePinned { memcpy(it.addressOf(0), data.bytes, data.length) }
        player.importFile(firmware, name, bytes, expected)
    }

    fun remote(command: String) {
        val phase = player.state.value.phase
        when (command) {
            "pause" -> if (phase == Phase.Playing) player.toggle()
            "play" -> if (phase == Phase.Paused) player.toggle()
            "stop" -> player.stop()
        }
    }

    fun screen() = composeSwiftUI {
        val state by player.state.collectAsState()
        val controls = remember { AppleControls(host) }
        var selected by remember { mutableStateOf(Page.Listen.name) }
        val prompt = state.confirmation
        val dialog =
            Modifier.alert(
                title = prompt?.title ?: "Open Sensate",
                isPresented = prompt != null || state.notice != null,
                onIsPresentedChange = {
                    if (!it) {
                        player.dismiss()
                        player.notify(null)
                    }
                },
                actions = {
                    if (prompt != null) {
                        Button("Cancel", role = ButtonRole.cancel, action = player::dismiss)
                        Button(prompt.action, action = prompt.accept)
                    } else Button("OK") { player.notify(null) }
                },
                message = { Text(prompt?.detail ?: state.notice.orEmpty()) },
            )
        TabView(selected, { selected = it }, modifier = dialog) {
            Page.entries.forEach { page ->
                val symbol =
                    when (page) {
                        Page.Listen -> SFSymbol.waveform
                        Page.Create -> SFSymbol.plusCircle
                        Page.Device -> SFSymbol.sliderHorizontal3
                    }
                Tab(page.name, symbol, value = page.name) {
                    NavigationStack {
                        Form(Modifier.navigationTitle(page.name)) {
                            Section {
                                Text(state.summary)
                                Button(
                                    state.connectionLabel,
                                    modifier = Modifier.disabled(state.transfer != null),
                                ) {
                                    if (state.device != null || state.connecting)
                                        player.disconnect()
                                    else player.scan()
                                }
                                for (device in state.choices) Button(device.name) {
                                    player.select(device)
                                }
                                state.activity?.let { Text(it) }
                                state.transfer?.let { ProgressView(value = it.fraction.toDouble()) }
                            }
                            if (
                                state.device != null &&
                                    (page == Page.Listen || state.playing != null)
                            ) {
                                Section(state.playing?.title ?: "Playback") {
                                    state.playing?.let {
                                        Text(clock(state.position))
                                        controls.Action(
                                            state.playLabel,
                                            state.ready,
                                            player::toggle,
                                        )
                                        controls.Action("Stop", state.ready, player::stop)
                                    }
                                    controls.Range(
                                        "Intensity",
                                        state.intensity,
                                        0..95,
                                        player::setIntensity,
                                    )
                                    controls.Range("Audio", state.volume, 0..100, player::volume)
                                    if (state.playing == null)
                                        controls.Switch("Repeat", state.loop, player::setLoop)
                                }
                            }
                            when (page) {
                                Page.Listen -> controls.Listen(player, state)
                                Page.Create -> controls.Create(studio, state)
                                Page.Device -> controls.Device(player, state)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Controls.Listen(player: Sensate, state: Session) {
    val catalog = player.catalog
    val custom = state.tracks.filter { name -> catalog.freeTracks.none { it.trackName == name } }
    if (custom.isNotEmpty())
        Section("On your Sensate") {
            for (name in custom.sorted()) key(name) {
                val track = Track(name)
                DisclosureGroup(track.title) {
                    Action("Play", state.ready) { player.play(track) }
                    TrackOptions(player, state, track)
                }
            }
        }
    if (catalog.groups.isNotEmpty())
        Section("Sessions") {
            catalog.groups.forEach { (title, tracks) ->
                DisclosureGroup(title) {
                    var index by remember { mutableStateOf(0) }
                    if (tracks.size > 1)
                        Choice("Length", tracks.map { it.length }, index) { index = it }
                    val track = tracks[index]
                    if (track.trackName in state.tracks)
                        Action("Play", state.ready) { player.play(track) }
                    TrackOptions(player, state, track)
                }
            }
        }
    Tones(player, state)
}

private class AppleControls(val host: AppleHost) : Controls {
    override fun save(name: String, midi: ByteArray) {
        midi.usePinned {
            host.exportFile(
                name,
                NSData.create(bytes = it.addressOf(0), length = midi.size.toULong()),
            )
        }
    }

    @Composable
    override fun Preview(result: Vibration) {
        Canvas(Modifier.frame(height = result.voices.size * 14.0)) {
            val scale = width / result.duration
            result.voices.values.forEachIndexed { row, notes ->
                fill(Color.accentColor) {
                    notes.forEach { note ->
                        rect(
                            note.start * scale,
                            row * 14.0,
                            maxOf(1.0, (note.end - note.start) * scale - 1),
                            10.0,
                        )
                    }
                }
            }
        }
    }

    override fun pick(kind: Import, track: String?) = host.choose(kind.name, track)

    @Composable
    override fun Group(title: String, content: @Composable () -> Unit) =
        Section(title, content = content)

    @Composable
    override fun Note(text: String) =
        Text(
            text,
            Modifier.font(Font.callout)
                .foregroundStyle(ShapeStyle.secondary)
                .textSelection(TextSelectability.enabled),
        )

    @Composable
    override fun Action(label: String, enabled: Boolean, click: () -> Unit) =
        Button(label, modifier = Modifier.disabled(!enabled), action = click)

    @Composable override fun LinkTo(label: String, url: String) = SwiftLink(label, url)

    @Composable
    override fun Field(label: String, value: String, change: (String) -> Unit) =
        TextField(label, value, prompt = label, onTextChange = change)

    @Composable
    override fun Choice(label: String, items: List<String>, index: Int, change: (Int) -> Unit) {
        Picker(
            label,
            items[index],
            onSelectionChange = { value ->
                items.indexOf(value.toString()).takeIf { it >= 0 }?.let(change)
            },
        ) {
            for (item in items) Text(item, Modifier.tag(item))
        }
    }

    @Composable
    override fun Switch(label: String, value: Boolean, change: (Boolean) -> Unit) =
        Toggle(label, value, onIsOnChange = change)

    @Composable
    override fun Range(label: String, value: Int, bounds: IntRange, change: (Int) -> Unit) {
        VStack {
            Text("$label · $value", Modifier.font(Font.callout))
            Slider(
                value.toDouble(),
                bounds.first.toDouble()..bounds.last.toDouble(),
                step = 1.0,
                onValueChange = { change(it.roundToInt()) },
            )
        }
    }
}
