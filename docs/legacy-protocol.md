# Legacy Sensate Protocol for V1, V2.3, and V2.4

Derived from static inspection of the Android companion app
`com.bioself.sensatepebble` v1.9.9.4 and legacy firmware packages
`nordic_2.1.1.15.zip`, `nordic_2.4.0.0.zip`, and `ST_1.1.7.bin`. None of the
details below have been tested on legacy hardware.

## Hardware architecture

Older Sensate revisions paired two microcontrollers:

- A Nordic nRF52 handled BLE. Its firmware was packaged as standard
  [Nordic Secure DFU](https://docs.nordicsemi.com/bundle/sdk_nrf5_v17.1.0/page/lib_dfu_transport_ble.html)
  zips containing `sensate_nrf52.bin`, `.dat`, and `manifest.json`, advertising
  `BioSelf %02X%02X` with GATT labels `Sensate Input` and `Sensate Output`.
- An STM32 running `ST_1.1.7.bin`, a roughly 141 KB ARM Thumb-2 image, handled
  audio and vibration synthesis and playback.

## GATT profile and hardware detection

- Write characteristic `SENSATE_STREAM_IN`:
  `0000fff1-0000-1000-8000-00805f9b34fb`
- Notify characteristic `SENSATE_STREAM_OUT`:
  `0000fff2-0000-1000-8000-00805f9b34fb`
- Standard Device Information Service `180A`: `2A25` holds the serial number,
  `2A26` holds the firmware revision, and `2A27` holds the hardware revision.
  The Android app treats a `ReleaseV2.` prefix as V2.3, a string containing
  `2.4` as V2.4, and anything else as V1.

## Protocol differences from V2.9

All commands are multiplexed over `fff1` for writes and `fff2` for notifications
instead of separate `2a55`–`2a5b` characteristics:

- Track names written with `C0`, `B2`, `B4`, and `B5` are NUL-terminated as
  `<opcode> <name:ascii> 00`.
- Intensity uses `C9 <level:u8>` with a maximum of 60 on V2.3 and V2.4, and
  `C5 <level:u8>` on V1.
- `C1` takes a big-endian 16-bit start offset: `C1 <off_hi> <off_lo> 00 00` on
  V2.3 and V2.4, or `C1 <off_hi> <off_lo>` on V1. Resuming from a non-zero
  offset uses `C5`.
- Track listing via `C7` streams one notification per track as
  `<byte0> <name:ascii>` and ends with a notification whose first byte is `E5`.

### 16-byte block file transfer

| Operation      | Write on `fff1`                             | Notes                                |
| :------------- | :------------------------------------------ | :----------------------------------- |
| Start transfer | `B0 <last_block_idx:u24 LE>`                | 16-byte blocks, `ceil(len / 16) - 1` |
| Write block    | `B1 <block_idx:u24 LE> <data:bytes[1..16]>` | Sequential 16-byte chunks            |
| Set filename   | `B2 <name:ascii> 00`                        | NUL-terminated                       |
| Set version    | `B3 <version:u16 LE>`                       | 2-byte little-endian version         |

Error codes returned in `EC <cmd> <code>`:

| Code | Meaning                          |
| :--- | :------------------------------- |
| `00` | Success                          |
| `EF` | Missing start command `B0`       |
| `F0` | Block index exceeds declared max |
| `FA` | Out-of-sequence block            |
| `FC` | Filesystem mount failed          |
| `FD` | File open failed                 |
| `FF` | Delete failed                    |

## Legacy MIDI format

The V2.4 reference asset bundled in the Android app, `besensate10_24.mid`, uses
[Standard MIDI File](https://midi.org/specs) Format 0 with channels 1–6 mapped
to individual instruments, unlike V2.9's mandatory Format 1 with per-track
`instrument_name` meta events.
