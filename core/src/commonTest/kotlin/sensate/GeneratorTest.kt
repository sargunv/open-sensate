package sensate

import kotlin.math.PI
import kotlin.math.sin
import kotlin.test.*
import okio.ByteString.Companion.toByteString

class GeneratorTest {
    // Byte-for-byte fixtures from the original engine, using synthesized input only.
    @Test
    fun drone() {
        val data =
            FloatArray(24 * sampleRate) {
                val t = it.toDouble() / sampleRate
                fun wave(hz: Double) = sin(2 * PI * hz * t)
                (0.3 * wave(98.0) + 0.5 * wave(116.54) + 0.35 * wave(146.83)).toFloat()
            }
        val analysis = analyze(data)
        assertEquals(7, analysis.root)
        val midi = analysis.generate(Settings(Texture.Drone, followHarmony = true)).midi
        val info = inspectMidi(midi)
        assertEquals(listOf("Sine Ten Seconds Low"), info.voices)
        assertEquals(22.0, info.duration)
        assertEquals(
            "be6178da907b9cb72825294f20e9da28977a7a7d6bd140db2450f085ad3d9b56",
            midi.toByteString().sha256().hex(),
        )
        assertFails { inspectMidi(midi.copyOf(midi.size - 1)) }
    }

    @Test
    fun changesRootAndCrossfades() {
        val data =
            FloatArray(60 * sampleRate) {
                val t = it.toDouble() / sampleRate
                fun wave(hz: Double) = sin(2 * PI * hz * t)
                (0.5 * wave(if (t < 30) 73.42 else 65.41) +
                        0.35 * wave(if (t < 30) 110.0 else 98.0))
                    .toFloat()
            }
        val analysis = Analysis.decode(analyze(data).encode())
        assertEquals(2, analysis.harmony.first())
        assertEquals(0, analysis.harmony.last())
        val midi = analysis.generate(Settings(followHarmony = true, swells = true)).midi
        assertEquals(
            "a0bdcfd88b943fc79487ae3c08c1680471399d8ac66e8c92c35957f280fa7bf3",
            midi.toByteString().sha256().hex(),
        )
    }

    @Test
    fun atonalFallback() {
        var seed = 123456789u
        val analysis =
            analyze(
                FloatArray(20 * sampleRate) {
                    seed = seed * 1664525u + 1013904223u
                    (seed.toDouble() / UInt.MAX_VALUE.toDouble() * 2 - 1).toFloat()
                }
            )
        assertNull(analysis.root)
        assertContentEquals(
            analysis.generate(Settings()).midi,
            analysis.generate(Settings(pitch = 0)).midi,
        )
    }
}
