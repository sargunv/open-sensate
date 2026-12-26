package sensate

import kotlin.math.roundToInt
import okio.Buffer

internal class VoiceTrack(val name: String) {
    private data class Event(val tick: Int, val opcode: Int, val key: Int, val value: Int) {
        // At a shared boundary release the previous note before changing volume and retriggering.
        val order
            get() =
                when (opcode) {
                    0x80 -> 0
                    0xb0 -> 1
                    else -> 2
                }
    }

    private val events = mutableListOf<Event>()

    private fun ticks(seconds: Double) = (seconds * 960).roundToInt()

    fun note(start: Double, end: Double, pitch: Int, velocity: Int) {
        val tick = ticks(start)
        events += Event(tick, 0x90, pitch, velocity)
        events += Event(maxOf(tick + 1, ticks(end)), 0x80, pitch, 0)
    }

    fun volume(seconds: Double, value: Int) {
        events += Event(ticks(seconds), 0xb0, 7, value)
    }

    fun writeTo(out: Buffer) {
        val body = Buffer().writeInt(0x00ff0400 or name.length).writeUtf8(name)
        var tick = 0
        events.sortWith(compareBy(Event::tick, Event::order))
        for (event in events) {
            body.writeDelta(event.tick - tick)
            body.writeByte(event.opcode).writeByte(event.key).writeByte(event.value)
            tick = event.tick
        }
        body.writeInt(0x00ff2f00)
        out.writeUtf8("MTrk").writeInt(body.size.toInt()).writeAll(body)
    }
}

private fun Buffer.writeDelta(value: Int) {
    require(value in 0..0x0fffffff)
    for (shift in 21 downTo 7 step 7) {
        if (value shr shift != 0) writeByte(0x80 or ((value shr shift) and 127))
    }
    writeByte(value and 127)
}

internal fun encodeMidi(tracks: Collection<VoiceTrack>): ByteArray =
    Buffer()
        .apply {
            writeUtf8("MThd").writeInt(6).writeShort(1).writeShort(tracks.size + 1).writeShort(480)
            // Conductor track, 500000 µs per quarter note.
            writeUtf8("MTrk").writeInt(11).writeInt(0x00ff5103)
            writeByte(7).writeShort(0xa120).writeInt(0x00ff2f00)
            tracks.forEach { it.writeTo(this) }
        }
        .readByteArray()

private fun Buffer.octet() = readByte().toInt() and 255

private fun Buffer.delta(): Int {
    var result = 0
    repeat(4) {
        val byte = octet()
        result = (result shl 7) or (byte and 127)
        if (byte < 128) return result
    }
    error("Invalid MIDI delta time.")
}

data class MidiInfo(
    val voices: List<String>,
    val duration: Double,
    val notes: Int,
    val warnings: List<String>,
)

fun inspectMidi(bytes: ByteArray): MidiInfo {
    val input = Buffer().write(bytes)
    require(
        input.size >= 14 &&
            input.readUtf8(4) == "MThd" &&
            input.readInt() == 6 &&
            input.readShort().toInt() == 1
    ) {
        "Choose a format 1 MIDI file."
    }
    val count = input.readShort().toInt()
    val division = input.readShort().toInt()
    require(count > 1 && division > 0) { "Missing voice tracks or invalid time division." }
    val voices = mutableListOf<String>()
    val warnings = mutableSetOf<String>()
    val tempos = mutableListOf<Pair<Long, Int>>()
    var last = 0L
    var notes = 0
    repeat(count) { index ->
        require(input.size >= 8 && input.readUtf8(4) == "MTrk") { "Missing track $index." }
        val length = input.readInt().toLong()
        require(length in 1..input.size) { "Truncated MIDI track." }
        val track = Buffer().apply { write(input, length) }
        var tick = 0L
        var status = 0
        var instrument = ""
        var ended = false
        with(track) {
            while (!exhausted()) {
                tick += delta()
                if (this[0] < 0) status = octet()
                when (status) {
                    0xff -> {
                        val type = octet()
                        val len = delta().toLong()
                        require(len <= size) { "Truncated MIDI event." }
                        when {
                            type == 0x04 -> instrument = readUtf8(len).trim()
                            type == 0x51 && len == 3L -> {
                                val tempo = (octet() shl 16) or (octet() shl 8) or octet()
                                require(tempo > 0)
                                if (index == 0) tempos += tick to tempo
                            }
                            type == 0x2f -> {
                                ended = true
                                break
                            }
                            else -> skip(len)
                        }
                        status = 0
                    }
                    0xf0,
                    0xf7 -> {
                        skip(delta().toLong())
                        status = 0
                        warnings += "System exclusive events are ignored."
                    }
                    in 0x80..0xef -> {
                        val kind = status and 0xf0
                        val key = octet()
                        val value = if (kind == 0xc0 || kind == 0xd0) 0 else octet()
                        require(key < 128 && value < 128) { "Invalid MIDI event." }
                        if (kind == 0x90 && value > 0 && index != 0) notes++
                        if (kind == 0x80 || kind == 0x90) last = maxOf(last, tick)
                        else if (kind != 0xb0 || key != 7)
                            warnings += "Only notes and volume are supported."
                    }
                    else -> error("Invalid MIDI status.")
                }
            }
        }
        require(ended) { "Missing end of track $index." }
        if (index > 0) {
            require(instrument.isNotBlank()) { "Track $index has no instrument name." }
            if (instrument !in voicesByName) warnings += "Unknown voice “$instrument”."
            voices += instrument
        }
    }
    require(tempos.isNotEmpty() && notes > 0) { "Missing conductor tempo or vibration notes." }
    var seconds = 0.0
    var previous = 0L
    var tempo = 500000
    for ((tick, next) in tempos) {
        if (tick >= last) break
        seconds += (tick - previous) * (tempo / 1e6) / division
        previous = tick
        tempo = next
    }
    seconds += (last - previous) * (tempo / 1e6) / division
    return MidiInfo(voices, seconds, notes, warnings.toList())
}
