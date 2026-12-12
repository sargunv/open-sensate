# Sensate V2.9 BLE Wire Protocol

Canonical GATT wire specification for **Sensate V2.9** (`HW 2.9.x`, `FW 0.4.x`). For older V1 / V2.3 / V2.4 hardware, see [legacy-protocol.md](legacy-protocol.md). For BLE OTA flashing (`2a55`/`2a56`), see [firmware-and-hardware.md](firmware-and-hardware.md#6-official-ota-updates--firebase-distribution).

## 1. Conventions

- **Byte order:** Multi-byte integers are little-endian (`u16 LE`, `u32 LE`).
- **Strings:** `ascii` is raw ASCII with no NUL terminator; `ascii0` is NUL-terminated ASCII.
- **Hex notation:** Unprefixed space-separated hex bytes denote wire payloads (e.g., `ED A2 3B 00 12 0F`).
- **Verification tags:** `Verified (HW)` = tested live on `HW 2.9.10` / `FW 0.4.40`; `Static (FW)` = confirmed in `0.4.31`–`0.4.43` firmware binaries; `Static (APK)` = derived from Android app v1.9.9.4.

---

## 2. Discovery & Connection

- **Advertising local name:** `BioSelf XXXX` on `FW <= 0.4.41`, changed to **`Sensate XXXX`** in `FW >= 0.4.42` (`XXXX` = last two bytes of BLE MAC in uppercase hex; fallback `"BioSelf"` / `"Sensate"`; bootloader/legacy units may advertise `"ARC BOOT"`). Match on local name rather than advertised service UUIDs. (`Verified (HW)` + `Static (FW)`)
- **No bonding:** Connect directly via GATT without OS Bluetooth pairing. (`Verified (HW)`)
- **MTU:** Request **MTU 512** (automatic on macOS CoreBluetooth; explicit `requestMtu(512)` on Android). Required for 256-byte MIDI transfer chunks. (`Verified (HW)`)
- **Notifications:** Enable notifications (`CCCD 0x2902`) on all notifiable characteristics in service `1813` before writing commands. (`Verified (HW)`)
- **Pacing:** Wait for each command's notification response and pace subsequent writes by **~40 ms** (`20 ms` for OTA chunks). (`Verified (HW)`)
- **Auto-sleep:** The device enters deep sleep after a few minutes of BLE inactivity (`FW >= 0.4.42` dynamically extends the idle timeout up to `2.5x` default during active sessions). Wake with a button press. (`Verified (HW)` + `Static (FW)`)

---

## 3. GATT Profile

**Primary Service UUID:** `00001813-0000-1000-8000-00805f9b30fb`

> [!NOTE]
> Characteristics reuse standard 16-bit SIG UUID numbers (`2a55`–`2a5b`) under custom base service `...5f9b30fb`, so generic BLE scanners display unrelated SIG names (such as "SC Control Point" or "CSC Measurement").

| Short UUID | Full UUID | Firmware Module | Properties | Role |
| :--- | :--- | :--- | :--- | :--- |
| `2a55` | `00002a55-0000-1000-8000-00805f9b34fb` | `OTA_Control` | `read`, `write`, `notify` | Device info (`0xD1`, `0xD2`, `0xDA`) & OTA control |
| `2a56` | `00002a56-0000-1000-8000-00805f9b34fb` | `OTA_Data` | `read`, `write`, `notify` | OTA firmware image chunks |
| `2a57` | `00002a57-0000-1000-8000-00805f9b34fb` | `PLAYBACK` | `read`, `write`, `notify` | Playback, volume, RGB LED, direct tones, & live status (`READ`) |
| `2a58` | `00002a58-0000-1000-8000-00805f9b34fb` | `FILE_Control` | `read`, `write`, `notify` | Track transfer & deletion (`0xB0`–`0xB7`) |
| `2a59` | `00002a59-0000-1000-8000-00805f9b34fb` | `FILE_Data` | `read`, `write`, `notify` | Raw `.mid` payload chunks (256 B/chunk) |
| `2a5a` | `00002a5a-0000-1000-8000-00805f9b34fb` | `DEVCONTROL` | `read`, `write`, `notify` | Battery percentage (`READ`), extended battery (`0xA2`), & auth-gated factory controls |
| `2a5b` | `00002a5b-0000-1000-8000-00805f9b34fb` | `ListTracks` | `read`, `write`, `notify` | Track list trigger (`0xC7`) & chunked JSON track list (`READ`) |

---

## 4. Response Framing & Status Codes

Writes are acknowledged asynchronously via a **GATT Notification** on the same characteristic.

| Prefix | Meaning | Wire Format | Status |
| :--- | :--- | :--- | :--- |
| `0xE0` | File version response | `E0 B4 <version:u16 LE>` | `Verified (HW)` |
| `0xE9` | Volume query response | `E9 CA <volume:u8>` | `Verified (HW)` |
| `0xEB` | RGB LED query response | `EB CC <r:u8> <g:u8> <b:u8> <mode:u8>` | `Verified (HW)` |
| `0xEC` | Command OK / ACK | `EC <opcode> [payload...]` (or `EC <subtype> <payload>` on `2a55`) | `Verified (HW)` |
| `0xED` | Battery telemetry response | `ED A2 <pct:u8> <usb_connected:u8> <mv:u16 LE>` | `Verified (HW)` |
| `0xEF` | File SHA-256 response | `EF B7 <digest:bytes[32]>` | `Verified (HW)` |
| `0xF7` | MIDI read / parse error (`ERR_MIDI_READ`) | `F7 C0` | `Verified (HW)` |
| `0xF8` | Retryable file-select error | `F8 ...` | `Static (APK)` |
| `0xF9` | Track / file not found | `F9 C0` | `Verified (HW)` |
| `0xFB` | Battery too low to play / update | `FB ...` | `Static (APK)` |
| `0xFF` | Unsupported / invalid opcode on characteristic | `FF <opcode>` | `Verified (HW)` |

---

## 5. Command Reference

All opcode dispatch tables on `2a55`, `2a57`, `2a58`, `2a5a`, and `2a5b` are identical across `FW 0.4.40` and `FW 0.4.43` (`Static (FW)`).

### 5.1 Device Information (`2a55`)

| Operation | Write (`2a55`) | Notification (`2a55`) | Example | Status |
| :--- | :--- | :--- | :--- | :--- |
| Hardware version | `D2` | `EC E3 <ver:ascii>` | `EC E3 32 2E 39 2E 31 30` (`"2.9.10"`) | `Verified (HW)` |
| Firmware version | `D1` | `EC E2 <ver:ascii>` | `EC E2 30 2E 34 2E 34 30` (`"0.4.40"`) | `Verified (HW)` |
| Serial ID | `DA` | `EC EE <hex:ascii[60]>` | `EC EE <60 lowercase hex chars>` | `Verified (HW)` |

> [!TIP]
> The official app parses the patch number after `"0.4."` (e.g. `"0.4.40"` → `40`); firmware `> 34` returns the selected track's 32-byte SHA-256 directly in the `0xC0` response, avoiding separate `0xB4` version checks.

### 5.2 Battery Telemetry & Device Control (`2a5a`)

| Operation | Action (`2a5a`) | Response (`2a5a`) | Notes | Status |
| :--- | :--- | :--- | :--- | :--- |
| Battery percentage | `READ` | `<pct:u8>` (`0x00`–`0x64`) | e.g. `3B` (`59%`), `45` (`69%`) | `Verified (HW)` |
| Extended battery status | `WRITE A2` | `ED A2 <pct:u8> <usb:u8> <mv:u16 LE>` | `usb`: `0x00` = battery, `0x01` = USB power connected (boolean from `charge_det`, not a separate charging/full enum). Example: `ED A2 45 01 5A 0F` → `69%`, USB on, `3930 mV`. | `Verified (HW)` + `Static (FW)` |
| Factory controls | `WRITE A0`/`A1` (USB console), `A3`/`A4` (WiFi) | Auth-gated | Factory/debug only; WiFi itself is disabled in firmware (`Static (FW)`). | `Static (FW)` |

*(Note: The official Android app never accesses `2a5a` or sends `0xA2`; it only reacts to `0xFB` low-battery errors on `0xC0`.)*

### 5.3 Track Listing (`2a5b`)

`Verified (HW)`

1. Write `C7` to `2a5b` → wait for notification `EC C7`.
2. Repeatedly `READ 2a5b` and concatenate chunks until a chunk ends with `0x00`.
3. Strip the leading `0xEC` byte (and optional `0xC7`) and trailing `0x00`. The payload is a UTF-8 JSON array of track names (without `.mid` extension):

```json
["avian10", "avian20", "besens10", "besens20", "bigsleep30", "fore20"]
```

### 5.4 Playback, Volume, RGB LED & Direct Waveforms (`2a57`)

All 10 opcodes handled by `PLAYBACK` (`2a57`) are `Verified (HW)` on `FW 0.4.40` and confirmed unchanged in `FW 0.4.43`:

| Operation | Write (`2a57`) | Notification (`2a57`) | Notes |
| :--- | :--- | :--- | :--- |
| Select track / direct tone | `C0 <name:ascii>` | `EC C0 [<sha256:bytes[32]>]` | Returns 34 bytes (`EC C0` + raw SHA-256) for MIDI tracks, or 2 bytes (`EC C0`) for direct waveform names (`testSin<Hz>`, `testRamp<inc>`, `hightone.wav`, `lowtone.wav` — see [midi-and-audio.md](midi-and-audio.md#4-direct-waveform-modes-no-midi-upload-required)). Errors: `F7 C0` (invalid MIDI), `F9 C0` (not found), `FB` (low battery). |
| Start / resume playback | `C1` | `EC C1` | Starts from position `0` (or resumes from paused). Trailing offset bytes (used by legacy V2.x) are accepted but ignored. |
| Pause | `C2` | `EC C2` | Pauses playback and holds `position_ms`. |
| Stop | `C4` | `EC C4` | Stops playback and resets `position_ms` to `0`. |
| Resume | `C5` | `EC C5` | Resumes from paused state. |
| Set intensity | `C9 <level:u8>` | `EC C9` | App range: `0..95`. Applies live during playback and persists in NVS. |
| Get intensity | `CA` | `E9 CA <level:u8>` | Example: `E9 CA 14` (`20`). *(Not called by official app.)* |
| Set RGB LED | `CB <r:u8> <g:u8> <b:u8> <mode:u8>` | `EC CB` | Controls the onboard WS2812/SK6812 LED (`mode`: `0` = off, `1` = solid, `>1` = blink). *(Not called by official app.)* |
| Get RGB LED | `CC` | `EB CC <r:u8> <g:u8> <b:u8> <mode:u8>` | Example: `EB CC 00 28 28 01` (default idle dim cyan). *(Not called by official app.)* |
| Loop playback (`playforever`) | `CD` | `EC CD` | Loops the loaded MIDI track indefinitely until `C4` stop. *(Not called by official app.)* |

> [!WARNING]
> **Disconnect footgun (`FW 0.4.40`):** Never send `C1` (Start) if `C0` (Select) failed with `F7 C0` (`ERR_MIDI_READ`)—starting playback with no valid loaded track causes the device to disconnect.

#### Live Playback Status (`READ 2a57`) — `Verified (HW)`

Returns `<state:u8> <position_ms:u32 LE> <loaded_track:ascii0>`:

| `state` | Meaning | Example (`READ 2a57`) |
| :---: | :--- | :--- |
| `0x01` | Loaded / Stopped | `01 00000000 626573656E733130 00` (`0 ms`, `"besens10"`) |
| `0x02` | Playing | `02 CF070000 626573656E733130 00` (`1999 ms`, `"besens10"`) |
| `0x03` | Paused | `03 CF070000 626573656E733130 00` (`1999 ms`, `"besens10"`) |

- `position_ms` advances in **real-time milliseconds** (tempo-independent) at MIDI event / synthesis buffer boundaries and resets to `0` on `C4`.
- During direct waveform playback (e.g. `testSin40`), `state` is `0x02` and `position_ms` advances normally while `<loaded_track>` retains the previously loaded MIDI track name.

### 5.5 File Transfer & Track Management (`2a58`, `2a59`)

`Verified (HW)`

#### Filename & Capacity Rules
- **Characters & length:** Case-preserving ASCII; lengths up to at least 40 characters plus `_` and `-` work for upload, listing, playback, and deletion.
- **Avoid `.` (dots) in track names:** `test.d1` uploads and plays (`EC C0`), **but is omitted from `LIST_TRACKS` (`0xC7`)** because the firmware checks the substring from the first `.` for `.mid`—leaving an invisible file on flash until deleted explicitly by name via `0xB5`.
- **Track count:** No free-space query exists in the BLE protocol. The official app enforces a client-side cap of **50 tracks** (`~1.6–12 KB` per `.mid`) and evicts older tracks.

#### Upload Flow (Quarantined Commit)
1. **Reset state:** `2a58` WRITE `B6` → `EC B6`.
2. **Set filename:** `2a58` WRITE `B2 <name:ascii>` → `EC B2`.
3. **Set version:** `2a58` WRITE `B3 <version:u16 LE>` (e.g. `B3 01 00`) → `EC B3`.
4. **Start transfer:** `2a58` WRITE `B0` → `EC B0` *(creates version sidecar and quarantined `.qrn` file)*.
5. **Stream MIDI data:** Split raw `.mid` bytes into **256-byte chunks** (final chunk may be `< 256` B). For each chunk:
   - `2a59` WRITE `<chunk>` → wait for notification `EC <chunk[0]>` (e.g. `EC 4D` for `'M'` of `MThd`).
   - Wait ~40 ms before the next chunk.
6. **Verify SHA-256:** `2a58` WRITE `B7` → `EF B7 <digest:bytes[32]>`. Confirm match with `SHA-256(midi_bytes)`.
7. **Commit transfer:** `2a58` WRITE `B6` → `EC B6` *(renames `.qrn` → `.mid`; unfinalized `.qrn` files are purged on next boot)*.

#### Query Track Version
1. `2a58` WRITE `B2 <name:ascii>` → `EC B2`.
2. `2a58` WRITE `B4` → `E0 B4 <version:u16 LE>`.

#### Delete Track
1. **Unload first on `FW < 0.4.43`:** Check `READ 2a57`; if `<name>` is currently loaded, select another track via `2a57` WRITE `C0 <other>` first, otherwise deletion can fail. (`FW >= 0.4.43` stops and clears playback automatically before deleting.)
2. `2a58` WRITE `B5 <name:ascii>` → `EC B5`.

### 5.6 Unsupported / Unused Opcodes

- `0xC6` (`GET_TRACK_STATUS` on `2a57`, replaced by `READ 2a57`), `0xC8` (`LIST_INSTRUMENTS`), and `0xF0` (`GET_DROPS`) return `FF <opcode>` (`Verified (HW)`).

---

## 6. Typical Session Sequence

```mermaid
sequenceDiagram
    participant Host
    participant Sensate

    Host->>Sensate: Connect GATT (no bond) + Request MTU 512
    Host->>Sensate: Subscribe notifications on 2a55..2a5b
    Host->>Sensate: 2a55 WRITE D2 (HW) / D1 (FW)
    Sensate-->>Host: 2a55 NOTIFY EC E3 "2.9.10" / EC E2 "0.4.40"
    Host->>Sensate: 2a5a WRITE A2 (Battery)
    Sensate-->>Host: 2a5a NOTIFY ED A2 <pct> <usb> <mV LE>
    Host->>Sensate: 2a5b WRITE C7 (List Tracks)
    Sensate-->>Host: 2a5b NOTIFY EC C7
    Host->>Sensate: 2a5b READ (loop until trailing 0x00)
    Sensate-->>Host: EC ["besens10", ...] 00

    Note over Host,Sensate: Optional: Upload custom Type-1 .mid via 2a58/2a59, or select "testSin40"

    Host->>Sensate: 2a57 WRITE C9 14 (intensity = 20)
    Sensate-->>Host: 2a57 NOTIFY EC C9
    Host->>Sensate: 2a57 WRITE C0 "besens10"
    Sensate-->>Host: 2a57 NOTIFY EC C0 <32B SHA-256>
    Host->>Sensate: 2a57 WRITE C1 (Play) or CD (Loop)
    Sensate-->>Host: 2a57 NOTIFY EC C1 / EC CD
    Host->>Sensate: 2a57 WRITE C4 (Stop)
    Sensate-->>Host: 2a57 NOTIFY EC C4
```
