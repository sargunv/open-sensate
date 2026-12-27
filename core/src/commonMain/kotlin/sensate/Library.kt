package sensate

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class Track(
    val trackName: String,
    val title: String = trackName.replace(Regex("[_-]+"), " ").replaceFirstChar { it.uppercase() },
    val durationMinutes: Int? = null,
    val audioUrl: String? = null,
    val midiUrl: String? = null,
    val midiSizeBytes: Int? = null,
    @kotlinx.serialization.Transient internal val direct: Boolean = false,
) {
    val group
        get() = title.substringBefore(" (").substringBefore(" - ")

    val length
        get() = durationMinutes?.let { "$it min" } ?: "Play"
}

@Serializable
data class Release(
    val version: String,
    val downloadUrl: String? = null,
    val isCurrent: Boolean = false,
)

@Serializable
data class Catalog(
    val freeTracks: List<Track> = emptyList(),
    val firmware: List<Release> = emptyList(),
) {
    val groups by lazy {
        freeTracks.sortedWith(compareBy({ it.group.lowercase() }, { it.durationMinutes })).groupBy {
            it.group
        }
    }

    fun match(filename: String, size: Int): Track? {
        val stem = filename.substringBeforeLast('.').replace(Regex("""\s*\(\d+\)$"""), "")
        return freeTracks.firstOrNull {
            (it.trackName.equals(stem, true) || "${it.trackName}m1".equals(stem, true)) &&
                (it.midiSizeBytes == null || it.midiSizeBytes == size)
        }
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun parse(text: String?) =
            if (text.isNullOrBlank()) Catalog() else json.decodeFromString<Catalog>(text)
    }
}

fun trackName(input: String) =
    input
        .replace(Regex("(?i)\\.mid$"), "")
        .replace(Regex("[^a-zA-Z0-9-]+"), "_")
        .trim('_')
        .take(36)
        .ifEmpty { "custom_track" }

fun clock(milliseconds: Long): String {
    val seconds = milliseconds / 1000
    return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
}

enum class Tone(val label: String) {
    Sine("Sine wave"),
    Ramp("Ramp"),
    Low("Low tone"),
    High("High tone");

    fun track(value: Int) =
        when (this) {
            Sine -> Track("testSin$value", "Sine · $value Hz", direct = true)
            Ramp -> Track("testRamp$value", "Ramp · $value", direct = true)
            Low -> Track("lowtone.wav", label, direct = true)
            High -> Track("hightone.wav", label, direct = true)
        }
}
