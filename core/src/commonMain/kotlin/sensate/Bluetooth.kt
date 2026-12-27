package sensate

import com.juul.kable.*
import kotlin.uuid.Uuid
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

internal val service = Uuid.parse("00001813-0000-1000-8000-00805f9b30fb")

internal fun FiltersBuilder.sensateNames() {
    match { name = Filter.Name.Prefix("BioSelf") }
    match { name = Filter.Name.Prefix("Sensate") }
}

class Nearby internal constructor(val name: String, internal val open: () -> Link)

class Link
internal constructor(internal val peripheral: Peripheral, internal val browser: Boolean = false)

internal fun nearby(configure: PeripheralBuilder.() -> Unit): Flow<Nearby> = Scanner {
    filters { sensateNames() }
}
    .advertisements
    .map { ad ->
        Nearby(ad.name ?: "Sensate") { Link(Peripheral(ad, configure)) }
    }
    .distinctUntilChangedBy { it.name }

private class Connection(val peripheral: Peripheral, override val writeLimit: Int?) : Gatt {
    private val characteristics =
        Port.entries.associateWith {
            characteristicOf(service, Uuid.parse("0000${it.id}-0000-1000-8000-00805f9b34fb"))
        }
    private val replies = MutableSharedFlow<Pair<Port, ByteArray>>()

    suspend fun subscribe(scope: CoroutineScope) {
        for ((port, characteristic) in characteristics) {
            val ready = CompletableDeferred<Unit>()
            scope.launch {
                peripheral
                    .observe(characteristic) { ready.complete(Unit) }
                    .collect { replies.emit(port to it) }
            }
            ready.await()
        }
    }

    override suspend fun read(port: Port) = peripheral.read(characteristics.getValue(port))

    override suspend fun exchange(port: Port, bytes: ByteArray, accepts: (ByteArray) -> Boolean) =
        coroutineScope {
            // Install the waiter before writing. An ATT write response isn't the command reply.
            val reply =
                async(start = CoroutineStart.UNDISPATCHED) {
                    replies.first { (key, data) -> key == port && accepts(data) }.second
                }
            peripheral.write(characteristics.getValue(port), bytes, WriteType.WithResponse)
            reply.await()
        }
}

@OptIn(ExperimentalKableApi::class)
internal suspend fun Link.useConnection(block: suspend (Gatt, String) -> Unit) {
    try {
        coroutineScope {
            val gatt =
                withTimeoutOrNull(20000) {
                    peripheral.connect()
                    // Web Bluetooth exposes no negotiated MTU. Kable reports a placeholder there.
                    val limit =
                        if (browser) null
                        else peripheral.maximumWriteValueLengthForType(WriteType.WithResponse)
                    Connection(peripheral, limit).also { it.subscribe(this@coroutineScope) }
                } ?: error("Couldn't connect. Wake your Sensate and try again.")
            launch {
                peripheral.state.first { it is State.Disconnected }
                error("Sensate disconnected.")
            }
            block(gatt, peripheral.name ?: "Sensate")
        }
    } finally {
        peripheral.close()
    }
}
