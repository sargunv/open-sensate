package sensate

import androidx.compose.runtime.*
import dev.kilua.Application
import dev.kilua.CoreModule
import dev.kilua.compose.root
import dev.kilua.core.IComponent
import dev.kilua.form.check.checkBox
import dev.kilua.form.number.range
import dev.kilua.form.select.select
import dev.kilua.form.text.text
import dev.kilua.html.*
import dev.kilua.startApplication
import kotlinx.coroutines.MainScope

private class WebControls(val parent: IComponent, val studio: Studio, val audio: BrowserAudio) :
    Controls {
    override fun save(name: String, midi: ByteArray) =
        download(name, midi.size) { midi[it].toInt() }

    @Composable
    override fun Preview(result: Vibration) =
        parent.div("preview") {
            result.voices.forEach { (voice, notes) ->
                div {
                    attribute("title", voice)
                    notes.forEach { note ->
                        span {
                            val x = note.start / result.duration * 100
                            val width = (note.end - note.start) / result.duration * 100
                            attribute("style", "left: $x%; width: $width%")
                        }
                    }
                }
            }
        }

    override fun pick(kind: Import, track: String?) = audio.pick(studio, kind, track)

    @Composable
    override fun Group(title: String, content: @Composable () -> Unit) = parent.section {
        h2 { +title }
        content()
    }

    @Composable override fun Note(text: String) = parent.p { +text }

    @Composable
    override fun Action(label: String, enabled: Boolean, click: () -> Unit) =
        parent.button(label, disabled = !enabled) { onClick { click() } }

    @Composable
    override fun LinkTo(label: String, url: String) = parent.a(url, label, target = "_blank")

    @Composable
    override fun Field(label: String, value: String, change: (String) -> Unit) = parent.label {
        +label
        text(value) { onInput { change(this.value.orEmpty()) } }
    }

    @Composable
    override fun Choice(label: String, items: List<String>, index: Int, change: (Int) -> Unit) =
        parent.label {
            +label
            select(items.mapIndexed { i, item -> i.toString() to item }, index.toString()) {
                onChange { this.value?.toIntOrNull()?.let(change) }
            }
        }

    @Composable
    override fun Switch(label: String, value: Boolean, change: (Boolean) -> Unit) = parent.label {
        +label
        checkBox(value) { onChange { change(this.value) } }
    }

    @Composable
    override fun Range(label: String, value: Int, bounds: IntRange, change: (Int) -> Unit) =
        parent.label(className = "range") {
            span {
                +label
                strong { +value.toString() }
            }
            range(value, bounds.first, bounds.last) { onInput { this.value?.toInt()?.let(change) } }
        }
}

@Composable
private fun IComponent.library(ui: WebControls, state: Session) {
    val player = ui.studio.player
    val catalog = player.catalog
    val custom = state.tracks.filter { name -> catalog.freeTracks.none { it.trackName == name } }
    if (custom.isNotEmpty())
        section {
            h2 { +"On your Sensate" }
            for (name in custom.sorted()) key(name) {
                val track = Track(name)
                details {
                    summary { +track.title }
                    button("Play", disabled = !state.ready) { onClick { player.play(track) } }
                    ui.TrackOptions(player, state, track)
                }
            }
        }
    if (catalog.groups.isNotEmpty())
        section {
            h2 { +"Sessions" }
            for ((title, tracks) in catalog.groups) key(title) {
                details {
                    summary {
                        +title
                        span {
                            val lengths = tracks.mapNotNull { it.durationMinutes }
                            if (lengths.isNotEmpty()) +lengths.joinToString(" / ", postfix = " min")
                        }
                    }
                    val subtitle =
                        tracks.first().title.substringAfter(" - ", "").substringBefore(" (")
                    if (subtitle.isNotEmpty()) p { +subtitle }
                    var index by remember { mutableStateOf(0) }
                    if (tracks.size > 1)
                        ui.Choice("Length", tracks.map { it.length }, index) { index = it }
                    val track = tracks[index]
                    if (track.trackName in state.tracks) {
                        button("Play", disabled = !state.ready) { onClick { player.play(track) } }
                    }
                    ui.TrackOptions(player, state, track)
                }
            }
        }
    ui.Tones(player, state)
    if (state.ready) ui.Action("Import MIDI") { ui.pick(Import.Midi) }
}

