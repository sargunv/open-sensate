# Sensate V2.9 Firmware, Hardware & OTA Reference

Technical internals of **Sensate V2.9** (`sensatefw`), derived from static analysis of firmware images `29_0.4.31.bin` through `29_0.4.43.bin` (`Static (FW)`) and cross-checked against `HW 2.9.10` / `FW 0.4.40` (`Verified (HW)`).

---

## 1. Platform & Custom-Firmware Feasibility

- **SoC:** Espressif **ESP32-S3** (`chip_id = 0x0009`, dual-core Xtensa LX7).
- **SDK / RTOS:** **ESP-IDF** (`v5.2-dev` on `0.4.31`–`0.4.40`, `v5.3.2` on `0.4.41`–`0.4.43`) on FreeRTOS.
- **Wireless:** **Bluedroid** in BLE-only mode (WiFi is compiled out / stubbed in `sfw_wifi`).
- **Secure Boot v2 & Flash Encryption:**
  - Every `29_*.bin` image includes a 4096-byte **ESP32 Secure Boot v2** signature block appended after the ESP-IDF checksum/SHA-256 footer, and firmware boot logs distinguish `DISABLED`, `DEVELOPMENT`, and `RELEASE` security modes.
  - **Impact on custom firmware:** Retail V2.9 units fused in `RELEASE` mode verify Secure Boot v2 signatures in the bootloader and reject unsigned or modified images sent over BLE OTA (`2a55`/`2a56`). Third-party firmware cannot be flashed onto locked retail units via OTA.
  - **What works freely:** Open-source BLE clients have full offline control on stock retail units (playback, custom `.mid` uploads, direct sine tones, RGB LED, battery telemetry), and the hardware/storage details below support implementing protocol-compatible firmware on unlocked ESP32-S3 hardware.

---

## 2. Firmware Version History (V2.9)

| Version | Build Date | Image Size | ESP-IDF | Notable Changes |
| :--- | :--- | ---: | :--- | :--- |
| `0.4.31` | Aug 16 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | Baseline V2.9 firmware. Monophonic MIDI with overlap-trimming ("polyphony compensation"); direct writes to `.mid` without quarantine. |
| `0.4.37` | Sep 19 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | Added `.qrn` upload quarantine + boot-time orphan cleanup; MTU payload checks on `ListTracks`; wakeup-reason & brownout logging; watchdog-wrapped init stages. |
| `0.4.38` | Sep 20 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | Added battery state-transition logging. |
| `0.4.40` | Oct 11 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | **Major MIDI engine rewrite:** multi-slot polyphonic WAV mixing + streaming in-memory event window; external flash wakeup retry on boot; raw ADC counts in battery logs. |
| `0.4.41` | Dec 26 2024 | 1,118,208 B | `v5.3.2-dirty` | Upgraded ESP-IDF to `v5.3.2` and updated `esp_littlefs`. |
| `0.4.42` | Apr 8 2026 | 1,118,208 B | `v5.3.2-dirty` | **BLE advertising name changed from `BioSelf %02X%02X` to `Sensate %02X%02X`**; dynamic BLE idle timeout (`default * 2.5`); MIDI note-off/envelope refactor. |
| `0.4.43` | Jun 15 2026 | 1,118,208 B | `v5.3.2-dirty` | Automatic playback stop/clear before deleting a track (`sfw_midi_clear`, stop-cleanup timeout); `Full charge without usb on` battery warning; eFuse-gated log level (`DEBUG` vs `NONE`). |

**Client compatibility across `0.4.40` → `0.4.43`:** All BLE GATT UUIDs and opcode tables (`2a55`–`2a5b`) are unchanged. Clients only need to handle two behavioral shifts: matching both `BioSelf ` and `Sensate ` prefixes (`0.4.42+`), and unloading an active track before `0xB5` delete on firmware `< 0.4.43`.

---

## 3. Boot Sequence & FreeRTOS Tasks

`main_init` initializes subsystems sequentially (each guarded by a task watchdog):

