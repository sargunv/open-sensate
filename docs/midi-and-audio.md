# MIDI Format & Onboard Audio Engine (V2.9)

Specification for authoring custom `.mid` vibration tracks, driving direct real-time waveforms, and understanding Sensate V2.9's onboard WAV sampler ("orchestra").

## 1. MIDI File Requirements (`Verified (HW)` + `Static (FW)`)

The onboard parser (`midi[parser]`) validates tracks when selected via `0xC0` on `2a57` (not during upload). Violations succeed during upload/SHA-256 verification but fail selection with **`F7 C0`** (`ERR_MIDI_READ`):

1. **SMF Format 1 (`type = 1`) is mandatory.** Format 0 (`type = 0`) is rejected with `F7 C0` even with a valid `instrument_name`.
2. **Track 0 (conductor track):** Must contain `set_tempo` (`0xFF 0x51`) and `end_of_track` (`0xFF 0x2F`). `time_signature`, `key_signature`, and `smpte_offset` are optional. `ticks_per_beat = 480` is standard.
3. **Voice tracks (Track 1+):** Every voice track must contain a Meta **`instrument_name` (`0xFF 0x04`)** matching an entry in `/extflash/orchestra/info.bin`. Missing or unrecognized instrument names fail with `F7 C0`.

---

## 2. Supported MIDI Events & Authoring Guidelines

| Category | Supported Messages | Notes |
| :--- | :--- | :--- |
| **Channel events** | **`0x80`** (Note Off), **`0x90`** (Note On), **`0xB0`** with **CC `0x07`** (Channel Volume) | Strictly limited to these three (`Static (FW)`). Any other channel status or CC number logs an unsupported error. |
| **Meta events** | **`0x03`** (track name, ignored once instrument loaded), **`0x04`** (instrument name), **`0x51`** (set tempo), **`0x2F`** (end of track) | Optional conductor metadata (`time_signature`, `key_signature`, `smpte_offset`) is accepted. |
| **Polyphony** | Multi-track simultaneous playback | Verified with 3 concurrent voice tracks on `FW 0.4.40`. True multi-slot polyphony was introduced in `FW 0.4.40` (earlier V2.9 builds trimmed overlapping notes). |
| **Note range & velocity** | Tested **`12..84`**; factory tracks concentrate in **`36..48`** | Low notes (`36..48`) match the near-infrasonic resonance of the bone-conduction transducer; factory velocities are typically `97–110`. |
| **Amplitude envelopes** | **CC `0x07`** (`0..127`) | Shapes smooth swells/fades during sustained notes. The sampler also applies attack/release envelopes to active note slots. |

---

## 3. Verified Onboard Voices (`instrument_name`)

All 9 strings below were uploaded in Type-1 MIDI tracks and verified live (`EC C0`) on `FW 0.4.40`:

- `Sine Ten Seconds Low`
- `Sine Wave`
- `Sine Sub Bass`
- `Throbbing Bass`
- `FM Puls Bass`
- `PWM Hard Bass`
- `Fat Jupi AmbiFall`
- `Operator Two`
- `Alchemists Wavetable` *(accepted both with and without the trailing space present in factory assets)*

---

## 4. Direct Waveform Modes (No MIDI Upload Required)

`Verified (HW)` + `Static (FW)`

Before opening `/extflash/midi/<name>.mid`, `0xC0` (`setfile`) checks four special names that bypass the MIDI parser and drive the I2S buffer generator directly. Each returns a 2-byte `EC C0` ACK (no SHA-256); start/stop with `0xC1`/`0xC4` and scale amplitude with `0xC9`:

| Special Name (`0xC0`) | Generated Output |
| :--- | :--- |
| `testSin<Hz>` (e.g. `testSin40`) | Real-time pure sine wave at `<Hz>` (integer parsed via `atoi()` after `"testSin"`). |
| `testRamp<inc>` (e.g. `testRamp10`) | Direct linear ramp waveform with step `<inc>`. |
| `hightone.wav` | Direct 500 Hz certification sine wave. |
| `lowtone.wav` | Direct low-frequency certification wave. |

During playback, `READ 2a57` reports `state = 0x02` and advances `position_ms` normally, while the filename field retains the previously loaded MIDI track name.

---

## 5. Onboard Sampler & Orchestra Internals (`Static (FW)`)

Rather than synthesizing waveforms with real-time oscillators, V2.9 plays pre-recorded mono PCM `.wav` samples stored on external flash:

- **I2S output:** **8000 Hz** (`0x1F40`), **16-bit**, mono PCM fed via double-buffered 2048-byte DMA buffers (`ampbufld` / `ampbufch`). Master volume (`Gain` + `Attn`, persisted in NVS) is applied in software to the 16-bit PCM stream.
- **Orchestra index (`/extflash/orchestra/info.bin`):** Binary index starting with 4-byte ASCII magic `"oasd"`, followed by 4-byte metadata parameters (including instrument count) and per-instrument records mapping `instrument_name` strings to `(midi_note -> wav_filename)` entries.
- **WAV sample validation (`midi[instrument]`):** Standard RIFF `WAVE` (`fmt ` + `data` chunks), **uncompressed PCM only**, **mono (1 channel)**, validated sample rate and bits-per-sample. Active note slots resample (interpolate or undersample) each `.wav` on the fly to the 8000 Hz output rate and mix across polyphonic slots.
- **Streaming MIDI window (`FW >= 0.4.40`):** `midi[parser]` merges tracks chronologically into a bounded in-memory event queue (`restricted to %ld events in memory`) and refills from `/extflash/midi/<name>.mid` during playback so large MIDI files do not exhaust RAM.
