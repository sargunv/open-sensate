package sensate

import kotlin.test.*

class LibraryTest {
    @Test
    fun groupVariantsAndRecognizeRepeatDownloads() {
        val catalog =
            Catalog.parse(
                """
            {"generatedAt": null, "freeTracks": [
                {"trackName":"rain20","title":"Rain - Field recording (20 min)","durationMinutes":20},
                {"trackName":"rain5","title":"Rain - Field recording (5 min)","durationMinutes":5,"midiSizeBytes":432},
                {"trackName":"dawn","title":"Dawn"}
            ]}
        """
            )
        assertEquals(listOf("Dawn", "Rain"), catalog.groups.keys.toList())
        assertEquals(listOf(5, 20), catalog.groups.getValue("Rain").map { it.durationMinutes })
        assertEquals("rain5", catalog.match("rain5m1 (2).mid", 432)?.trackName)
        assertNull(catalog.match("rain5m1.mid", 431))
        assertNull(catalog.match("another.mid", 432))
    }

    @Test
    fun onlyDirectTonesIgnoreTheLoadedMidiName() {
        Tone.entries.forEach { assertTrue(it.track(40).direct) }
        assertFalse(Track("rain").direct)
    }

    @Test
    fun fileNamesRemainVisibleToFirmware() {
        assertEquals("my_track", trackName("my..track.mid"))
        assertEquals("custom_track", trackName("🎵"))
        assertEquals(36, trackName("x".repeat(100)).length)
    }
}
