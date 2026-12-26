package sensate

import android.Manifest.permission.*
import android.content.*
import android.net.Uri
import android.os.*
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.*
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlin.math.roundToInt
import kotlinx.coroutines.*

class MainActivity : ComponentActivity(), ServiceConnection {
    private var studio by mutableStateOf<Studio?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        bindService(Intent(this, PlaybackService::class.java), this, BIND_AUTO_CREATE)
        setContent {
            val dark = isSystemInDarkTheme()
            val colors =
                when {
                    Build.VERSION.SDK_INT >= 31 ->
                        if (dark) dynamicDarkColorScheme(this) else dynamicLightColorScheme(this)
                    dark -> darkColorScheme()
                    else -> expressiveLightColorScheme()
                }
            MaterialExpressiveTheme(colorScheme = colors) {
                studio?.let { App(it) }
            }
        }
    }

    override fun onServiceConnected(name: ComponentName, service: IBinder) {
        studio = (service as PlaybackService.Connection).studio
    }

    override fun onServiceDisconnected(name: ComponentName) {
        studio = null
    }

    override fun onDestroy() {
        unbindService(this)
        super.onDestroy()
    }
}

private fun Context.filename(uri: Uri) =
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    } ?: "track"

@Composable
private fun pickFiles(studio: Studio): MaterialControls {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var kind by rememberSaveable { mutableStateOf(Import.Audio) }
    var track by rememberSaveable { mutableStateOf<String?>(null) }
    val launcher =
        rememberLauncherForActivityResult(OpenDocument()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            val target = track
            val request = kind
            scope.launch {
                try {
                    val filename = withContext(Dispatchers.IO) { context.filename(uri) }
                    when (request) {
                        Import.Audio ->
                            studio.load(filename, uri.toString()) { context.decode(uri) }
                        Import.Pair -> studio.player.pair(requireNotNull(target), uri.toString())
                        else -> {
                            val bytes =
                                withContext(Dispatchers.IO) {
                                    context.contentResolver.openInputStream(uri)!!.use {
                                        it.readBytes()
                                    }
                                }
                            studio.player.importFile(
                                request == Import.Firmware,
                                filename,
                                bytes,
                                target,
                            )
                        }
                    }
                } catch (e: Exception) {
                    ensureActive()
                    studio.player.notify(e.message ?: "Couldn't open the file.")
                }
            }
        }
    var export by remember { mutableStateOf<ByteArray?>(null) }
    val save =
        rememberLauncherForActivityResult(CreateDocument("audio/midi")) { uri ->
            val data = export
            export = null
            if (uri != null && data != null)
                scope.launch {
                    try {
                        withContext(Dispatchers.IO) {
                            context.contentResolver.openOutputStream(uri)!!.use { it.write(data) }
                        }
                    } catch (e: Exception) {
                        ensureActive()
                        studio.player.notify("Couldn't save the vibration track.")
                    }
                }
        }
    return MaterialControls({ name, bytes ->
        export = bytes
        save.launch(name)
    }) { type, name ->
        kind = type
        track = name
        launcher.launch(
            arrayOf(if (type == Import.Pair || type == Import.Audio) "audio/*" else "*/*")
        )
    }
}

@Composable
private fun App(studio: Studio) {
    val player = studio.player
    val state by player.state.collectAsStateWithLifecycle()
    val controls = pickFiles(studio)
    var page by rememberSaveable { mutableStateOf(Page.Listen) }
    val permissions =
        rememberLauncherForActivityResult(RequestMultiplePermissions()) { result ->
            if (result.values.all { it }) player.scan()
            else player.notify("Bluetooth permission is needed to connect.")
        }
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(state.notice) {
        state.notice?.let {
            snack.showSnackbar(it, withDismissAction = true)
            player.notify(null)
        }
    }
    Scaffold(
        snackbarHost = { SnackbarHost(snack) },
        bottomBar = {
            ShortNavigationBar {
                for (item in Page.entries) {
                    val icon =
                        when (item) {
                            Page.Listen -> Icons.Default.PlayArrow
                            Page.Create -> Icons.Default.Add
                            Page.Device -> Icons.Default.Settings
                        }
                    ShortNavigationBarItem(
                        page == item,
                        { page = item },
                        { Icon(icon, null) },
                        { Text(item.name) },
                    )
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            val scroll = key(page) { rememberScrollState() }
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().verticalScroll(scroll).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(page.name, style = MaterialTheme.typography.displaySmall)
                Surface(
                    shape = MaterialTheme.shapes.extraLarge,
                    color = MaterialTheme.colorScheme.secondaryContainer,
                ) {
                    Column(
                        Modifier.fillMaxWidth().padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Text(
                                state.summary,
                                Modifier.weight(1f),
                                style = MaterialTheme.typography.titleMedium,
                            )
                            Button(
                                enabled = state.transfer == null,
                                onClick = {
                                    if (state.device != null || state.connecting)
                                        player.disconnect()
                                    else
                                        permissions.launch(
                                            if (Build.VERSION.SDK_INT >= 31)
                                                arrayOf(BLUETOOTH_SCAN, BLUETOOTH_CONNECT)
                                            else arrayOf(ACCESS_FINE_LOCATION)
                                        )
                                },
                            ) {
                                Text(state.connectionLabel)
                            }
                        }
                        state.choices.forEach { device ->
                            FilledTonalButton({ player.select(device) }) { Text(device.name) }
                        }
                        state.activity?.let { Text(it) }
                        state.transfer?.let {
                            LinearProgressIndicator({ it.fraction }, Modifier.fillMaxWidth())
                        }
                        state.playing?.let { track ->
                            Text(
                                "${track.title} · ${clock(state.position)}",
                                style = MaterialTheme.typography.titleMedium,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(player::toggle, enabled = state.ready) {
                                    Text(state.playLabel)
                                }
                                OutlinedButton(player::stop, enabled = state.ready) { Text("Stop") }
                            }
                        }
                        if (
                            state.device != null && (page == Page.Listen || state.playing != null)
                        ) {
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
                }
                with(controls) {
                    when (page) {
                        Page.Listen -> Listen(player, state)
                        Page.Create -> Create(studio, state)
                        Page.Device -> Device(player, state)
                    }
                }
            }
        }
    }
    state.confirmation?.let { prompt ->
        AlertDialog(
            onDismissRequest = player::dismiss,
            title = { Text(prompt.title) },
            text = { Text(prompt.detail) },
            confirmButton = { TextButton(prompt.accept) { Text(prompt.action) } },
            dismissButton = { TextButton(player::dismiss) { Text("Cancel") } },
        )
    }
}

@Composable
private fun Controls.Listen(player: Sensate, state: Session) {
    val catalog = player.catalog
    val local = state.tracks.filter { name -> catalog.freeTracks.none { it.trackName == name } }
    val groups = local.sorted().map { listOf(Track(it)) } + catalog.groups.values
    for (tracks in groups) key(tracks.first().trackName) {
        var index by rememberSaveable { mutableIntStateOf(0) }
        var expanded by rememberSaveable { mutableStateOf(false) }
        val track = tracks[index]
        ElevatedCard(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        track.group,
                        Modifier.weight(1f),
                        style = MaterialTheme.typography.titleMedium,
                    )
                    if (track.trackName in state.tracks) {
                        FilledTonalButton({ player.play(track) }, enabled = state.ready) {
                            Icon(Icons.Default.PlayArrow, null)
                            Text(track.length)
                        }
                    } else Text("Add")
                }
                if (expanded) {
                    if (tracks.size > 1)
                        Choice("Length", tracks.map { it.length }, index) { index = it }
                    TrackOptions(player, state, track)
                }
            }
        }
    }
    Tones(player, state)
}

