# Sensate BLE Protocol Specification

> [!NOTE]
> **Verification status:** All V2.9 commands, GATT reads, playback states, battery telemetry, and custom MIDI upload/playback/deletion flows below were verified live against **Sensate V2.9** hardware (`HW 2.9.10`, `FW 0.4.40`). Legacy V1 / V2.3 / V2.4 notes at the end were derived from static inspection of the Android companion app (`com.bioself.sensatepebble` v1.9.9.4) and have not been tested against legacy hardware.

## 1. Architecture Overview

The Sensate ("Pebble") is a **Bluetooth Low Energy (BLE)** peripheral with an onboard filesystem and MIDI synthesizer driving a bone-conduction / infrasonic transducer.

- **No Bluetooth Classic audio (A2DP):** Audible soundscapes play from the host device (phone/computer/headphones); the Sensate only plays synchronized tactile vibrations.
- **No BLE pairing/bonding required:** Connecting via OS Bluetooth settings interferes with GATT access. Clients connect directly via GATT without bonding.
- **No encryption or cloud authentication:** All GATT operations are plaintext and work completely offline.
- **Onboard MIDI synthesis:** Vibration tracks are stored on the device's flash filesystem as standard MIDI files (`.mid`) and synthesized locally during playback. Clients can list, select, play, upload custom `.mid` files, verify them via SHA-256, and delete them.

---

## 2. Discovery & Connection

- **Advertising local name:** Contains `"BioSelf"`, `"Sensate"`, or `"ARC BOOT"` (e.g. `BioSelf XXXX`). Service UUIDs may not be present in the advertising packet; match on local name.
- **Auto-sleep:** The device turns off / stops advertising after a few minutes of idle time. Hold the power button until the blue LED illuminates to wake it.
- **MTU:** Request **MTU 512** (negotiated automatically on macOS CoreBluetooth; explicit `requestMtu(512)` on Android). Required for 256-byte MIDI transfer chunks.
- **Notifications:** Subscribe to notifications (`CCCD 0x2902`) on all notifiable characteristics in the Sensate service before sending commands.
- **Pacing:** The official client waits for each command's notification response and paces subsequent writes by ~40 ms on V2.9 (`20 ms` for OTA data).

---

## 3. GATT Profile (V2.9)

**Primary Service UUID:** `00001813-0000-1000-8000-00805f9b30fb`

*(Note: The device reuses standard 16-bit SIG UUID numbers `2a55`–`2a5b` under custom base service `...5f9b30fb`, so generic BLE scanners display unrelated Bluetooth SIG names like "SC Control Point" or "CSC Measurement".)*

| Short UUID | Full UUID | Properties | Role |
| :--- | :--- | :--- | :--- |
| `2a55` | `00002a55-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | Device info & firmware commands (`0xD1`, `0xD2`, `0xDA`, OTA control) |
| `2a56` | `00002a56-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | OTA firmware image data |
| `2a57` | `00002a57-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | Playback control & live playback status (`READ`) |
| `2a58` | `00002a58-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | File transfer & filesystem management (`0xB0`–`0xB7`) |
| `2a59` | `00002a59-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | Raw MIDI file payload chunks (256 bytes/chunk) |
| `2a5a` | `00002a5a-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | Battery percentage (`READ`) & extended battery telemetry (`0xA2`) |
| `2a5b` | `00002a5b-0000-1000-8000-00805f9b34fb` | `read`, `write`, `notify` | Track list query (`0xC7`) & chunked JSON track list (`READ`) |

---

## 4. Common Response Framing

Commands are written to the characteristic for their subsystem. The device responds asynchronously via a **GATT Notification** on the same characteristic.

