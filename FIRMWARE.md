# Sensate V2.9 Firmware & Hardware Reference

> [!NOTE]
> Derived from static inspection of Sensate V2.9 firmware images (`29_0.4.31.bin` through `29_0.4.43.bin`, plus legacy `ST_1.1.7.bin` and `nordic_*.zip`) and live BLE verification against `HW 2.9.10` / `FW 0.4.40`. Intended for developers building open-source BLE clients or re-implementing compatible firmware on unlocked ESP32-S3 hardware.

---

## 1. Platform Overview & Custom-Firmware Feasibility

- **MCU:** **Espressif ESP32-S3** (`chip_id = 0x0009`, dual-core Xtensa LX7).
- **SDK / RTOS:** **ESP-IDF** (`v5.2-dev` on `0.4.31`–`0.4.40`, `v5.3.2` on `0.4.41`–`0.4.43`) running FreeRTOS.
- **Wireless stack:** **Bluedroid** in BLE-only mode (WiFi is compiled out/stubbed in `sfw_wifi` and returns `wifi disabled, cannot connect`).
- **Secure Boot & Flash Encryption:**
  - Every `29_*.bin` image carries a 4096-byte **ESP32 Secure Boot v2** signature block appended after the ESP-IDF image checksum/SHA-256 footer, and firmware boot logs report `Secure Boot (%d), Encryption (enabled %d) Mode RELEASE/DEVELOPMENT/DISABLED`.
  - **What this means for custom firmware:** Retail V2.9 units fused in `RELEASE` mode validate Secure Boot v2 signatures in the bootloader and reject unsigned OTA images sent over `2a55`/`2a56`. You **cannot** flash third-party firmware onto a locked retail unit via BLE OTA.
  - Conversely, **open-source BLE clients** have full offline access to playback, custom MIDI uploads, direct real-time sine synthesis (`testSin<Hz>`), RGB LED control, and battery telemetry on stock retail firmware, and the hardware/software details below allow building **protocol-compatible firmware** on an unlocked ESP32-S3 dev board or custom hardware.

### Legacy Hardware Note (`V1` / `V2.3` / `V2.4`)
Older Sensate hardware used a **two-MCU architecture**:
- **Nordic nRF52** (`nordic_2.1.1.15.zip`, `nordic_2.4.0.0.zip` — standard Nordic DFU packages containing `sensate_nrf52.bin` + `.dat`) handling BLE (`Sensate Input` / `Sensate Output`, advertising `BioSelf %02X%02X`).
- **STM32** (`ST_1.1.7.bin`, ~141 KB ARM Thumb-2 image) handling synthesis/transducer playback.

V2.9 consolidated both MCUs onto a single ESP32-S3 with an external Quad-SPI NOR flash chip.

---

## 2. Firmware Version History (V2.9)

| Version | Build Date | Image Size | ESP-IDF | Key Changes Observed |
| :--- | :--- | ---: | :--- | :--- |
| `0.4.31` | Aug 16 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | Baseline V2.9 firmware. Monophonic MIDI engine with "polyphony compensation" (trimmed overlapping notes). Direct writes to `.mid` without quarantine. |
| `0.4.37` | Sep 19 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | Added `.qrn` upload quarantine + boot-time orphan cleanup; MTU payload size checks on `ListTracks`; detailed wakeup-reason & brownout logging; richer battery telemetry; watchdog-wrapped init stages (`[main_init]`). |
| `0.4.38` | Sep 20 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | Added battery state-transition logging (`Battery state changed from %d to %d`). |
| `0.4.40` | Oct 11 2024 | 1,052,672 B | `v5.2-dev-2756-g2bc1f2f574-dirty` | **Major MIDI engine rewrite:** replaced monophonic compensation with **multi-slot polyphonic WAV mixing** and a **streaming in-memory event window** (`restricted to %ld events in memory`); added external flash power-up retry on boot; added raw ADC counts to battery logs. |
| `0.4.41` | Dec 26 2024 | 1,118,208 B | `v5.3.2-dirty` | Upgraded ESP-IDF to `v5.3.2` and updated `esp_littlefs`. |
| `0.4.42` | Apr 8 2026 | 1,118,208 B | `v5.3.2-dirty` | **BLE advertising name changed from `BioSelf %02X%02X` to `Sensate %02X%02X`** (fallback `Sensate`); dynamic BLE idle sleep timeout (`max_idle = default * 2.5` + activity timestamp reset); MIDI player/envelope refactor (streamlined note-off path, underrun measured in samples). |
| `0.4.43` | Jun 15 2026 | 1,118,208 B | `v5.3.2-dirty` | Clean playback stop/clear before deleting a track (`sfw_midi_clear`, timeout waiting for STOP cleanup); added `Full charge without usb on` battery warning; eFuse-gated log level (`SFW_ESP_LOG_DEBUG` vs `SFW_ESP_LOG_NONE`). |

