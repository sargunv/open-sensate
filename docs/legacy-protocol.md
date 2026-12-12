# Legacy Sensate Protocol (V1 / V2.3 / V2.4)

> [!NOTE]
> **Verification status:** `Static (APK)` + `Static (FW)` only. None of the details below have been tested on legacy hardware.

## 1. Hardware Architecture

Unlike V2.9 (single ESP32-S3), legacy Sensate generations used a **two-MCU architecture**:
- **Nordic nRF52** (`nordic_2.1.1.15.zip`, `nordic_2.4.0.0.zip` — standard Nordic Secure DFU packages with `sensate_nrf52.bin`, `.dat`, and `manifest.json`): handles BLE advertising (`BioSelf %02X%02X`, GATT labels `Sensate Input` / `Sensate Output`).
- **STM32** (`ST_1.1.7.bin`, ~141 KB ARM Thumb-2 image): handles audio/vibration synthesis and playback.

---

## 2. GATT Profile & Hardware Detection

- **Stream Write characteristic (`SENSATE_STREAM_IN`):** `0000fff1-0000-1000-8000-00805f9b34fb`
- **Stream Notify characteristic (`SENSATE_STREAM_OUT`):** `0000fff2-0000-1000-8000-00805f9b34fb`
- **Standard Device Information Service (`0x180A`) reads:**
  - `0x2A25` — Serial Number
  - `0x2A26` — Firmware Revision
  - `0x2A27` — Hardware Revision (`"ReleaseV2."` prefix → V2.3; contains `"2.4"` → V2.4; otherwise → V1)

---

## 3. Wire Protocol Differences vs. V2.9

All commands are multiplexed over `0000fff1` (write) and `0000fff2` (notify) instead of separate `2a55`–`2a5b` characteristics:

- **Null-terminated filenames:** Track names written with `0xC0`, `0xB2`, `0xB4`, and `0xB5` are **NUL-terminated** (`<opcode> <name:ascii> 00`).
- **Intensity range:**
  - V2.3 / V2.4: `C9 <level:u8>` with max `60`.
  - V1: `C5 <level:u8>`.
- **Playback start & resume:**
  - `C1` accepts a big-endian 16-bit start offset: `C1 <off_hi> <off_lo> 00 00` on V2.3/V2.4 (`C1 <off_hi> <off_lo>` on V1).
  - Resuming from a non-zero offset uses `C5`.
- **Track listing (`C7`):** Streams one notification per track (`<byte0> <name:ascii>`), terminated by a notification whose first byte is `0xE5`.

### File Transfer (16-Byte Block Framing)

| Operation | Write (`0000fff1`) | Notes |
| :--- | :--- | :--- |
| Start transfer | `B0 <last_block_idx:u24 LE>` | `block_size = 16` bytes (`last_block_idx = ceil(len / 16) - 1`) |
| Write block | `B1 <block_idx:u24 LE> <data:bytes[1..16]>` | Sequential 16-byte chunks |
| Set filename | `B2 <name:ascii> 00` | NUL-terminated |
| Set version | `B3 <version:u16 LE>` | 2-byte LE version |

**Error codes returned in `EC <cmd> <code>`:**

| Code | Meaning |
| :---: | :--- |
| `0x00` | Success |
| `0xEF` | Missing start command (`0xB0`) |
| `0xF0` | Block index exceeds declared max |
| `0xFA` | Out-of-sequence block |
| `0xFC` | Filesystem mount failed |
| `0xFD` | File open failed |
| `0xFF` | Delete failed |

---

## 4. Legacy MIDI Format

The V2.4 reference asset bundled in the Android app (`besensate10_24.mid`) uses **SMF Format 0 (`type = 0`)** with MIDI channels `1..6` mapped to individual instruments (unlike V2.9's mandatory SMF Format 1 with per-track `instrument_name` meta events).