| Prefix Byte | Meaning | Typical Structure |
| :--- | :--- | :--- |
| `0xEC` | Command OK / ACK | `EC <opcode> [payload...]` (or `EC <subtype> <payload>` for `2a55` info queries) |
| `0xED` | Battery telemetry response | `ED A2 <pct> <flags> <mv_le16>` |
| `0xEF` | File SHA-256 response | `EF B7 <32-byte raw SHA-256>` |
| `0xE0` | File version response | `E0 B4 <version_le16>` |
| `0xFF` | Unsupported / invalid opcode on characteristic | `FF <opcode>` |
| `0xF7` | MIDI read / parse error (`ERR_MIDI_READ`) | `F7 C0` |
| `0xF8` | Retryable file-select error | `F8 ...` |
| `0xF9` | Track / file not found | `F9 C0` |
| `0xFB` | Battery too low to play | `FB ...` |

---

## 5. V2.9 Command Reference

### 5.1 Device Information (`2a55`)

| Operation | Write (`2a55`) | Notification (`2a55`) | Observed Example |
| :--- | :--- | :--- | :--- |
| Hardware version | `D2` | `EC E3 <ascii>` | `ec e3 32 2e 39 2e 31 30` → `"2.9.10"` |
| Firmware version | `D1` | `EC E2 <ascii>` | `ec e2 30 2e 34 2e 34 30` → `"0.4.40"` |
| Serial ID | `DA` | `EC EE <60-char ascii hex>` | `ec ee <60 ASCII hex bytes>` |

> [!TIP]
> Firmware version gating: the Android app parses digits after the first 4 characters (`"0.4.40"` → `40`); versions `> 34` use the "new firmware flow" where `SET_FILE` (`0xC0`) returns the selected track's SHA-256 in its response so the client can skip separate per-track version queries.

### 5.2 Battery Telemetry (`2a5a`)

> [!NOTE]
> The official Android app does not reference `2a5a` or call `COMMAND_READ_BATTERY` (`0xA2`); it only checks for the `0xFB` low-battery error during `SET_FILE` (`0xC0`). This section is entirely from live probing of HW `2.9.10` / FW `0.4.40`.

- **Quick percentage (`READ 2a5a`):** Returns a single byte `u8` battery percentage (`0x00`–`0x64`).
  - Observed: `3b` → `59%` (unplugged), `45` → `69%` (charging).
- **Extended status (`WRITE 2a5a`: `A2`):**
  - Notification (`2a5a`, 6 bytes): `ED A2 <pct:u8> <charging:u8> <millivolts:u16 LE>`
  - `<charging>`: `0x00` = not charging (unplugged), `0x01` = charging (USB connected).
  - Observed (unplugged): `ed a2 3b 00 12 0f` → `59%`, `charging = 0`, `0x0F12 = 3858 mV`.
  - Observed (plugged in): `ed a2 45 01 5a 0f` → `69%`, `charging = 1`, `0x0F5A = 3930 mV`.

### 5.3 Track Listing (`2a5b`)

1. Write `C7` to `2a5b`.
2. Wait for notification `EC C7` on `2a5b`.
3. Repeatedly `READ 2a5b` and concatenate chunks until the chunk ends with `0x00`.
4. Strip the leading `0xEC` byte (and optional `0xC7` if present) and trailing `0x00` byte. The remaining bytes are a UTF-8 JSON array of track names:

```json
["avian10", "avian20", "besens10", "besens20", "bigsleep30", "..."]
```

### 5.4 Playback Control & Status (`2a57`)

| Operation | Write (`2a57`) | Notification (`2a57`) | Notes |
| :--- | :--- | :--- | :--- |
| Set intensity | `C9 <level:u8>` | `EC C9` | Valid range in app: `0..95` on V2.9 (`0..60` on V2.3/V2.4). Can be changed live during playback. |
| Select track | `C0 <ascii name>` | `EC C0 <32-byte SHA-256>` | Opens and parses `<name>` from flash. On FW `0.4.40`, returns 34 bytes (`EC C0` + raw SHA-256). Fails with `F7 C0` if MIDI cannot be parsed, `F9 C0` if the track does not exist, or `FB` if battery is too low. |
| Start playback | `C1` | `EC C1` | Starts playing the selected track from position `0` (or resumes after `C2` pause). Extra trailing offset bytes (used by legacy V2.x) are accepted (`EC C1`) but ignored on V2.9. |
| Pause | `C2` | `EC C2` | Pauses playback and holds position. |
| Resume | `C5` | `EC C5` | Resumes playback from paused state. |
| Stop / Clear | `C4` | `EC C4` | Stops playback and resets playback position to `0`. |

