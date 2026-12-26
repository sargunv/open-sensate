package sensate

import kotlin.math.*

val pitches = listOf("C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B")

data class Settings(
    val texture: Texture = Texture.Smooth,
    val followHarmony: Boolean = false,
    val swells: Boolean = false,
    val pitch: Int? = null,
)

private fun Analysis.swells(): DoubleArray {
    val kernel = hann(32)
    val sum = kernel.sum()
    val smooth =
        DoubleArray(bass.size) { i ->
            kernel.indices.sumOf { k -> bass[(i + k - 16).coerceIn(bass.indices)] * kernel[k] } /
                sum
        }
    val active = smooth.copyOfRange(ceil(start * 4).toInt(), floor(end * 4).toInt() + 1)
    val low = active.percentile(0.1)
    val high = active.percentile(0.9)
    return DoubleArray(smooth.size) {
        if (high - low < 1e-9) 127.0
        else 80 + 47 * ((smooth[it] - low) / (high - low)).coerceIn(0.0, 1.0)
    }
}

data class Note(val voice: String, val start: Double, val end: Double, val pitch: Int)

class Vibration(val midi: ByteArray, val notes: List<Note>, val duration: Double) {
    val voices = notes.groupBy { it.voice }
}

fun Analysis.generate(settings: Settings): Vibration {
    val notes = mutableListOf<Note>()
    val tracks = mutableMapOf<String, VoiceTrack>()
    val envelope = if (settings.swells) swells() else null
    val palette = settings.texture.palette
    fun frame(time: Double) = (time * 4).roundToInt().coerceIn(harmony.indices)

    fun VoiceTrack.ramp(from: Double, to: Double, rising: Boolean) {
        val steps = max(2, ((to - from) / 0.04).roundToInt())
        var previous = -1
        for (i in 0..steps) {
            val fraction = i.toDouble() / steps
            val time = from + fraction * (to - from)
            val gain = if (rising) fraction else 1 - fraction
            val value = (gain * (envelope?.get(frame(time)) ?: 127.0)).roundToInt()
            if (value != previous) volume(time, value)
            previous = value
        }
    }

    // Rotate voices every 25 seconds, folding short tails into the final section.
    var cursor = start
    var index = 0
    while (cursor < end) {
        val voice = voicesByName.getValue(palette[index++ % palette.size])
        val track = tracks.getOrPut(voice.name) { VoiceTrack(voice.name) }
        val next = if (palette.size == 1 || end - cursor < 33) end else cursor + 25
        val from = if (cursor == start) start else cursor - 1
        val to = if (next == end) end else next + 1
        val count = max(1, ((to - from) / voice.seconds).roundToInt())
        val length = (to - from) / count
        repeat(count) { n ->
            val a = from + n * length
            val b = from + (n + 1) * length
            val pitch =
                settings.pitch
                    ?: when {
                        root == null -> 0
                        settings.followHarmony -> harmony[frame((a + b) / 2)]
                        else -> root
                    }
            notes += Note(voice.name, a, b, voice.base + pitch)
            track.note(a, b, voice.base + pitch, voice.velocity)
        }
        val fadeIn = from + if (cursor == start) min(2.0, (end - start) * 0.25) else 2.0
        val fadeOut = to - if (next == end) min(4.0, (end - start) * 0.35) else 2.0
        track.ramp(from, fadeIn, true)
        if (envelope != null) {
            var t = fadeIn + 0.5
            var previous = -1
            while (t < fadeOut) {
                val value = envelope[frame(t)].roundToInt()
                if (value != previous) track.volume(t, value)
                previous = value
                t += 0.5
            }
        }
        track.ramp(fadeOut, to, false)
        cursor = next
    }
    return Vibration(encodeMidi(tracks.values), notes, duration)
}
