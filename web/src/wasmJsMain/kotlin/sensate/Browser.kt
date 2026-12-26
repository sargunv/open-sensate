@file:OptIn(kotlin.js.ExperimentalWasmJsInterop::class)

package sensate

import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.*

internal fun supported(): Boolean = js("!!navigator.bluetooth?.requestDevice")

internal fun loadCatalog(done: (String) -> Unit): Unit =
    js(
        """
    fetch('./catalog.json').then(r => r.ok ? r.text() : '').then(done, () => done(''))
"""
    )

private fun choose(accept: String, selected: (JsAny, String) -> Unit): Unit =
    js(
        """
    {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = accept
        input.onchange = () => {
            const file = input.files[0]
            if (file) selected(file, file.name)
        }
        input.click()
    }
"""
    )

private fun read(file: JsAny, success: (JsAny, Int) -> Unit, fail: (String) -> Unit): Unit =
    js(
        """
    file.arrayBuffer().then(buffer => success(new Uint8Array(buffer), buffer.byteLength), e => fail(e.message))
"""
    )

private fun byte(data: JsAny, index: Int): Int = js("data[index]")

private fun process(file: JsAny, success: (String) -> Unit, fail: (String) -> Unit): Unit =
    js(
        """
    (async () => {
        const context = new OfflineAudioContext(1, 1, 4000)
        const audio = await context.decodeAudioData(await file.arrayBuffer())
        const mono = new Float32Array(audio.length)
        for (let i = 0; i < audio.numberOfChannels; i++) {
            const channel = audio.getChannelData(i)
            for (let j = 0; j < mono.length; j++) mono[j] += channel[j] / audio.numberOfChannels
        }
        const worker = new Worker('./analysis/analysis.js')
        worker.onerror = event => {
            worker.terminate()
            fail(event.message || 'Unable to start the analysis worker.')
        }
        worker.onmessage = event => {
            if (event.data === 'ready') worker.postMessage(mono, [mono.buffer])
            else {
                worker.terminate()
                success(event.data)
            }
        }
    })().catch(e => fail(e.message))
"""
    )

private suspend fun analysis(file: JsAny): Analysis {
    val json =
        suspendCancellableCoroutine<String> { cont ->
            process(
                file,
                { cont.resume(it) },
                { cont.resumeWithException(IllegalStateException(it)) },
            )
        }
    require(json.startsWith("{")) { json }
    return Analysis.decode(json)
}

// Retain the prototype's IndexedDB schema so existing audio pairings survive the upgrade.
private fun store(
    name: String,
    mode: String,
    file: JsAny?,
    done: (JsAny?) -> Unit,
    fail: () -> Unit,
): Unit =
    js(
        """
    {
        const open = indexedDB.open('open-sensate', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('track-audio')
        open.onerror = fail
        open.onsuccess = () => {
            const db = open.result
            const tx = db.transaction('track-audio', mode === 'read' ? 'readonly' : 'readwrite')
            const table = tx.objectStore('track-audio')
            const request = mode === 'read' ? table.get(name) :
                file ? table.put({fileName: file.name, blob: file}, name) : table.delete(name)
            tx.oncomplete = () => { db.close(); done(request.result?.blob ?? null) }
            tx.onabort = () => { db.close(); fail() }
        }
    }
"""
    )

private suspend fun stored(name: String, mode: String, file: JsAny? = null) =
    suspendCancellableCoroutine<JsAny?> { cont ->
        store(
            name,
            mode,
            file,
            { cont.resume(it) },
            {
                if (mode == "read") cont.resume(null)
                else
                    cont.resumeWithException(
                        IllegalStateException("Could not save audio in this browser.")
                    )
            },
        )
    }

private fun objectUrl(file: JsAny): String = js("URL.createObjectURL(file)")

private fun revoke(url: String): Unit = js("URL.revokeObjectURL(url)")

private fun newAudio(): JsAny = js("new Audio()")

private fun load(audio: JsAny, src: String, loop: Boolean): Unit =
    js("{ audio.loop = loop; audio.src = src }")

private fun begin(audio: JsAny, fail: () -> Unit): Unit = js("audio.play().catch(fail)")

private fun halt(audio: JsAny): Unit = js("audio.pause()")

private fun reset(audio: JsAny): Unit = js("{ audio.removeAttribute('src'); audio.load() }")

private fun level(audio: JsAny, volume: Int): Unit = js("audio.volume = volume / 100")

internal fun media(title: String?, phase: String, action: (String) -> Unit): Unit =
    js(
        """
    {
        const session = navigator.mediaSession
        if (session) {
            session.metadata = title ? new MediaMetadata({title, artist: 'Sensate'}) : null
            session.playbackState = phase
            for (const key of ['play', 'pause', 'stop']) {
                try { session.setActionHandler(key, title ? () => action(key) : null) } catch (_) {}
            }
        }
    }
"""
    )

internal class BrowserAudio(private val failure: () -> Unit) : Audio {
    private val audio = newAudio()
    private var local: String? = null
    private var loaded = false
    private var recording: JsAny? = null
    private var pairing: JsAny? = null

    fun pick(studio: Studio, kind: Import, track: String?) {
        val player = studio.player
        val accept =
            when (kind) {
                Import.Midi -> ".mid,.midi"
                Import.Firmware -> ".bin"
                else -> "audio/*"
            }
        choose(accept) { file, name ->
            when (kind) {
                Import.Pair -> {
                    pairing = file
                    player.pair(requireNotNull(track), "pair")
                }
                Import.Audio ->
                    studio.load(name, "recording") {
                        analysis(file).also { recording = file }
                    }
                else ->
                    read(
                        file,
                        { data, size ->
                            player.importFile(
                                kind == Import.Firmware,
                                name,
                                ByteArray(size) { byte(data, it).toByte() },
                                track,
                            )
                        },
                        { player.notify(it) },
                    )
            }
        }
    }

    override suspend fun prepare(track: Track, loop: Boolean) {
        local = stored(track.trackName, "read")?.let { objectUrl(it) }
        val source = local ?: track.audioUrl ?: return
        load(audio, source, loop)
        loaded = true
    }

    override fun play() {
        if (loaded) begin(audio, failure)
    }

    override fun pause() = halt(audio)

    override fun clear() {
        pause()
        reset(audio)
        local?.let { revoke(it) }
        local = null
        loaded = false
    }

    override fun volume(percent: Int) = level(audio, percent)

    override suspend fun pair(name: String, source: String?) {
        stored(
            name,
            "write",
            when (source) {
                "recording" -> recording
                "pair" -> pairing
                else -> null
            },
        )
        pairing = null
    }
}

internal fun download(name: String, size: Int, readByte: (Int) -> Int): Unit =
    js(
        """
    {
        const bytes = new Uint8Array(size)
        for (let i = 0; i < size; i++) bytes[i] = readByte(i)
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([bytes], {type: 'audio/midi'}))
        link.download = name
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 0)
    }
"""
    )