1. **`pwrctl`** — Power rails, wakeup GPIOs (`switch_det`, `charge_det`, `imu_int1/2`), battery ADC.
2. **`led`** — RMT WS2812/SK6812 RGB LED driver (`ledtask`) and 5V boost rail enable.
3. **`NVS`** — ESP-IDF NVS (with HMAC NVS encryption support); persists namespace `BLEPlayback` keys `File`, `Gain`, `Attn`.
4. **`BLE` (stage 1)** — BT controller + Bluedroid init, local MTU, GAP device name.
5. **`Flash` (`extstorage`)** — External QSPI NOR flash init (with wakeup retry) and LittleFS mount at `/extflash`.
6. **`Monitor`** — Button (`btntask`), battery (`Monitor[batt]`), deep-sleep/inactivity (`Monitor[deepsleep]`), memory (`Monitor[memcheck]`).
7. **`pcmamp`** — I2S TX channel init (8000 Hz, 16-bit mono).
8. **`amp`** — Amplifier GPIO enable + ping-pong DMA feeder tasks (`ampbufld`, `ampbufch`).
9. **`MIDI`** — Loads `/extflash/orchestra/info.bin`, starts `miditask` and `mbuftask` (plus transient `pbmidildr` for background track loading).
10. **`BLE` (stage 2)** — Registers the 7 GATT characteristics, sweeps orphaned `/extflash/midi/*.qrn` files, restores NVS `File`/`Gain`/`Attn`, and starts advertising.

---

## 4. Hardware & GPIO Pinout (`Static (FW)`)

Recovered from peripheral init structs in `29_0.4.40.bin`:

| Subsystem | Peripheral / Bus | ESP32-S3 GPIOs | Configuration |
| :--- | :--- | :--- | :--- |
| **External Flash** | SPI (`SPI3_HOST` / host `2`) | `MOSI=35`, `MISO=37`, `SCLK=36`, `CS=34`, `WP=38`, `HD=33` | Quad-I/O (`SPI_FLASH_QIO`), **40 MHz**, external partition `"extstorage"`, LittleFS at `/extflash`. |
| **Audio DAC / Amp** | I2S0 TX (standard mode) | `DOUT=10`, `BCLK=11`, `WS/LRCLK=12`, `MCLK=unused (-1)` | **8000 Hz**, **16-bit**, mono (`slot_mode=1`), `mclk_multiple=256`. |
| **Amp Enable** | GPIO Output | `GPIO 13` | Amplifier enable/shutdown (`amp_gpio`). Volume (`Gain`/`Attn`) is scaled in software into 2048 B ping-pong DMA buffers. |
| **RGB LED** | RMT TX | `GPIO 6` | Addressable **WS2812B / SK6812**. RMT clock **10 MHz** (`0.1 µs`/tick): bit-0 = `0.3 µs H / 0.9 µs L`, bit-1 = `0.9 µs H / 0.3 µs L`, reset = `50 µs`. |
| **Power Outputs** | GPIO Output | `GPIO 3`, `GPIO 5`, `GPIO 9` | `GPIO 3` enables the 5V rail (`Turn on 5v line`); `GPIO 5` / `GPIO 9` control power latch/cutoff (`GPIO 9` driven low at init). |
| **Button & USB Detect** | GPIO Input (pull-up, any edge) | `GPIO 18`, `GPIO 21` | `switch_det` (button short/long press) and `charge_det` (USB VBUS present); configured as deep-sleep wakeup sources. |
| **IMU Interrupts** | GPIO Input (falling edge) | `GPIO 1`, `GPIO 2` | `imu_int1` and `imu_int2`; configured as deep-sleep wakeup sources. |
| **I2C Bus** | I2C (`HALI2C`) | `GPIO 7`, `GPIO 8` | Held high via RTC GPIO hold during deep sleep (`pwrctl`). |
| **Battery ADC** | ADC1 Oneshot | `GPIO 4` (`ADC1_CH3`) | Raw ADC → millivolts & `%`; drives `low`, `critical`, `very low` (deep sleep / hardware cutoff), and brownout handling. |
| **Factory USB Console** | USB Serial/JTAG | Native USB (`GPIO 19`/`20`) | `vfs_usb_serial_jtag` + `linenoise` CLI (`usbcontrol` / `usbfsimg`); eFuse-controllable and auth-gated on `DEVCONTROL`. |

---

## 5. External Flash Storage & Device Identifiers (`Static (FW)`)

```text
/extflash/
├── orchestra/
│   ├── info.bin          # Instrument bank index ("oasd" magic)
│   └── <samples>.wav     # Mono PCM .wav files per instrument & note
└── midi/
    ├── <track>.mid       # Committed MIDI tracks (returned by 0xC7)
    ├── <track>.txt       # Stored u16 LE version sidecar (0xB3 / 0xB4)
    └── <track>.qrn       # Quarantined in-progress upload (renamed to .mid on 0xB6)
```

