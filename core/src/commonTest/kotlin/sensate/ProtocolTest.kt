package sensate

import kotlin.test.*
import kotlinx.coroutines.test.runTest
import okio.ByteString.Companion.toByteString
import sensate.Port.*

class ProtocolTest {
    private class Fake(override val writeLimit: Int = 512) : Gatt {
        val writes = mutableListOf<ByteArray>()
        var hash = ByteArray(32)
        var failSelect = false

        override suspend fun read(port: Port) =
            when (port) {
                Player -> bytes(2, 0xcf, 7, 0, 0) + "rain".encodeToByteArray()
                Library -> bytes(0xec, 0xc7) + """["rain"]""".encodeToByteArray() + bytes(0)
                else -> error("Unexpected read")
            }

        override suspend fun exchange(
            port: Port,
            bytes: ByteArray,
            accepts: (ByteArray) -> Boolean,
        ): ByteArray {
            writes += bytes
            val command = bytes[0].toInt() and 255
            val reply =
                when {
                    port == Power -> bytes(0xed, 0xa2, 69, 1, 0x5a, 0x0f)
                    port == Player && failSelect -> bytes(0xf9)
                    port == File && command == 0xb7 -> bytes(0xef, command) + hash
                    port == Ota && command == 0xd5 -> bytes(0, 0xd5)
                    else -> bytes(0xec, command)
                }
            assertTrue(accepts(reply))
            return reply
        }
    }

    @Test
    fun acknowledgements() {
        assertFalse(Player.matches(bytes(0xc1), bytes(1, 0, 0, 0, 0)))
        assertFalse(Player.matches(bytes(0xc2), bytes(0xec, 0xc1)))
        assertFalse(Ota.matches(bytes(0xd1), bytes(0xec, 0xe3)))
        assertTrue(Ota.matches(bytes(0xd2), bytes(0xec, 0xe3)))
        assertTrue(Ota.matches(bytes(0xda), bytes(0xec, 0xee)))
        assertTrue(Player.matches(bytes(0xc1), bytes(0xfb)))
        assertFalse(Ota.matches(bytes(0xd5), bytes(0xec, 0xd6)))
    }

    @Test
    fun stateAndLegacyDeletion() = runTest {
        val fake = Fake()
        val protocol = Protocol(fake)
        assertEquals(Battery(69, true, 3930), protocol.battery())
        assertEquals(Playback(Phase.Playing, 1999, "rain"), protocol.status())
        assertEquals(listOf("rain"), protocol.tracks())
        protocol.delete("rain", "0.4.40")
        protocol.delete("rain", "0.4.43")
        assertEquals(
            listOf(0xa2, 0xc7, 0xc4, 0xc0, 0xb5, 0xb5),
            fake.writes.map { it[0].toInt() and 255 },
        )
    }

    @Test
    fun neverPlayFailedSelection() = runTest {
        val fake = Fake().apply { failSelect = true }
        assertFails { Protocol(fake).start("missing", false) }
        assertEquals(1, fake.writes.size)
    }

    @Test
    fun commitOnlyVerifiedMidi() = runTest {
        val fake = Fake()
        val protocol = Protocol(fake)
        val midi = analyze(FloatArray(40000)).generate(Settings()).midi
        assertFails { protocol.upload("rain", midi) {} }
        assertContentEquals(bytes(0xb7), fake.writes.last())
        fake.writes.clear()
        fake.hash = midi.toByteString().sha256().toByteArray()
        protocol.upload("rain", midi) {}
        assertContentEquals(bytes(0xb6), fake.writes.last())
        assertEquals(256, fake.writes[4].size)
        assertContentEquals(
            midi,
            fake.writes.drop(4).dropLast(2).fold(byteArrayOf(), ByteArray::plus),
        )
    }

    @Test
    fun otaFramingAndCapacity() = runTest {
        val fake = Fake()
        val image = ByteArray(8192)
        assertFails { Protocol(fake).flash(image) {} }
        bytes(0xe9).copyInto(image)
        image[12] = 9
        bytes(0x32, 0x54, 0xcd, 0xab).copyInto(image, 32)
        bytes(0xe7, 2).copyInto(image, 4096)
        image[8191] = 1
        assertFails { Protocol(Fake(256)).flash(image) {} }
        assertTrue(fake.writes.isEmpty())
        Protocol(fake).flash(image) {}
        assertContentEquals(bytes(0xd5, 0, 32, 0, 0, 0xf4, 1), fake.writes[1])
        val lastBlock = fake.writes.dropLast(2).last()
        assertEquals(500, lastBlock.size)
        assertEquals(1.toByte(), lastBlock[191])
        assertTrue(lastBlock.drop(192).all { it == 0.toByte() })
    }
}
