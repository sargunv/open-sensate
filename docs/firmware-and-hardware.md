# Sensate V2.9 Firmware, Hardware, and OTA

Device internals, firmware release history, recovered hardware pinout, and official over-the-air (OTA) firmware distribution for Sensate V2.9 (`sensatefw`). Details below come from static analysis of firmware images `29_0.4.31.bin` through `29_0.4.43.bin`, cross-checked against live hardware 2.9.10 with firmware 0.4.40.

## Platform and custom-firmware feasibility

Sensate V2.9 runs on an Espressif [ESP32-S3](https://www.espressif.com/en/products/socs/esp32-s3) (`chip_id = 9`, dual-core Xtensa LX7) using [ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/) (v5.2-dev on 0.4.31–0.4.40; v5.3.2 on 0.4.41–0.4.43) and [FreeRTOS](https://www.freertos.org/). Wireless uses Espressif's Bluedroid stack in BLE-only mode; WiFi is compiled out and stubbed in `sfw_wifi`.

Every `29_*.bin` image carries a 4096-byte [ESP32-S3 Secure Boot v2](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/security/secure-boot-v2.html) signature block after the ESP-IDF checksum and SHA-256 footer, and firmware startup checks [Flash Encryption](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/security/flash-encryption.html) and Secure Boot mode (`DISABLED`, `DEVELOPMENT`, or `RELEASE`). Retail units fused in `RELEASE` mode verify signatures in the bootloader and reject unsigned or modified images sent over BLE OTA (`2a55` and `2a56`), so third-party firmware cannot be flashed onto locked retail hardware via OTA. Open-source BLE clients work without restriction on stock retail firmware, and the hardware details below can be used to build compatible firmware for unlocked ESP32-S3 boards.

## Firmware version history (V2.9)

| Version | Build date | Size (bytes) | ESP-IDF | Notable changes |
| :--- | :--- | ---: | :--- | :--- |
| 0.4.31 | 2024-08-16 | 1,052,672 | v5.2-dev | Baseline V2.9 release with monophonic MIDI (overlap trimming) and direct `.mid` writes without quarantine |
| 0.4.37 | 2024-09-19 | 1,052,672 | v5.2-dev | Added `.qrn` upload quarantine and boot orphan sweep, MTU checks on `ListTracks`, wakeup logging, and watchdog-guarded init |
| 0.4.38 | 2024-09-20 | 1,052,672 | v5.2-dev | Added battery state-transition logging |
| 0.4.40 | 2024-10-11 | 1,052,672 | v5.2-dev | Rewrote MIDI engine for multi-slot polyphonic WAV mixing and streaming event windows; added external flash wakeup retry and raw ADC battery logging |
| 0.4.41 | 2024-12-26 | 1,118,208 | v5.3.2 | Upgraded ESP-IDF to v5.3.2 and updated `esp_littlefs` |
| 0.4.42 | 2026-04-08 | 1,118,208 | v5.3.2 | Changed BLE advertising name from `BioSelf %02X%02X` to `Sensate %02X%02X`; added dynamic idle timeout (up to 2.5x default) and refactored MIDI note-off envelopes |
| 0.4.43 | 2026-06-15 | 1,118,208 | v5.3.2 | Stops and clears playback automatically before deleting a track (`sfw_midi_clear`); added `Full charge without usb on` warning and eFuse-gated debug log levels |

BLE GATT UUIDs and opcode tables (`2a55`–`2a5b`) are unchanged between 0.4.40 and 0.4.43. The two client-visible changes are the `Sensate ` advertising prefix starting in 0.4.42 and automatic unload-before-delete starting in 0.4.43.

## Boot sequence and FreeRTOS tasks

`main_init` initializes subsystems in sequence, with each stage guarded by a task watchdog:

1. `pwrctl` sets up power rails, deep-sleep wakeup GPIOs (`switch_det`, `charge_det`, `imu_int1`, `imu_int2`), and the battery ADC.
2. `led` starts the RMT RGB LED task (`ledtask`) and enables the 5 V boost rail.
3. `NVS` initializes [Non-Volatile Storage](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/storage/nvs_flash.html) (with HMAC encryption support), which persists the `BLEPlayback` keys `File`, `Gain`, and `Attn`.
4. `BLE` (stage 1) initializes the Bluetooth controller, Bluedroid, local MTU, and GAP device name.
5. `Flash` (`extstorage`) initializes the external QSPI NOR flash (retrying with a wakeup command if unresponsive) and mounts [LittleFS](https://github.com/littlefs-project/littlefs) at `/extflash`.
6. `Monitor` starts the button task (`btntask`), battery monitor (`Monitor[batt]`), inactivity sleep manager (`Monitor[deepsleep]`), and heap check (`Monitor[memcheck]`).
7. `pcmamp` configures the I2S TX channel at 8000 Hz, 16-bit mono.
8. `amp` configures the amplifier enable pin and starts the ping-pong DMA feeder tasks (`ampbufld` and `ampbufch`).
9. `MIDI` loads `/extflash/orchestra/info.bin` and starts `miditask` and `mbuftask` (plus a transient `pbmidildr` task when loading a track).
10. `BLE` (stage 2) registers all seven GATT characteristics, removes orphaned `/extflash/midi/*.qrn` files, restores saved NVS state, and begins advertising.

## Hardware and GPIO pinout

Recovered from peripheral initialization structs in `29_0.4.40.bin`:

| Subsystem | Peripheral | GPIOs | Notes |
| :--- | :--- | :--- | :--- |
| External flash | SPI3 (host 2) | MOSI 35, MISO 37, SCLK 36, CS 34, WP 38, HD 33 | QIO mode at 40 MHz; partition `extstorage` mounted at `/extflash` |
| Audio DAC / amp | [I2S](https://en.wikipedia.org/wiki/I%C2%B2S)0 TX | DOUT 10, BCLK 11, WS 12 (MCLK unused) | 8000 Hz, 16-bit mono, MCLK multiple 256 |
| Amp enable | GPIO output | 13 | Amplifier shutdown/enable line (`amp_gpio`) |
| RGB LED | [RMT](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/peripherals/rmt.html) TX | 6 | WS2812B/SK6812 timing at 10 MHz (0.3/0.9 µs for bit 0, 0.9/0.3 µs for bit 1, 50 µs reset) |
| Power control | GPIO output | 3, 5, 9 | GPIO 3 enables the 5 V boost rail; 5 and 9 control power latch and cutoff |
| Button and USB | GPIO input (pull-up) | 18, 21 | `switch_det` and `charge_det`; any-edge deep-sleep wakeup |
| IMU interrupts | GPIO input | 1, 2 | `imu_int1` and `imu_int2`; falling-edge deep-sleep wakeup |
| I2C bus | I2C | 7, 8 | Held high via RTC GPIO hold during deep sleep |
| Battery ADC | ADC1 oneshot | 4 (`ADC1_CH3`) | Converted to millivolts and % to drive low, critical, and cutoff states |
| Factory console | USB Serial/JTAG | 19, 20 | `linenoise` factory CLI (`usbcontrol` / `usbfsimg`), controllable via eFuse |

## External flash layout and device identifiers

```text
/extflash/
├── orchestra/
│   ├── info.bin          # Instrument bank index ("oasd" magic)
│   └── <samples>.wav     # Mono PCM WAV files per instrument and note
└── midi/
    ├── <track>.mid       # Committed MIDI tracks (listed by C7)
    ├── <track>.txt       # Stored u16 LE version sidecar (B3 / B4)
    └── <track>.qrn       # Quarantined upload in progress (renamed to .mid on B6)
```

- During an upload, `B0` writes `<track>.txt` and opens `<track>.qrn`, `B7` computes SHA-256 via hardware `esp_sha` / PSA Crypto, and the final `B6` renames `.qrn` to `.mid`. Leftover `.qrn` files and their `.txt` sidecars from interrupted transfers are purged on boot.
- When `list_tracks` scans `/extflash/midi`, it ignores any entry whose substring starting at the first `.` is not `.mid`, which is why dots inside track names hide them from `C7`.
- The 60-character lowercase hex serial ID returned by `DA` is derived from the internal flash unique ID, external SPI flash unique ID, and BLE MAC address (falling back to `0123456789...` on error).

## Official OTA updates and Firebase distribution

Because retail V2.9 units verify Secure Boot v2 signatures, an open-source companion app that offers firmware updates needs the official signed binaries from Sensate's Firebase backend.

### Fetching images from Firebase (from Android app)

The Android app uses Firebase project `sensate-96d0d` and Cloud Storage bucket `sensate-96d0d.appspot.com`.

1. Request an anonymous ID token via the [Firebase Auth REST API](https://firebase.google.com/docs/reference/rest/auth#section-sign-in-anonymously) using the app's public `google_api_key` from `res/values/strings.xml`:

```text
POST https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=<google_api_key>
Content-Type: application/json

{"returnSecureToken": true}
```

Pass the returned `idToken` as `Authorization: Bearer <idToken>` on the Firestore and Storage requests below.

2. Query the [Cloud Firestore REST API](https://firebase.google.com/docs/firestore/reference/rest) at `GET https://firestore.googleapis.com/v1/projects/sensate-96d0d/databases/(default)/documents/<collection>?pageSize=100`:

| Collection | Hardware revision match (`D2` / `2A27`) | Image format |
| :--- | :--- | :--- |
| `stOADImage` | Starts with `ReleaseV2.` (V2.3) | STM32 OAD binary (`.bin`) |
| `nordicOADImage` | Contains `2.4` (V2.4) | Nordic nRF52 Secure DFU package (`.zip`) |
| `TwoNineFirmwareImage` | Contains `2.9` (V2.9) | Signed ESP32-S3 ESP-IDF image (`.bin`) |

Each document includes `versionId` (a string such as `0.4.43`), `isCurrent` (boolean), and `imageURL` (`gs://sensate-96d0d.appspot.com/<object_path>`).

3. Strip the `gs://<bucket>/` prefix, URL-encode `<object_path>` (including `/`), and download the binary:

```text
GET https://firebasestorage.googleapis.com/v0/b/sensate-96d0d.appspot.com/o/<url_encoded_object_path>?alt=media
Authorization: Bearer <idToken>
```

Even though Firebase client `google_api_key` values are public project identifiers by design, avoid committing raw `AIzaSy...` strings to public repositories because GitHub Secret Scanning flags Google API key patterns.

### BLE OTA flashing (`2a55` and `2a56`)

Derived from the Android app and V2.9 firmware; untested on live hardware. Do not send `D5`, `D6`, or `D8` unless flashing a verified, signed image for your hardware revision.

| Step | Characteristic | Write | Expected notification |
| :--- | :--- | :--- | :--- |
| 1. OTA reset | `2a55` | `D6` | Starts with `EC` |
| 2. OTA init | `2a55` | `D5 <fw_len:u32 LE> <block_size:u16 LE>` (500 B) | Ends with `D5` |
| 3. Stream chunks | `2a56` | 500 raw bytes per chunk (last chunk zero-padded), ~20 ms pacing | Starts with `EC` |
| 4. Apply image | `2a55` | `D8` | Starts with `EC` |
| 5. Reboot | `2a55` | `D9` | Device schedules reboot |

## Open questions

- The exact byte capacity of the external SPI NOR flash chip mounted at `/extflash` is not exposed over BLE.