> [!TIP]
> **Protocol compatibility across versions:** The BLE GATT service UUID (`1813`), characteristic UUIDs (`2a55`–`2a5b`), and opcode dispatch tables on `2a55`, `2a57`, `2a58`, `2a5a`, and `2a5b` are **unchanged between `0.4.40` and `0.4.43`**. The two client-visible changes in newer firmware are:
> 1. **Discovery (`0.4.42+`):** Scanners must match both `BioSelf ` and `Sensate ` local-name prefixes.
> 2. **Deleting the active track (`0.4.43+`):** Older firmware requires selecting another track before `0xB5` delete; `0.4.43` stops and clears playback automatically.

---

## 3. Boot Sequence & FreeRTOS Task Architecture

`main_init` brings up subsystems sequentially (each guarded by a task watchdog):

1. **`pwrctl`** — Power rails, button/USB/IMU wakeup GPIOs, battery ADC.
2. **`led`** — RMT WS2812/SK6812 RGB LED driver (`ledtask`) and 5V rail enable.
3. **`NVS`** — ESP-IDF NVS (with HMAC-based NVS encryption support); persists `BLEPlayback` keys `File`, `Gain`, and `Attn`.
4. **`BLE` (stage 1)** — BT controller + Bluedroid init, local MTU, GAP name (`BioSelf %02X%02X` / `Sensate %02X%02X` using last two bytes of BLE MAC).
5. **`Flash` (`extstorage`)** — External QSPI NOR flash init (with wakeup/retry if unresponsive) and LittleFS mount at `/extflash`.
6. **`Monitor`** — Button task (`btntask`), battery monitor (`Monitor[batt]`), deep-sleep/inactivity manager (`Monitor[deepsleep]`), memory monitor (`Monitor[memcheck]`).
7. **`pcmamp`** — I2S TX channel init (8 kHz, 16-bit mono).
8. **`amp`** — Amplifier GPIO enable + double-buffered DMA feeder tasks (`ampbufld`, `ampbufch`).
9. **`MIDI`** — Loads `/extflash/orchestra/info.bin`, starts `miditask` and `mbuftask` (plus transient `pbmidildr` when loading a track asynchronously).
10. **`BLE` (stage 2)** — Registers the 7 GATT characteristics (`OTA_Control`, `OTA_Data`, `FILE_Control`, `FILE_Data`, `PLAYBACK`, `DEVCONTROL`, `ListTracks`), sweeps orphaned `/extflash/midi/*.qrn` files, restores last `File`/`Gain`/`Attn` from NVS, and starts advertising.

---

## 4. Recovered Hardware & GPIO Pinout (V2.9 ESP32-S3)

Extracted directly from peripheral init structs in `29_0.4.40.bin`:

