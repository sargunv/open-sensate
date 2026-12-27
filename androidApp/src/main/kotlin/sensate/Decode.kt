package sensate

import android.content.Context
import android.media.*
import android.net.Uri
import java.nio.ByteOrder
import kotlinx.coroutines.*

/** Decode one codec buffer at a time. Only 4 kHz mono samples survive the downmix. */
suspend fun Context.decode(uri: Uri): Analysis =
    withContext(Dispatchers.Default) {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(this@decode, uri, null)
            val index =
                (0 until extractor.trackCount).firstOrNull {
                    extractor
                        .getTrackFormat(it)
                        .getString(MediaFormat.KEY_MIME)
                        ?.startsWith("audio/") == true
                } ?: error("No audio stream found.")
            extractor.selectTrack(index)
            val format = extractor.getTrackFormat(index)
            val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            try {
                decoder.configure(format, null, null, 0)
                decoder.start()
                analyze(decoder.samples(extractor))
            } finally {
                decoder.release()
            }
        } finally {
            extractor.release()
        }
    }

private suspend fun MediaCodec.samples(extractor: MediaExtractor): FloatArray {
    var samples = FloatArray(60000)
    var count = 0
    var sum = 0.0
    var values = 0
    var phase = 0
    var eof = false
    val info = MediaCodec.BufferInfo()
    while (true) {
        currentCoroutineContext().ensureActive()
        if (!eof) {
            val input = dequeueInputBuffer(10000)
            if (input >= 0) {
                val size = extractor.readSampleData(getInputBuffer(input)!!, 0)
                eof = size < 0
                if (eof) queueInputBuffer(input, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                else {
                    queueInputBuffer(input, 0, size, extractor.sampleTime, 0)
                    extractor.advance()
                }
            }
        }
        val output = dequeueOutputBuffer(info, 10000)
        if (output < 0) continue
        try {
            val data = getOutputBuffer(output)!!.order(ByteOrder.nativeOrder())
            val format = getOutputFormat(output)
            val channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            val hz = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            val encoding =
                if (format.containsKey(MediaFormat.KEY_PCM_ENCODING))
                    format.getInteger(MediaFormat.KEY_PCM_ENCODING)
                else AudioFormat.ENCODING_PCM_16BIT
            require(
                encoding == AudioFormat.ENCODING_PCM_16BIT ||
                    encoding == AudioFormat.ENCODING_PCM_FLOAT
            ) {
                "Unsupported audio sample format."
            }
            while (data.hasRemaining()) {
                repeat(channels) {
                    sum +=
                        if (encoding == AudioFormat.ENCODING_PCM_FLOAT) data.float.toDouble()
                        else data.short / 32768.0
                    values++
                }
                phase += sampleRate
                if (phase >= hz) {
                    if (count == samples.size) samples = samples.copyOf(count * 2)
                    samples[count++] = (sum / values).toFloat()
                    values = 0
                    sum = 0.0
                    phase -= hz
                }
            }
        } finally {
            releaseOutputBuffer(output, false)
        }
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
    }
    return samples.copyOf(count)
}