@Composable
private fun IComponent.transport(ui: WebControls, state: Session) {
    val player = ui.studio.player
    aside {
        div(if (state.phase == Phase.Playing) "pebble active" else "pebble") {}
        h2 { +(state.playing?.title ?: state.device?.name ?: "Your Sensate") }
        p {
            val battery = state.battery
            if (battery == null || state.playing != null) +state.summary
            else +("${battery.percent}% battery" + if (battery.usb) " · USB connected" else "")
        }
        if (!supported()) {
            p { +"Bluetooth needs Chrome or Edge on desktop or Android, over HTTPS." }
        } else {
            button(
                state.connectionLabel,
                disabled = state.transfer != null,
                className = "connect",
            ) {
                onClick {
                    if (state.connecting || state.device != null) player.disconnect()
                    else player.connect(::chooseDevice)
                }
            }
        }
        if (state.playing != null) {
            p { +clock(state.position) }
            button(state.playLabel, disabled = !state.ready) { onClick { player.toggle() } }
            button("Stop", disabled = !state.ready) { onClick { player.stop() } }
        }
        if (state.device != null) {
            ui.Range("Intensity", state.intensity, 0..95, player::setIntensity)
            ui.Range("Audio", state.volume, 0..100, player::volume)
            if (state.playing == null) ui.Switch("Repeat", state.loop, player::setLoop)
        }
    }
}

@Composable
private fun IComponent.screen(studio: Studio, audio: BrowserAudio) {
    val player = studio.player
    val state by player.state.collectAsState()
    var page by remember { mutableStateOf(Page.Listen) }
    val ui = WebControls(this, studio, audio)
    LaunchedEffect(state.playing, state.phase) {
        media(
            state.playing?.title,
            if (state.playing == null) "none" else state.phase.name.lowercase(),
        ) { key ->
            if (key == "stop") player.stop()
            else if ((key == "play") == (player.state.value.phase == Phase.Paused)) player.toggle()
        }
    }
    header {
        strong { +"Open Sensate" }
        nav {
            Page.entries.forEach { item ->
                button(item.name, className = if (page == item) "current" else null) {
                    attribute("aria-pressed", (page == item).toString())
                    onClick { page = item }
                }
            }
        }
    }
    main {
        transport(ui, state)
        div("workspace") {
            h1 { +page.name }
            state.activity?.let { message ->
                p("activity") {
                    attribute("role", "status")
                    +message
                }
            }
            state.notice?.let { message ->
                div("notice") {
                    attribute("role", "alert")
                    +message
                    button("Dismiss") { onClick { player.notify(null) } }
                }
            }
            when (page) {
                Page.Listen -> library(ui, state)
                Page.Create -> ui.Create(studio, state)
                Page.Device -> ui.Device(player, state)
            }
        }
    }
    state.confirmation?.let { prompt ->
        val sheet =
            dialogRef("scrim") {
                onEvent<web.events.Event>("cancel") { player.dismiss() }
                attribute("role", "alertdialog")
                attribute("aria-label", prompt.title)
                h2 { +prompt.title }
                p { +prompt.detail }
                button("Cancel") { onClick { player.dismiss() } }
                button(prompt.action) { onClick { prompt.accept() } }
            }
        LaunchedEffect(sheet) { sheet.element.showModal() }
    }
}

private class WebApp : Application() {
    override fun start() {
        loadCatalog { text ->
            val scope = MainScope()
            lateinit var player: Sensate
            val audio = BrowserAudio { player.notify("Couldn't start the soundscape.") }
            val catalog = runCatching { Catalog.parse(text) }.getOrDefault(Catalog())
            player = Sensate(scope, catalog, audio)
            val studio = Studio(player, scope)
            root("root") { screen(studio, audio) }
        }
    }
}

fun main() = startApplication(::WebApp, CoreModule)
