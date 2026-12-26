package sensate

fun Sensate.scan() = scan { onServicesDiscovered { requestMtu(517) } }
