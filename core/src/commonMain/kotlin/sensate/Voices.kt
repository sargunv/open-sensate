package sensate

internal data class Voice(val name: String, val base: Int, val seconds: Double, val velocity: Int)

internal val voicesByName =
    listOf(
            Voice("Sine Ten Seconds Low", 36, 10.0, 98),
            Voice("Sine Sub Bass", 48, 10.0, 98),
            Voice("Sine Ten Seconds", 48, 10.0, 98),
            Voice("Sine Wave", 36, 6.0, 98),
            Voice("Morphed Sines", 36, 8.0, 110),
            Voice("Throbbing Bass", 36, 8.0, 98),
            Voice("PWM Hard Bass", 36, 9.0, 98),
            Voice("Fat Jupi AmbiFall", 36, 6.0, 110),
            Voice("FM Puls Bass", 36, 8.0, 127),
            Voice("Wobble Buzz Bass", 36, 7.0, 122),
            Voice("Deep Sub Bass", 36, 6.0, 98),
            Voice("Alchemists Wavetable", 36, 7.0, 127),
            Voice("Siren", 36, 5.0, 111),
            Voice("Tau Hollow Bass", 36, 6.5, 98),
            Voice("Operator Two", 36, 6.0, 115),
            Voice("Amped Peak", 36, 6.0, 127),
            Voice("Deep Atmospheric", 36, 4.5, 127),
            Voice("Torn Up Wobble Bass", 36, 7.0, 127),
            Voice("Thoughts In Reverse", 24, 5.5, 127),
            Voice("Sidechain Ostinato", 36, 5.0, 110),
            Voice("Upright Studio Bass", 36, 4.5, 127),
        )
        .associateBy(Voice::name)

enum class Texture(vararg val palette: String) {
    Drone("Sine Ten Seconds Low"),
    Smooth(
        "Sine Ten Seconds Low",
        "Sine Sub Bass",
        "Sine Ten Seconds",
        "Sine Wave",
        "Morphed Sines",
    ),
    Sculpted(
        "Sine Ten Seconds Low",
        "Sine Sub Bass",
        "Throbbing Bass",
        "PWM Hard Bass",
        "Fat Jupi AmbiFall",
        "FM Puls Bass",
        "Wobble Buzz Bass",
        "Sine Wave",
    ),
}