| Subsystem | Peripheral / Bus | ESP32-S3 GPIOs | Configuration Details |
| :--- | :--- | :--- | :--- |
| **External Flash** | SPI (`SPI3_HOST` / host `2`) | `MOSI=35`, `MISO=37`, `SCLK=36`, `CS=34`, `WP=38`, `HD=33` | Quad-I/O (`SPI_FLASH_QIO`), **40 MHz**, registered as external partition `"extstorage"`, mounted with LittleFS at `/extflash`. |
| **Audio DAC / Amp** | I2S0 TX (standard mode) | `DOUT=10`, `BCLK=11`, `WS/LRCLK=12`, `MCLK=unused (-1)` | **8000 Hz** (`0x1F40`), **16-bit**, mono (`slot_mode=1`), `mclk_multiple=256`. |
| **Amp Enable** | GPIO Output | `GPIO 13` | Amplifier enable/shutdown control (`amp_gpio`). Volume (`Gain`/`Attn`) is applied in software to 16-bit PCM buffers (`2048 B` ping-pong DMA buffers). |
| **RGB LED** | RMT TX | `GPIO 6` | Addressable **WS2812B / SK6812** single-wire RGB LED. RMT clock **10 MHz** (`0.1 µs`/tick): bit-0 = `0.3 µs H / 0.9 µs L`, bit-1 = `0.9 µs H / 0.3 µs L`, reset = `50 µs`. Powered via 5V boost line. |
| **5V Boost / Power Outputs** | GPIO Output | `GPIO 3`, `GPIO 5`, `GPIO 9` | `GPIO 3` controls the 5V rail (`Turn on 5v line` called by LED/amp); `GPIO 5` / `GPIO 9` handle power latch/cutoff & rail control (`GPIO 9` driven low on init). |
| **Button & USB Detect** | GPIO Input (pull-up, any edge) | `GPIO 18`, `GPIO 21` | `switch_det` (power button, short/long press) and `charge_det` (USB VBUS present); both configured as deep-sleep wakeup sources. |
| **IMU Interrupts** | GPIO Input (falling edge) | `GPIO 1`, `GPIO 2` | `imu_int1` and `imu_int2`; configured as deep-sleep wakeup sources (alongside I2C on `GPIO 7`/`8`, held high during deep sleep). |
| **I2C Bus** | I2C (`HALI2C`) | `GPIO 7`, `GPIO 8` | Held high via RTC GPIO hold in deep sleep (`pwrctl`). |
| **Battery ADC** | ADC1 Oneshot | `GPIO 4` (`ADC1_CH3`) | Reads raw ADC → converted to millivolts & `%` (drives `low`, `critical`, `very low` → deep sleep / hardware cutoff, and brownout handling). |
| **USB Console / Debug** | USB Serial/JTAG | Native USB (`GPIO 19`/`20`) | `vfs_usb_serial_jtag` + `linenoise` factory CLI (`usbcontrol` / `usbfsimg`); controllable via eFuse and auth-gated `DEVCONTROL`. |

---

## 5. Audio, MIDI & External Flash Internals (For Re-implementers)

### 5.1 External Flash Filesystem Layout (`/extflash`)
```text
/extflash/
├── orchestra/
│   ├── info.bin          # Instrument bank index ("oasd" magic)
│   └── <samples>.wav     # Mono PCM .wav files per instrument & MIDI note
└── midi/
    ├── <track>.mid       # Active committed MIDI tracks (listed by 0xC7)
    ├── <track>.txt       # Stored u16 LE version sidecar (set by 0xB3, read by 0xB4)
    └── <track>.qrn       # In-progress quarantined upload (renamed to .mid on 0xB6)
```

### 5.2 Orchestra Index (`info.bin`) & WAV Sample Constraints
If writing compatible firmware that reuses Sensate-style MIDI tracks:
- **`info.bin` header:** Starts with 4-byte ASCII magic `"oasd"`, followed by 4-byte metadata parameters (including instrument count), then per-instrument entries mapping each `instrument_name` string (e.g. `"Sine Wave"`, `"Throbbing Bass"`) to `(midi_note -> wav_filename)` pairs.
- **WAV requirements (`midi[instrument]`):** Standard RIFF `WAVE` (`fmt ` + `data` chunks), **uncompressed PCM only**, **mono (1 channel)**, validated sample rate & bits-per-sample. Samples are resampled (interpolated or undersampled) on the fly to the **8000 Hz** I2S output rate and mixed across active polyphonic note slots.

### 5.3 MIDI Parser & Playback Semantics
To stay compatible with both stock firmware and existing Sensate `.mid` files:
- **Container:** Standard MIDI File **Format 1 (`type = 1`)**; Track 0 provides `set_tempo` (`0xFF 0x51`), and each voice track identifies its instrument via Meta `0x04` (`instrument_name`).
- **Supported channel events:** Only `0x80` (Note Off), `0x90` (Note On), and `0xB0` with **CC 7 (Channel Volume)** are processed; other channel messages/CCs fail parsing.
- **Streaming event window (FW `0.4.40+`):** Instead of buffering the whole MIDI file in RAM, `midi[parser]` merges tracks chronologically into a bounded in-memory event queue and refills from `/extflash/midi/<name>.mid` as playback advances.
- **Position reporting (`READ 2a57`):** Tracks elapsed **real-time milliseconds** (`u32 LE`), independent of MIDI BPM, plus state (`1` = stopped, `2` = playing, `3` = paused) and null-terminated active track name.
- **Direct waveform generator:** Handles `testSin<Hz>`, `testRamp<inc>`, `hightone.wav` (500 Hz), and `lowtone.wav` directly in the DMA buffer feeder without opening a MIDI file.

