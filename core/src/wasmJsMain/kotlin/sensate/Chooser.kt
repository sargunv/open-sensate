package sensate

import com.juul.kable.Options
import com.juul.kable.requestPeripheral

suspend fun chooseDevice(): Link? =
    requestPeripheral(
            Options {
                filters { sensateNames() }
                optionalServices = listOf(service)
            }
        )
        ?.let { Link(it, browser = true) }
