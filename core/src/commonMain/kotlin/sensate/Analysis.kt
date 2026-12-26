package sensate

import kotlin.math.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

private const val size = 4096
private const val hop = 1000
const val sampleRate = 4000

@Serializable
class Analysis(
    val duration: Double,
    val start: Double,
    val end: Double,
    val root: Int?,
    internal val harmony: IntArray,
    internal val bass: DoubleArray,
) {
    fun encode() = Json.encodeToString(this)

    companion object {
        fun decode(json: String) = Json.decodeFromString<Analysis>(json)
    }
}

internal fun hann(n: Int) = DoubleArray(n) { 0.5 * (1 - cos(2 * PI * it / (n - 1))) }

private val window = hann(size)
private val cosine = DoubleArray(size / 2) { cos(-2 * PI * it / size) }
private val sine = DoubleArray(size / 2) { sin(-2 * PI * it / size) }

// Iterative radix-2 FFT. Reuse both arrays across the overlapping, centred windows.
private fun fft(real: DoubleArray, imag: DoubleArray) {
    var reversed = 0
    for (i in 1 until size) {
        var bit = size / 2
        while (reversed and bit != 0) {
            reversed = reversed xor bit
            bit = bit shr 1
        }
        reversed = reversed xor bit
        if (i < reversed) {
            val tmp = real[i]
            real[i] = real[reversed]
            real[reversed] = tmp
        }
    }
    var width = 2
    while (width <= size) {
        val half = width / 2
        for (start in 0 until size step width) {
            for (j in 0 until half) {
                val a = start + j
                val b = a + half
                val k = j * (size / width)
                val x = real[b] * cosine[k] - imag[b] * sine[k]
                val y = real[b] * sine[k] + imag[b] * cosine[k]
                real[b] = real[a] - x
                imag[b] = imag[a] - y
                real[a] += x
                imag[a] += y
            }
        }
        width *= 2
    }
}

internal fun DoubleArray.percentile(p: Double) = sortedArray()[((size - 1) * p).toInt()]

/** Mono 4 kHz PCM. Only the compact analysis crosses back from the browser worker. */
fun analyze(samples: FloatArray): Analysis {
    require(samples.size >= sampleRate) { "Choose at least one second of audio." }
    val frames = samples.size / hop + 1
    val duration = samples.size.toDouble() / sampleRate
    val total = DoubleArray(frames)
    val bass = DoubleArray(frames)
    val scores = Array(frames) { DoubleArray(12) }
    val real = DoubleArray(size)
    val imag = DoubleArray(size)
    val pitch = IntArray(size / 2)
    val weight = DoubleArray(size / 2)
    for (bin in 1 until size / 2) {
        val hz = bin * sampleRate.toDouble() / size
        if (hz in 40.0..800.0) {
            pitch[bin] = (69 + 12 * log2(hz / 440)).roundToInt() % 12
            weight[bin] = min(1.0, (250 / hz).pow(1.5))
        }
    }
    val chroma = DoubleArray(12)
    for (frame in scores.indices) {
        val offset = frame * hop - size / 2
        for (i in real.indices) real[i] = (samples.getOrNull(offset + i) ?: 0f) * window[i]
        imag.fill(0.0)
        fft(real, imag)
        chroma.fill(0.0)
        for (bin in 26..1843) { // 25–1800 Hz
            val power = real[bin] * real[bin] + imag[bin] * imag[bin]
            total[frame] += power
            if (bin <= 256) bass[frame] += power
            chroma[pitch[bin]] += power * weight[bin]
        }
        total[frame] = sqrt(total[frame])
        bass[frame] = sqrt(bass[frame])
        val sum = chroma.sum() + 1e-12
        for (k in chroma.indices) chroma[k] = ln1p(chroma[k] * 15 / sum)
        // Compare both major and minor templates for each root.
        val norm = (sqrt(chroma.sumOf { it * it }) + 1e-12) * sqrt(1 + 0.6 * 0.6 + 0.75 * 0.75)
        for (k in chroma.indices) {
            val third = max(chroma[(k + 3) % 12], chroma[(k + 4) % 12])
            scores[frame][k] = (chroma[k] + 0.6 * third + 0.75 * chroma[(k + 7) % 12]) / norm
        }
    }

    val threshold = total.percentile(0.95) * 10.0.pow(-35.0 / 20)
    val start =
        max(0.5, total.indexOfFirst { it > threshold } * 0.25).coerceAtMost(max(0.0, duration - 10))
    val last = total.indexOfLast { it > threshold }.let { if (it < 0) duration else it * 0.25 }
    val end = max(start + min(5.0, duration - start), min(last, max(start + 1, duration - 2)))
    val active = ceil(start * 4).toInt()..floor(end * 4).toInt()
    val means = DoubleArray(12) { k -> active.sumOf { scores[it][k] } / active.count() }
    val root =
        means.indices.maxBy { means[it] }.takeIf { means[it] - means.percentile(0.5) >= 0.08 }
    return Analysis(duration, start, end, root, trackRoots(scores), bass)
}

// Viterbi backtrace with a uniform penalty for changing root.
private fun trackRoots(scores: Array<DoubleArray>): IntArray {
    val previous = Array(scores.size) { IntArray(12) }
    for (t in 1 until scores.size) {
        val last = scores[t - 1]
        val best = last.indices.maxBy { last[it] }
        for (k in last.indices) {
            val stay = last[k] >= last[best] - 4.0
            previous[t][k] = if (stay) k else best
            scores[t][k] += if (stay) last[k] else last[best] - 4.0
        }
    }
    val result = IntArray(scores.size)
    result[result.lastIndex] = scores.last().indices.maxBy { scores.last()[it] }
    for (t in result.lastIndex downTo 1) result[t - 1] = previous[t][result[t]]
    return result
}
