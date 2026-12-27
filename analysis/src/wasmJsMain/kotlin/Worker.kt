@file:OptIn(kotlin.js.ExperimentalWasmJsInterop::class)

import sensate.analyze

private fun receive(callback: (JsAny, Int) -> Unit): Unit =
    js("self.onmessage = event => callback(event.data, event.data.length)")

private fun sample(data: JsAny, index: Int): Float = js("data[index]")

private fun post(result: String): Unit = js("self.postMessage(result)")

fun main() {
    receive { data, count ->
        try {
            post(analyze(FloatArray(count) { sample(data, it) }).encode())
        } catch (e: Exception) {
            post(e.message ?: "Could not analyze this recording.")
        }
    }
    // Wasm instantiation is asynchronous. Don't send PCM until the handler exists.
    post("ready")
}
