# Sensate BLE Protocol & Firmware Documentation

Open, clean-room technical documentation for the **Sensate** ("Pebble") tactile relaxation device—covering its Bluetooth Low Energy (BLE) GATT protocol, MIDI/tone synthesis engine, ESP32-S3 hardware internals, and OTA firmware distribution.

## Mental Model

- **BLE-only tactile transducer:** Sensate does **not** use Bluetooth Classic audio (A2DP). Audible soundscapes play on the host device; Sensate plays synchronized infrasonic vibrations.
- **No pairing, bonding, encryption, or cloud auth:** Connect directly via GATT without OS Bluetooth pairing. All playback, telemetry, LED, and track management commands work completely offline.
- **Sample-based MIDI player + direct tone generator:** Tracks are stored on external flash as Type-1 MIDI files (`.mid`) and played through an onboard 8 kHz PCM `.wav` sample bank. Clients can also trigger real-time sine/ramp waves without uploading a MIDI file.

## Hardware Generations

| Generation | MCU Architecture | BLE Service | Status in These Docs |
| :--- | :--- | :--- | :--- |
| **V2.9** (`HW 2.9.x`, `FW 0.4.x`) | Single **ESP32-S3** + external QSPI NOR flash | Custom `1813` (`2a55`–`2a5b`) | Primary focus — verified live on `HW 2.9.10` / `FW 0.4.40` and static-checked through `FW 0.4.43` |
| **V1 / V2.3 / V2.4** | Dual **Nordic nRF52** (BLE) + **STM32** (audio) | Stream `fff1` / `fff2` | Documented separately in [docs/legacy-protocol.md](docs/legacy-protocol.md) (untested on hardware) |

## 60-Second Quickstart (V2.9)

To make a Sensate V2.9 vibrate immediately without uploading any MIDI track:

1. Wake the device (hold the power button until the LED lights up).
2. Scan for a BLE peripheral whose local name starts with **`BioSelf `** (`FW <= 0.4.41`) or **`Sensate `** (`FW >= 0.4.42`).
3. Connect directly via GATT (no bonding), request **MTU 512**, and enable notifications on **`2a57`** (`00002a57-0000-1000-8000-00805f9b34fb`).
4. Send these writes to **`2a57`**, waiting for each notification ACK (~40 ms pacing):

| Step | Write (`2a57`) | Expected Notification (`2a57`) | Effect |
| :--- | :--- | :--- | :--- |
| 1. Set gentle intensity (`20/95`) | `C9 14` | `EC C9` | Sets output intensity |
| 2. Select direct 40 Hz sine wave | `C0` + ASCII `"testSin40"` | `EC C0` | Loads real-time 40 Hz sine generator |
| 3. Start vibration | `C1` | `EC C1` | Begins 40 Hz tactile output |
| 4. Stop vibration | `C4` | `EC C4` | Stops output and resets position |

*(To play a factory track instead, substitute `"besens10"` in step 2; `0xC0` will reply with `EC C0` + its 32-byte SHA-256.)*

## Documentation Map

| Document | Audience & Scope |
| :--- | :--- |
| **[BLE Wire Protocol (V2.9)](docs/ble-protocol.md)** | **Client / library authors.** Discovery, MTU/pacing, GATT table, framing & error codes, every V2.9 opcode (`2a55`–`2a5b`), live status reads, file upload/delete flows, and protocol invariants. |
| **[MIDI Format & Audio Engine](docs/midi-and-audio.md)** | **Track authors & synth implementers.** SMF Type-1 constraints, supported MIDI events/CCs, the 9 onboard voice names, direct waveform modes (`testSin<Hz>`), and the 8 kHz WAV sampler ("orchestra"). |
| **[Firmware, Hardware & OTA](docs/firmware-and-hardware.md)** | **Firmware/hardware researchers & compatible-FW authors.** ESP32-S3 architecture, Secure Boot v2 reality check, firmware version history (`0.4.31`–`0.4.43`), recovered GPIO pinout, `/extflash` LittleFS layout, and official Firebase + BLE OTA flow. |
| **[Legacy Protocol (V1 / V2.3 / V2.4)](docs/legacy-protocol.md)** | **Older hardware owners.** Dual-MCU `fff1`/`fff2` stream protocol, 16-byte block transfers, and V2.4 Type-0 MIDI notes. |

## Verification Legend

Claims throughout these docs use three provenance levels so readers can distinguish live-tested behavior from static analysis:

- **`Verified (HW)`** — Confirmed live over BLE against Sensate V2.9 (`HW 2.9.10`, `FW 0.4.40`).
- **`Static (FW)`** — Confirmed from disassembly/inspection of V2.9 ESP32-S3 firmware images (`0.4.31`–`0.4.43`) or legacy firmware packages.
- **`Static (APK)`** — Derived from static inspection of the Android companion app (`com.bioself.sensatepebble` v1.9.9.4); not yet verified on live hardware.
