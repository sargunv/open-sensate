# Sensate V2.9 BLE Protocol

Bluetooth Low Energy protocol reference for Sensate V2.9, covering hardware
2.9.x and firmware 0.4.x. All playback, info, battery, LED, and track management
commands below were verified live on hardware 2.9.10 with firmware 0.4.40 and
confirmed unchanged in firmware 0.4.43.

For older V1, V2.3, and V2.4 hardware, see
[legacy-protocol.md](legacy-protocol.md). For BLE firmware updates on `2a55` and
`2a56`, see
[firmware-and-hardware.md](firmware-and-hardware.md#official-ota-updates-and-firebase-distribution).

## Conventions

- Multi-byte integers are little-endian, written as `u16 LE` and `u32 LE`.
- `ascii` denotes raw ASCII bytes without a NUL terminator, and `ascii0` denotes
  NUL-terminated ASCII.
- Unprefixed space-separated hex pairs denote raw bytes on the wire, such as
  `ED A2 3B 00 12 0F`.

## Discovery and connection

Sensate uses
[Bluetooth Low Energy](https://en.wikipedia.org/wiki/Bluetooth_Low_Energy) with
[GATT](https://learn.adafruit.com/introduction-to-bluetooth-low-energy/gatt),
which organizes BLE communication into services and characteristics that a
client reads, writes, or subscribes to for notifications.

- **Advertising name:** Firmware 0.4.41 and earlier advertises as
  `BioSelf XXXX`, where `XXXX` is the last two bytes of the Bluetooth MAC
  address in uppercase hex. Starting in firmware 0.4.42, the prefix changed to
  `Sensate XXXX`. If the MAC cannot be read, the firmware falls back to
  `BioSelf` or `Sensate`, and bootloader-mode or legacy units may advertise
  `ARC BOOT`. Scan by local name rather than service UUID, since the service
  UUID is not always present in the advertisement.
- **No pairing:** Connect directly over GATT. Pairing through OS Bluetooth
  settings interferes with GATT access.
- **Packet size and
  [MTU](https://en.wikipedia.org/wiki/Maximum_transmission_unit):** Negotiate an
  MTU of 512 bytes, which is required for 256-byte MIDI upload chunks.
- **Notifications:** Enable notifications on all notifiable characteristics in
  service `1813` by writing `01 00` to each characteristic's `0x2902` Client
  Characteristic Configuration Descriptor before sending commands.
- **Pacing:** Wait for each command's notification reply and pause roughly 40 ms
  before sending the next write, or 20 ms between OTA chunks.
- **Auto-sleep:** The device enters deep sleep after a few minutes of BLE
  inactivity. Starting in firmware 0.4.42, the firmware extends the idle timeout
  up to 2.5x default during active sessions. Hold the power button to wake it.

## GATT profile

Primary service UUID: `00001813-0000-1000-8000-00805f9b30fb`

The characteristics reuse standard 16-bit Bluetooth SIG numbers, `2a55` through
`2a5b`, inside a custom service base UUID. Generic BLE scanners therefore
display unrelated SIG names such as "SC Control Point" or "CSC Measurement".

| Short UUID | Full UUID                              | Firmware module | Properties          | Role                                                       |
| :--------- | :------------------------------------- | :-------------- | :------------------ | :--------------------------------------------------------- |
| `2a55`     | `00002a55-0000-1000-8000-00805f9b34fb` | `OTA_Control`   | read, write, notify | Device info and OTA control                                |
| `2a56`     | `00002a56-0000-1000-8000-00805f9b34fb` | `OTA_Data`      | read, write, notify | OTA firmware image chunks                                  |
| `2a57`     | `00002a57-0000-1000-8000-00805f9b34fb` | `PLAYBACK`      | read, write, notify | Playback, volume, RGB LED, direct tones, and status read   |
| `2a58`     | `00002a58-0000-1000-8000-00805f9b34fb` | `FILE_Control`  | read, write, notify | Track upload control, version query, and delete            |
| `2a59`     | `00002a59-0000-1000-8000-00805f9b34fb` | `FILE_Data`     | read, write, notify | Raw MIDI payload chunks, 256 bytes each                    |
| `2a5a`     | `00002a5a-0000-1000-8000-00805f9b34fb` | `DEVCONTROL`    | read, write, notify | Battery read, extended battery query, and factory controls |
| `2a5b`     | `00002a5b-0000-1000-8000-00805f9b34fb` | `ListTracks`    | read, write, notify | Track list trigger and chunked JSON read                   |

## Response framing and status codes

Commands are written to a characteristic and acknowledged asynchronously by a
GATT notification on the same characteristic.

| Prefix | Meaning                     | Format                                                            |
| :----- | :-------------------------- | :---------------------------------------------------------------- |
| `E0`   | File version                | `E0 B4 <version:u16 LE>`                                          |
| `E9`   | Volume query                | `E9 CA <level:u8>`                                                |
| `EB`   | RGB LED query               | `EB CC <r:u8> <g:u8> <b:u8> <mode:u8>`                            |
| `EC`   | Command OK / ACK            | `EC <opcode> [payload...]`, or `EC <subtype> <payload>` on `2a55` |
| `ED`   | Battery telemetry           | `ED A2 <pct:u8> <usb:u8> <mv:u16 LE>`                             |
| `EF`   | File SHA-256                | `EF B7 <digest:bytes[32]>`                                        |
| `F7`   | MIDI read/parse error       | `F7 C0`                                                           |
| `F8`   | Retryable file-select error | `F8 ...`, from Android app                                        |
| `F9`   | Track not found             | `F9 C0`                                                           |
| `FB`   | Battery too low             | `FB ...`, from Android app                                        |
| `FF`   | Unsupported opcode          | `FF <opcode>`                                                     |

## Command reference

### Device information on `2a55`

| Operation        | Write | Notification            | Example                                    |
| :--------------- | :---- | :---------------------- | :----------------------------------------- |
| Hardware version | `D2`  | `EC E3 <ver:ascii>`     | `EC E3 32 2E 39 2E 31 30` for `2.9.10`     |
| Firmware version | `D1`  | `EC E2 <ver:ascii>`     | `EC E2 30 2E 34 2E 34 30` for `0.4.40`     |
| Serial ID        | `DA`  | `EC EE <hex:ascii[60]>` | `EC EE` followed by 60 lowercase hex chars |

The official Android app parses the patch number after `0.4.`, such as `40` from
`0.4.40`. Firmware above 34 returns the selected track's 32-byte SHA-256
directly in the `C0` response, so clients do not need a separate per-track
version check.

### Battery telemetry and device control on `2a5a`

The official Android app never accesses `2a5a` and only reacts to `FB`
low-battery errors on `C0`, but the characteristic works on stock firmware:

- Reading `2a5a` returns a single `u8` battery percentage from 0 to 100, such as
  `3B` for 59% or `45` for 69%.
- Writing `A2` to `2a5a` replies with a 6-byte notification
  `ED A2 <pct:u8> <usb:u8> <mv:u16 LE>`. The `usb` byte is a boolean USB-present
  flag from the hardware charge-detect pin: `00` on battery and `01` on USB
  power, not a separate charging or full-charge enum. For example,
  `ED A2 45 01 5A 0F` reports 69%, USB connected, and 3930 mV.
- Opcodes `A0` and `A1` control the factory USB console, and `A3` and `A4`
  target WiFi, which is disabled in firmware. All four are auth-gated factory
  controls, confirmed from firmware.

### Track listing on `2a5b`

1. Write `C7` to `2a5b` and wait for notification `EC C7`.
2. Repeatedly read `2a5b` and concatenate chunks until a chunk ends with `00`.
3. Strip the leading `EC` byte, any following `C7` byte, and the trailing `00`.
   The remaining bytes are a UTF-8 JSON array of track names without the `.mid`
   extension:

```json
["avian10", "avian20", "besens10", "besens20", "bigsleep30", "fore20"]
```

### Playback, volume, RGB LED, and direct waveforms on `2a57`

All 10 opcodes handled by `PLAYBACK`:

| Operation            | Write                   | Notification                 | Notes                                                     |
| :------------------- | :---------------------- | :--------------------------- | :-------------------------------------------------------- |
| Select track or tone | `C0 <name:ascii>`       | `EC C0 [<sha256:bytes[32]>]` | 34 bytes for MIDI tracks; 2 bytes for direct waveforms    |
| Start or resume      | `C1`                    | `EC C1`                      | Starts at 0 ms, or resumes if paused; extra bytes ignored |
| Pause                | `C2`                    | `EC C2`                      | Pauses playback and holds position                        |
| Stop                 | `C4`                    | `EC C4`                      | Stops playback and resets position to 0 ms                |
| Resume               | `C5`                    | `EC C5`                      | Resumes from paused state                                 |
| Set intensity        | `C9 <level:u8>`         | `EC C9`                      | App range 0–95; applies live and persists in NVS          |
| Get intensity        | `CA`                    | `E9 CA <level:u8>`           | Example: `E9 CA 14` for level 20                          |
| Set RGB LED          | `CB <r> <g> <b> <mode>` | `EC CB`                      | Mode `0` is off, `1` is solid, `>1` blinks                |
| Get RGB LED          | `CC`                    | `EB CC <r> <g> <b> <mode>`   | Default idle cyan: `EB CC 00 28 28 01`                    |
| Loop playback        | `CD`                    | `EC CD`                      | Loops the loaded MIDI track until `C4`                    |

The official Android app never calls `CA`, `CB`, `CC`, or `CD`, though all four
work on stock firmware.

Important details for `C0` and `C1`:

- `C0` returns `F7 C0` if the MIDI file fails parsing, `F9 C0` if the file does
  not exist, or `FB` if the battery is too low.
- Do not send `C1` after a failed `C0`. On firmware 0.4.40, starting playback
  with no valid loaded track causes the device to disconnect.
- `C0` also accepts four special direct waveform names—`testSin<Hz>`,
  `testRamp<inc>`, `hightone.wav`, and `lowtone.wav`—that drive the transducer
  without a MIDI file. See
  [midi-and-audio.md](midi-and-audio.md#direct-waveform-modes).

#### Live playback status via `READ 2a57`

Reading `2a57` returns `<state:u8> <position_ms:u32 LE> <loaded_track:ascii0>`:

| State | Meaning          | Example                                                |
| :---- | :--------------- | :----------------------------------------------------- |
| `01`  | Loaded / stopped | `01 00000000 626573656E733130 00`, 0 ms, `besens10`    |
| `02`  | Playing          | `02 CF070000 626573656E733130 00`, 1999 ms, `besens10` |
| `03`  | Paused           | `03 CF070000 626573656E733130 00`, 1999 ms, `besens10` |

`position_ms` advances in real-time milliseconds regardless of MIDI tempo,
updating at event or buffer boundaries and resetting to 0 on `C4`. During direct
waveform playback such as `testSin40`, `state` is `02` and `position_ms`
advances normally, while `loaded_track` retains the previously loaded MIDI track
name.

```mermaid
stateDiagram-v2
    direction LR
    Stopped: Stopped (01)
    Playing: Playing (02)
    Paused: Paused (03)

    Stopped --> Playing: C1 / CD
    Playing --> Paused: C2
    Paused --> Playing: C1 / C5
    Playing --> Stopped: C4 or track end
    Paused --> Stopped: C4
```

### File transfer and track management on `2a58` and `2a59`

Filename and capacity rules:

- Track names are case-preserving ASCII. Lengths up to at least 40 characters
  along with `_` and `-` work for upload, listing, playback, and deletion.
- Avoid `.` characters in track names. A name such as `test.d1` uploads and
  plays normally, but `ListTracks` omits it because the firmware checks the
  substring starting at the first dot for `.mid`. That leaves an unlisted track
  on flash until it is deleted by exact name with `B5`.
- The BLE protocol has no free-space query. The official app enforces a
  client-side limit of 50 tracks—typical MIDI files are 1.6–12 KB—and deletes
  older tracks once that cap is reached.

Uploading a track:

1. Reset the transfer state by writing `B6` to `2a58` and waiting for `EC B6`.
2. Set the filename by writing `B2 <name:ascii>` to `2a58` and waiting for
   `EC B2`.
3. Set the version by writing `B3 <version:u16 LE>` to `2a58`, such as
   `B3 01 00`, and waiting for `EC B3`.
4. Start the transfer by writing `B0` to `2a58` and waiting for `EC B0`.
   Internally, the firmware writes the version sidecar and opens a quarantined
   `.qrn` file.
5. Split the raw `.mid` file into 256-byte chunks; the final chunk may be
   shorter. Write each chunk to `2a59`, wait for notification `EC <chunk[0]>`
   such as `EC 4D` for the `M` of `MThd`, and pause about 40 ms before the next
   chunk.
6. Verify integrity by writing `B7` to `2a58` and checking that
   `EF B7 <digest:bytes[32]>` matches `SHA-256(midi_bytes)`.
7. Commit the upload by writing `B6` to `2a58` and waiting for `EC B6`.
   Internally, this renames `.qrn` to `.mid`. Unfinalized `.qrn` files are
   purged on the next boot.

Querying a track's stored version:

1. Write `B2 <name:ascii>` to `2a58` and wait for `EC B2`.
2. Write `B4` to `2a58` and wait for `E0 B4 <version:u16 LE>`.

Deleting a track:

1. On firmware earlier than 0.4.43, read `2a57` first. If the target track is
   currently loaded, select another track with `C0` on `2a57` before deleting,
   or deletion can fail. Firmware 0.4.43 stops and unloads playback
   automatically before deleting.
2. Write `B5 <name:ascii>` to `2a58` and wait for `EC B5`.

### Unsupported opcodes

`C6` for `GET_TRACK_STATUS`—replaced by `READ 2a57`—along with `C8` for
`LIST_INSTRUMENTS` and `F0` for `GET_DROPS` all return `FF <opcode>`.

## Typical session sequence

```mermaid
sequenceDiagram
    participant Host
    participant Sensate

    Host->>Sensate: Connect (no bond), MTU 512, subscribe
    Host->>Sensate: 2a5b WRITE C7 (list tracks)
    Sensate-->>Host: 2a5b NOTIFY EC C7, READ -> JSON array
    Host->>Sensate: 2a57 WRITE C9 14 (intensity 20)
    Sensate-->>Host: 2a57 NOTIFY EC C9
    Host->>Sensate: 2a57 WRITE C0 "besens10"
    Sensate-->>Host: 2a57 NOTIFY EC C0 + 32B SHA-256
    Host->>Sensate: 2a57 WRITE C1 (play)
    Sensate-->>Host: 2a57 NOTIFY EC C1
    Host->>Sensate: 2a57 WRITE C4 (stop)
    Sensate-->>Host: 2a57 NOTIFY EC C4
```