> [!WARNING]
> Do **not** send `C1` (Start playback) if `C0` (Select track) failed with `F7 C0` (`ERR_MIDI_READ`)—on FW `0.4.40`, sending `C1` with no valid loaded track causes the device to disconnect.

**Live playback status (`READ 2a57`):**
Returns `<state:u8> <position_ms:u32 LE> <loaded_track_name:ascii>` (no null terminator).

- `<position_ms>` advances in **real-time milliseconds** (tempo-independent: verified against both 60 BPM and 120 BPM test MIDIs) and updates in discrete steps at MIDI event / synthesis buffer boundaries (e.g. `499`, `999`, `1999`, `2999`, `12899` ms), resetting to `0` on `C4` stop.

| `state` byte | Meaning | Observed `READ 2a57` example |
| :---: | :--- | :--- |
| `0x01` | Loaded / Stopped | `01 00000000 626573656e733130` (`pos=0 ms`, `"besens10"`) |
| `0x02` | Playing | `02 cf070000 626573656e733130` (`pos=1999 ms`, `"besens10"`) |
| `0x03` | Paused | `03 cf070000 626573656e733130` (`pos=1999 ms`, `"besens10"`) |

### 5.5 File Transfer & Track Management (`2a58`, `2a59`)

**Filename rules (verified on FW `0.4.40`):**
- Lengths up to at least **40 ASCII characters** work cleanly for upload, listing, playback, and deletion.
- **Case-preserving**, and `_` and `-` are supported (`TestUp1`, `test_u1`, `test-h1` all list, play, and delete normally).
- **Avoid `.` (dots) in track names:** a name like `test.d1` uploads and plays (`EC C0`), **but is hidden from `LIST_TRACKS` (`0xC7`)** (likely filtered as a dot-entry/file), leaving an invisible track on flash until explicitly deleted by name via `0xB5`.
- **Storage limit:** There is no free-space query in the protocol; the official app simply enforces a client-side cap of `50` tracks on V2.9 (`max_n_tracks_on_device_2_9`) and deletes older tracks when exceeded. Typical MIDI files are ~1.6–12 KB each.

#### Upload a MIDI Track
1. **Reset transfer state:** Write `B6` to `2a58` → notify `EC B6`.
2. **Set filename:** Write `B2 <ascii name>` to `2a58` → notify `EC B2`.
3. **Set version:** Write `B3 <version:u16 LE>` to `2a58` (e.g. `B3 01 00` for version 1) → notify `EC B3`.
4. **Start transfer:** Write `B0` to `2a58` → notify `EC B0`.
5. **Stream MIDI chunks:** Split the raw `.mid` file into **256-byte chunks** (final chunk may be `< 256` bytes). For each chunk:
   - Write raw bytes to `2a59`.
   - Wait for notification `EC <first_byte_of_chunk>` on `2a59` (e.g. `EC 4D` for the `'M'` of `MThd`).
   - Wait ~40 ms before the next chunk.
6. **Verify SHA-256:** Write `B7` to `2a58` → notify `EF B7 <32-byte raw SHA-256>`. Verify it matches `SHA-256(midi_bytes)`.
7. **Finalize transfer:** Write `B6` to `2a58` → notify `EC B6`.

#### Query a Track's Stored Version
1. Write `B2 <ascii name>` to `2a58` → notify `EC B2`.
2. Write `B4` to `2a58` → notify `E0 B4 <version:u16 LE>` (e.g. `e0 b4 01 00` → version `1`).

#### Delete a Track
1. **Unload first if selected:** If `<name>` is currently loaded in the playback slot (check `READ 2a57`), select a *different* track first (`C0 <other_name>` on `2a57`), otherwise deletion can fail.
2. Write `B5 <ascii name>` to `2a58` → notify `EC B5`.

### 5.6 OTA Firmware Update & Reboot (`2a55`, `2a56` — Observed in APK, Untested)

