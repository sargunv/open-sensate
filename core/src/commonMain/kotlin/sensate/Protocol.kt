package sensate

import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import okio.Buffer
import okio.ByteString.Companion.toByteString
import sensate.Port.*

internal enum class Port(val id: String) {
    Ota("2a55"),
    Image("2a56"),
    Player("2a57"),
    File("2a58"),
    Data("2a59"),
    Power("2a5a"),
    Library("2a5b"),
}

internal interface Gatt {
    val writeLimit: Int?

    suspend fun read(port: Port): ByteArray

    suspend fun exchange(port: Port, bytes: ByteArray, accepts: (ByteArray) -> Boolean): ByteArray
}

data class Device(val name: String, val hardware: String, val firmware: String, val serial: String)

data class Battery(val percent: Int, val usb: Boolean, val millivolts: Int)

data class Light(val red: Int = 0, val green: Int = 40, val blue: Int = 40, val mode: Int = 1)

enum class Phase {
    Stopped,
    Playing,
    Paused,
}

data class Playback(val phase: Phase, val position: Long, val track: String)

enum class Stage {
    Preparing,
    Sending,
    Verifying,
    Installing,
    Restarting,
}

data class Progress(val stage: Stage, val sent: Int, val total: Int) {
    val fraction
        get() = sent.toFloat() / total
}

internal fun bytes(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }

private fun ByteArray.u(i: Int) = this[i].toInt() and 255

private fun ByteArray.le16(i: Int) = u(i) or (u(i + 1) shl 8)

private fun ByteArray.text(i: Int, end: Int = size) =
    decodeToString(i, end).substringBefore('\u0000').trim()

fun inspectFirmware(image: ByteArray): String {
    require(image.size >= 4096 + 0x120 && image.u(0) == 0xe9 && image.le16(12) == 9) {
        "Choose an ESP32-S3 image for Sensate V2.9."
    }
    require(image.le16(32) == 0x5432 && image.le16(34) == 0xabcd) { "Invalid app descriptor." }
    require(image.le16(image.size - 4096) == 0x02e7) { "Missing Secure Boot v2 signature block." }
    // Only the device can authenticate the signature.
    return listOf(image.text(80, 112), image.text(48, 80), image.text(144, 176)).joinToString(" · ")
}

internal fun Port.matches(request: ByteArray, reply: ByteArray): Boolean {
    if (reply.isEmpty()) return false
    val status = reply.u(0)
    if (status >= 0xf0) return true
    if (this == Ota && request.u(0) == 0xd5) return reply.last() == request.first()
    if (status < 0xe0) return false // A read can also arrive as a notification.
    return when (this) {
        Image -> true
        Ota ->
            when (request.u(0)) {
                0xd1 -> reply.getOrNull(1) == 0xe2.toByte()
                0xd2 -> reply.getOrNull(1) == 0xe3.toByte()
                0xda -> reply.getOrNull(1) == 0xee.toByte()
                else -> true
            }
        else -> reply.getOrNull(1) == request.first()
    }
}

private fun failure(status: Int) =
    when (status) {
        0xf7 -> "Sensate couldn't read this vibration track."
        0xf8 -> "Sensate is busy. Try again."
        0xf9 -> "Track missing on the device."
        0xfb -> "Charge your Sensate before playing."
        0xff -> "Unsupported by this firmware."
        else -> "Unexpected Sensate response 0x${status.toString(16)}."
    }

/**
 * One session owns the GATT link. The controller serializes whole operations, including transfers.
 */
internal class Protocol(private val link: Gatt, private val log: (String) -> Unit = {}) {
    private fun trace(port: Port, direction: String, data: ByteArray) {
        val preview = data.toHexString(0, minOf(16, data.size))
        log("${port.id} $direction $preview" + if (data.size > 16) " … (${data.size} B)" else "")
    }

    private suspend fun read(port: Port) =
        withTimeoutOrNull(5000) { link.read(port) }?.also { trace(port, "←", it) }
            ?: error("No response from Sensate.")

    private suspend fun send(port: Port, data: ByteArray, expected: Int? = 0xec): ByteArray {
        trace(port, "→", data)
        val reply =
            withTimeoutOrNull(if (port == Ota) 15000L else 8000L) {
                link.exchange(port, data) { port.matches(data, it) }
            } ?: error("No reply from Sensate. Check the connection.")
        trace(port, "←", reply)
        delay(if (port == Image) 20 else 40)
        val status = reply.u(0)
        check(status < 0xf0 && (expected == null || status == expected)) { failure(status) }
        return reply
    }

    suspend fun device(name: String): Device {
        suspend fun query(code: Int) = send(Ota, bytes(code)).text(2)
        return Device(name, query(0xd2), query(0xd1), query(0xda))
    }