- **Upload quarantine:** `0xB0` opens `<name>.qrn` and writes `<name>.txt`; `0xB7` computes SHA-256 via hardware `esp_sha` / PSA Crypto; final `0xB6` renames `.qrn` → `.mid`. Orphaned `.qrn` + `.txt` files from interrupted transfers are deleted at boot.
- **Why dots hide tracks from `0xC7`:** `list_tracks` scans `/extflash/midi` and rejects entries whose extension from the first `.` does not equal `.mid` (`Ignoring file (not a MIDI)`).
- **Serial ID (`0xDA`):** 60-character lowercase ASCII hex string derived from internal flash unique ID, external SPI flash unique ID, and BLE MAC (falls back to `"0123456789..."` on error).

---

## 6. Official OTA Updates & Firebase Distribution

Because retail V2.9 devices require Secure Boot v2–signed images, an open-source companion app that offers firmware updates must fetch official signed binaries and flash them over BLE OTA.

### 6.1 Fetching Official Images from Firebase (`Static (APK)`)

The Sensate Android app (`com.bioself.sensatepebble`) reads release metadata from Firestore and downloads binaries from Firebase Storage:

- **Firebase Project ID:** `sensate-96d0d`
- **Cloud Storage Bucket:** `sensate-96d0d.appspot.com`
- **Authentication:** Standard Firebase **Anonymous Auth** using the app's public `google_api_key` from `res/values/strings.xml`:
  ```text
  POST https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=<google_api_key>
  Content-Type: application/json

  {"returnSecureToken": true}
  ```
  Pass the returned `idToken` as `Authorization: Bearer <idToken>` on subsequent Firestore and Storage requests.

- **Firestore collections** (`GET https://firestore.googleapis.com/v1/projects/sensate-96d0d/databases/(default)/documents/<collection>?pageSize=100`):

| Firestore Collection | Hardware Revision Match (`0xD2` / `0x2A27`) | Image Format |
| :--- | :--- | :--- |
| `stOADImage` | Starts with `"ReleaseV2."` (V2.3) | STM32 OAD binary (`.bin`) |
| `nordicOADImage` | Contains `"2.4"` (V2.4) | Nordic nRF52 Secure DFU package (`.zip`) |
| `TwoNineFirmwareImage` | Contains `"2.9"` (V2.9) | Signed ESP32-S3 ESP-IDF image (`.bin`) |

- **Document fields:** `versionId` (string, e.g. `"0.4.43"`), `isCurrent` (boolean), `imageURL` (`gs://sensate-96d0d.appspot.com/<object_path>`).
- **Binary download:** Strip `gs://<bucket>/`, URL-encode `<object_path>` (including `/`), and fetch:
  ```text
  GET https://firebasestorage.googleapis.com/v0/b/sensate-96d0d.appspot.com/o/<url_encoded_object_path>?alt=media
  Authorization: Bearer <idToken>
  ```

> [!NOTE]
> Even though Firebase client `google_api_key` values are public project identifiers by design, avoid committing raw `AIzaSy...` strings to public repositories so GitHub Secret Scanning does not flag them.

### 6.2 BLE OTA Flashing Protocol (`2a55`, `2a56`) — `Static (APK)` + `Static (FW)`

> [!CAUTION]
> Untested on live hardware. Do not send `0xD5`, `0xD6`, or `0xD8` unless flashing a verified, signed image for your hardware revision.

| Step | Characteristic | Write | Expected Notification |
| :--- | :---: | :--- | :--- |
| 1. OTA reset | `2a55` | `D6` | Starts with `EC` |
| 2. OTA init | `2a55` | `D5 <fw_len:u32 LE> <block_size:u16 LE>` (`block_size = 500`) | Ends with `D5` |
| 3. Stream chunks | `2a56` | `500` raw bytes/chunk (final chunk zero-padded to 500 B), ~20 ms pacing | Starts with `EC` |
| 4. Apply image | `2a55` | `D8` | Starts with `EC` |
| 5. Reboot | `2a55` | `D9` | *(device schedules reboot)* |

---

## 7. Open Questions

- **External flash size:** Exact capacity of the SPI NOR flash chip mounted at `/extflash` (not exposed over BLE).