Derived from `STOADProcess29.kt` and `UpdateSensateActivity.kt`. Not needed for normal playback/MIDI authoring.

The official app fetches firmware binaries from Sensate's cloud backend (out of scope for this local BLE spec) and streams the raw bytes verbatim over `2a56` without app-side decryption or verification; any signature, integrity, or encryption checks are performed by the on-device bootloader.

> [!CAUTION]
> Do not send OTA commands (`0xD5`, `0xD6`, `0xD8`) unless flashing a verified firmware image.

| Operation | Characteristic | Write | Expected Notification |
| :--- | :---: | :--- | :--- |
| OTA reset | `2a55` | `D6` | Starts with `EC` |
| OTA init | `2a55` | `D5 <fw_len:u32 LE> <block_size:u16 LE>` (`block_size = 500`) | Ends with `D5` |
| OTA data chunk | `2a56` | `500` bytes (last chunk zero-padded to 500B), ~20 ms pacing | Starts with `EC` |
| Apply firmware | `2a55` | `D8` | Starts with `EC` |
| Reboot device | `2a55` | `D9` | *(device reboots)* |

### 5.7 Opcodes Unused / Unsupported on V2.9 FW 0.4.40

- **Returned `FF <opcode>` in live probes:** `0xC6` (`COMMAND_GET_TRACK_STATUS`) on `2a57` (replaced by `READ 2a57`), `0xC8` (`COMMAND_LIST_INSTRUMENTS`) on `2a57`/`2a5a`/`2a5b`, and `0xF0` (`COMMAND_GET_DROPS`) on `2a55`/`2a5a`.
- **Present in app `CommandType` enum but never called anywhere in the app:** `0xA0`/`0xA1`/`0xA5` (USB), `0xA3`/`0xA4` (WiFi), `0xA2` (`COMMAND_READ_BATTERY` — works on `2a5a` even though the app never calls it).

---

## 6. Typical Session Flow

```mermaid
sequenceDiagram
    participant Host
    participant Sensate

    Host->>Sensate: Connect GATT (no bond) + Request MTU 512
    Host->>Sensate: Enable notifications on 2a55..2a5b
    Host->>Sensate: 2a55 WRITE D2 (HW Version)
    Sensate-->>Host: 2a55 NOTIFY EC E3 "2.9.10"
    Host->>Sensate: 2a55 WRITE D1 (FW Version)
    Sensate-->>Host: 2a55 NOTIFY EC E2 "0.4.40"
    Host->>Sensate: 2a5a WRITE A2 (Battery)
    Sensate-->>Host: 2a5a NOTIFY ED A2 <pct> <flags> <mV LE>
    Host->>Sensate: 2a5b WRITE C7 (List Tracks)
    Sensate-->>Host: 2a5b NOTIFY EC C7
    Host->>Sensate: 2a5b READ (until 0x00)
    Sensate-->>Host: EC ["besens10", ...] 00

    Note over Host,Sensate: Optional: Upload custom Type-1 .mid via 2a58/2a59

    Host->>Sensate: 2a57 WRITE C9 <intensity>
    Sensate-->>Host: 2a57 NOTIFY EC C9
    Host->>Sensate: 2a57 WRITE C0 <track_name>
    Sensate-->>Host: 2a57 NOTIFY EC C0 <32B SHA-256>
    Host->>Sensate: 2a57 WRITE C1 (Play)
    Sensate-->>Host: 2a57 NOTIFY EC C1
    Host->>Sensate: 2a57 WRITE C4 (Stop)
    Sensate-->>Host: 2a57 NOTIFY EC C4
```

---

## 7. MIDI File Format Requirements (V2.9)

Sensate V2.9's onboard MIDI parser enforces three strict rules (all verified empirically on FW `0.4.40` — violations return `F7 C0` on `SET_FILE`, even though upload and SHA-256 verification succeed):