    suspend fun battery(): Battery {
        val b = send(Power, bytes(0xa2), 0xed)
        require(b.size >= 6) { "Invalid battery reading." }
        return Battery(b.u(2), b.u(3) != 0, b.le16(4))
    }

    suspend fun status(): Playback {
        val b = read(Player)
        require(b.size >= 5 && b.u(0) in 1..3) { "Invalid playback status." }
        return Playback(
            Phase.entries[b.u(0) - 1],
            b.le16(1) + (b.le16(3).toLong() shl 16),
            b.text(5),
        )
    }

    suspend fun tracks(): List<String> {
        send(Library, bytes(0xc7))
        val buffer = Buffer()
        repeat(64) {
            val chunk = read(Library)
            buffer.write(chunk)
            if (chunk.isEmpty() || chunk.last() == 0.toByte()) {
                if (!buffer.exhausted() && buffer[0] == 0xec.toByte()) buffer.skip(1)
                if (!buffer.exhausted() && buffer[0] == 0xc7.toByte()) buffer.skip(1)
                val json = buffer.readUtf8().trimEnd('\u0000').trim()
                return if (json.isEmpty()) emptyList()
                else Json.decodeFromString<List<String>>(json)
            }
            delay(20)
        }
        error("Incomplete track list.")
    }

    suspend fun start(name: String, loop: Boolean) {
        send(Player, bytes(0xc0) + name.encodeToByteArray())
        send(Player, bytes(if (loop) 0xcd else 0xc1))
    }

    suspend fun pause() {
        send(Player, bytes(0xc2))
    }

    suspend fun resume() {
        send(Player, bytes(0xc5))
    }

    suspend fun stop() {
        send(Player, bytes(0xc4))
    }

    suspend fun intensity() = send(Player, bytes(0xca), 0xe9).u(2)

    suspend fun intensity(level: Int) {
        send(Player, bytes(0xc9, level.coerceIn(0, 95)))
    }

    suspend fun light(): Light {
        val b = send(Player, bytes(0xcc), 0xeb)
        return Light(b.u(2), b.u(3), b.u(4), b.u(5).coerceAtMost(2))
    }

    suspend fun light(value: Light) =
        with(value) {
            send(Player, bytes(0xcb, red, green, blue, mode))
            Unit
        }

    suspend fun delete(name: String, firmware: String) {
        // Before 0.4.43 an open file must be released, even after stop.
        val patch = firmware.substringAfter("0.4.", "").toIntOrNull() ?: 0
        if (patch < 43) {
            val loaded = status()
            if (loaded.track == name) {
                if (loaded.phase != Phase.Stopped) stop()
                send(Player, bytes(0xc0) + "testSin40".encodeToByteArray())
            }
        }
        send(File, bytes(0xb5) + name.encodeToByteArray())
    }

    private fun requireCapacity(size: Int) {
        val limit = link.writeLimit ?: return
        require(limit >= size) {
            "This connection allows $limit bytes per write. Need $size for this transfer."
        }
    }

    suspend fun upload(name: String, midi: ByteArray, progress: (Progress) -> Unit) {
        requireCapacity(256)
        inspectMidi(midi)
        progress(Progress(Stage.Preparing, 0, midi.size))
        send(File, bytes(0xb6))
        send(File, bytes(0xb2) + name.encodeToByteArray())
        send(File, bytes(0xb3, 1, 0))
        send(File, bytes(0xb0))
        for (offset in midi.indices step 256) {
            val end = minOf(offset + 256, midi.size)
            send(Data, midi.copyOfRange(offset, end))
            progress(Progress(Stage.Sending, end, midi.size))
        }
        progress(Progress(Stage.Verifying, midi.size, midi.size))
        val hash = send(File, bytes(0xb7), 0xef)
        check(hash.size >= 34 && hash.toByteString(2, 32) == midi.toByteString().sha256()) {
            "Track verification failed. The upload was not saved."
        }
        send(File, bytes(0xb6))
    }

    suspend fun flash(image: ByteArray, progress: (Progress) -> Unit) {
        requireCapacity(500)
        inspectFirmware(image)
        progress(Progress(Stage.Preparing, 0, image.size))
        send(Ota, bytes(0xd6))
        send(
            Ota,
            Buffer().writeByte(0xd5).writeIntLe(image.size).writeShortLe(500).readByteArray(),
            null,
        )
        for (offset in image.indices step 500) {
            val end = minOf(offset + 500, image.size)
            send(Image, image.copyInto(ByteArray(500), 0, offset, end))
            progress(Progress(Stage.Sending, end, image.size))
        }
        progress(Progress(Stage.Installing, image.size, image.size))
        send(Ota, bytes(0xd8))
        // Reboot can drop the link before its acknowledgement.
        progress(Progress(Stage.Restarting, image.size, image.size))
        send(Ota, bytes(0xd9))
    }
}