### 5.4 File Transfer & Quarantine State Machine
For anyone implementing the peripheral (firmware) side of `2a58`/`2a59`:
1. `0xB6` resets context; `0xB2 <name>` sets filename; `0xB3 <u16 LE>` sets version; `0xB0` writes `<name>.txt` and opens `/extflash/midi/<name>.qrn`.
2. Writes on `2a59` append raw bytes to `<name>.qrn` and ACK with `EC <first_byte_of_chunk>`.
3. `0xB7` computes SHA-256 (via PSA Crypto / hardware `esp_sha`) over `<name>.qrn` (or `<name>.mid` if not currently uploading) and replies `EF B7 <32-byte digest>`.
4. Final `0xB6` renames `<name>.qrn` → `/extflash/midi/<name>.mid` (removing quarantine). Any leftover `.qrn` files from interrupted transfers are swept at boot.
5. `ListTracks` (`2a5b` `0xC7`) enumerates `/extflash/midi`, filters to `.mid` files (stripping the `.mid` suffix), and returns a null-terminated JSON array across chunked `READ 2a5b` calls sized to the negotiated BLE MTU.

### 5.5 Device Identifiers & LED Modes
- **Serial number (`0xDA`):** 60-character lowercase ASCII hex string derived from internal flash unique ID, external SPI flash unique ID, and BLE MAC (falls back to `"0123456789..."` if unavailable).
- **RGB LED (`0xCB`/`0xCC`):** State is 4 bytes `(R, G, B, mode)` where `mode = 0` is off, `mode = 1` is solid, and `mode > 1` blinks in `ledtask`. Default idle state on boot is dim cyan `(0, 40, 40, 1)`.

---

## 6. Official OTA Firmware Distribution (Firebase)

Because retail V2.9 devices verify ESP32 Secure Boot v2 signatures during OTA, an open-source companion app that wants to offer firmware updates needs the official signed images. The Sensate Android app (`com.bioself.sensatepebble`) distributes firmware metadata and binaries through Google Firebase:

- **Firebase Project ID:** `sensate-96d0d`
- **Cloud Storage Bucket:** `sensate-96d0d.appspot.com`
- **Authentication:** Standard Firebase **Anonymous Auth** (`POST https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=<google_api_key>` with `{"returnSecureToken": true}`), using the app's public Firebase API key from `res/values/strings.xml` (`google_api_key`). The returned `idToken` is passed as `Authorization: Bearer <idToken>` to both Firestore and Firebase Storage requests.

### 6.1 Firestore Collections & Hardware Routing

Firmware releases are indexed in three top-level Firestore collections (`GET https://firestore.googleapis.com/v1/projects/sensate-96d0d/databases/(default)/documents/<collection>?pageSize=100`):

| Firestore Collection | Hardware Revision Match (`0xD2` / `0x2A27`) | Target Platform & Image Format |
| :--- | :--- | :--- |
| `stOADImage` | Starts with `"ReleaseV2."` (V2.3) | STM32 OAD binary (`.bin`) |
| `nordicOADImage` | Contains `"2.4"` (V2.4) | Nordic nRF52 Secure DFU package (`.zip` with `.bin`, `.dat`, `manifest.json`) |
| `TwoNineFirmwareImage` | Contains `"2.9"` (V2.9) | Signed ESP32-S3 ESP-IDF app image (`.bin`) |

### 6.2 Document Fields & Binary Download

Each Firestore document contains release metadata including:
- `versionId` (string) — Firmware version (e.g. `"0.4.43"`).
- `isCurrent` (boolean) — Marks the active production release offered by the companion app.
- `imageURL` (string) — Cloud Storage URI in the form `gs://sensate-96d0d.appspot.com/<object_path>`.

To fetch the raw firmware binary for an `imageURL`, strip the `gs://<bucket>/` prefix, URL-encode `<object_path>` (including `/`), and request it with the anonymous `Bearer` token:

```text
GET https://firebasestorage.googleapis.com/v0/b/sensate-96d0d.appspot.com/o/<url_encoded_object_path>?alt=media
Authorization: Bearer <idToken>
```

For V2.9 devices, the downloaded `.bin` is streamed verbatim in 500-byte chunks (zero-padded on the final chunk) over BLE OTA (`2a55` / `2a56`, see [README.md Section 5.6](README.md#56-ota-firmware-update--reboot-2a55-2a56--observed-in-apk--firmware-untested)).

> [!NOTE]
> Even though Firebase client `google_api_key` values are public project identifiers by design, avoid committing raw `AIzaSy...` strings directly to public GitHub repositories so you don't trigger GitHub Secret Scanning alerts.