1. **SMF Format 1 (`type = 1`) is required** — Format 0 (`type = 0`) is rejected (`F7 C0`) even with a valid `instrument_name`.
2. **Track 0 (conductor track)** — only `set_tempo` and `end_of_track` are required (`time_signature`, `key_signature`, and `smpte_offset` are optional). `ticks_per_beat = 480` is standard.
3. **Every voice track (Track 1+) must include a recognized `instrument_name` (`0xFF 0x04`)** — omitting `instrument_name` or supplying an unrecognized string is rejected (`F7 C0`).

**Verified capabilities on FW `0.4.40`:**
- **Polyphony:** Multi-track Type 1 files with multiple simultaneous instruments (tested with 3 voice tracks simultaneously) parse and play cleanly.
- **Note range:** Wide MIDI note ranges (tested notes `12` through `84`) are accepted and play cleanly; factory tracks concentrate in **`36..48`** (near-infrasonic transducer band) with velocities around `97–110`.
- **Envelopes:** `control_change` CC 7 (Channel Volume, `0..127`) shapes smooth amplitude ramps while notes sustain.

### Verified Onboard `instrument_name` Voices
All 9 voices below were uploaded and verified live (`EC C0`) on FW `0.4.40`:
- `Sine Ten Seconds Low`
- `Sine Wave`
- `Sine Sub Bass`
- `Throbbing Bass`
- `FM Puls Bass`
- `PWM Hard Bass`
- `Fat Jupi AmbiFall`
- `Operator Two`
- `Alchemists Wavetable` *(accepted both with and without the trailing space found in factory assets)*

---

## 8. Legacy Hardware Notes (V1 / V2.3 / V2.4 — Untested)

Derived from `BluetoothLeService.kt` and `SessionActivity.kt` in the Android app (not verified on live hardware):

- **GATT Service / Characteristics:**
  - Service & Write characteristic (`SENSATE_STREAM_IN`): `0000fff1-0000-1000-8000-00805f9b34fb`
  - Notify characteristic (`SENSATE_STREAM_OUT`): `0000fff2-0000-1000-8000-00805f9b34fb`
  - Standard Device Information Service reads: Serial `0x2A25`, Firmware `0x2A26`, Hardware `0x2A27` (`"ReleaseV2."` → V2.3, `"2.4"` → V2.4, else V1).
- **Playback differences:**
  - Intensity (`0xC9`) max is `60` (on V1, intensity used `0xC5 <level>`).
  - `COMMAND_PLAY_FILE` (`0xC1`) takes a big-endian 16-bit offset: `[0xC1, off_hi, off_lo, 0x00, 0x00]` on V2.3/V2.4 (`[0xC1, off_hi, off_lo]` on V1); resuming from non-zero offset uses `[0xC5]`.
  - Track names written to `0xC0`, `0xB2`, `0xB4`, `0xB5` are **null-terminated** ASCII (`<op> <ascii> 0x00`).
- **Track listing (`0xC7`):** Streams one notification per track (`<byte0> <ascii>`), terminated by a packet starting with `0xE5`.
- **File transfer:**
  - `0xB0 <last_block_idx:u24 LE>` (where block size = 16 bytes)
  - `0xB2 <ascii name> 0x00`
  - `0xB3 <version:u16 LE>`
  - Blocks written as `[0xB1, idx_b0, idx_b1, idx_b2, <up to 16 bytes>]`
  - Error codes on `0xEC <cmd> <code>`: `0x00` = success, `0xFA` = out-of-sequence block, `0xF0` = block exceeds max, `0xEF` = missing start command, `0xFC` = FS mount failed, `0xFD` = file open failed, `0xFF` = delete failed.
- **MIDI format:** V2.4 reference asset (`besensate10_24.mid`) uses Type 0 SMF with channels `1..6` mapped to individual instruments.

---

## 9. Remaining Unknowns (Not Present in App Source)

Neither of these is referenced anywhere in the official Android app source; they can only be checked empirically if needed:
- **Battery full state (`2a5a` byte 3):** Whether `<charging>` stays `0x01`, changes to `0x02`, or drops back to `0x00` once charged to 100% while still on USB power.
- **Hard flash capacity:** The firmware exposes no free-space query; the app just enforces a 50-track ceiling (`~1.6–12 KB` per MIDI).