private class MaterialControls(
    val export: (String, ByteArray) -> Unit,
    val open: (Import, String?) -> Unit,
) : Controls {
    override fun save(name: String, midi: ByteArray) = export(name, midi)

    @Composable
    override fun Preview(result: Vibration) {
        val color = MaterialTheme.colorScheme.primary
        Canvas(Modifier.fillMaxWidth().height((result.voices.size * 15).dp)) {
            result.voices.values.forEachIndexed { row, notes ->
                for (note in notes) {
                    val scale = size.width / result.duration
                    drawRoundRect(
                        color,
                        topLeft =
                            androidx.compose.ui.geometry.Offset(
                                (note.start * scale).toFloat(),
                                row * 15.dp.toPx(),
                            ),
                        size =
                            androidx.compose.ui.geometry.Size(
                                maxOf(1f, ((note.end - note.start) * scale).toFloat() - 2),
                                11.dp.toPx(),
                            ),
                        cornerRadius = androidx.compose.ui.geometry.CornerRadius(3.dp.toPx()),
                    )
                }
            }
        }
    }

    override fun pick(kind: Import, track: String?) = open(kind, track)

    @Composable
    override fun Group(title: String, content: @Composable () -> Unit) {
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.primary,
        )
        Surface(
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.surfaceContainerLow,
        ) {
            Column(
                Modifier.fillMaxWidth().padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                content()
            }
        }
    }

    @Composable
    override fun Note(text: String) {
        SelectionContainer { Text(text, style = MaterialTheme.typography.bodyMedium) }
    }

    @Composable
    override fun Action(label: String, enabled: Boolean, click: () -> Unit) {
        FilledTonalButton(click, enabled = enabled) { Text(label) }
    }

    @Composable
    override fun LinkTo(label: String, url: String) {
        val handler = LocalUriHandler.current
        TextButton({ handler.openUri(url) }) { Text(label) }
    }

    @Composable
    override fun Field(label: String, value: String, change: (String) -> Unit) {
        OutlinedTextField(
            value,
            change,
            Modifier.fillMaxWidth(),
            label = { Text(label) },
            singleLine = true,
        )
    }

    @Composable
    override fun Choice(label: String, items: List<String>, index: Int, change: (Int) -> Unit) {
        var expanded by remember { mutableStateOf(false) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f))
            Box {
                OutlinedButton({ expanded = true }) {
                    Text(items[index])
                    Icon(Icons.Default.ArrowDropDown, null)
                }
                DropdownMenu(expanded, { expanded = false }) {
                    items.forEachIndexed { i, item ->
                        DropdownMenuItem(
                            { Text(item) },
                            onClick = {
                                change(i)
                                expanded = false
                            },
                        )
                    }
                }
            }
        }
    }

    @Composable
    override fun Switch(label: String, value: Boolean, change: (Boolean) -> Unit) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f))
            androidx.compose.material3.Switch(value, change)
        }
    }

    @Composable
    override fun Range(label: String, value: Int, bounds: IntRange, change: (Int) -> Unit) {
        Column {
            Text("$label · $value")
            val slider =
                rememberSliderState(
                    value.toFloat(),
                    trackRange = bounds.first.toFloat()..bounds.last.toFloat(),
                )
            slider.value = value.toFloat()
            Slider(slider, { change(it.roundToInt()) })
        }
    }
}
