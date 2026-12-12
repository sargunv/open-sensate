# MIDI Format and Audio Engine

Authoring rules for custom vibration tracks, direct real-time waveform modes, and how Sensate V2.9's onboard WAV sample engine plays them.

## MIDI file requirements

Sensate validates MIDI files when a track is selected with `C0` on `2a57`, not during upload. An invalid file uploads and passes SHA-256 verification, then fails `C0` with `F7 C0` (`ERR_MIDI_READ`).

Verified on hardware 2.9.10 with firmware 0.4.40 and confirmed in firmware:

1. [Standard MIDI File (SMF)](https://midi.org/specs) Format 1, the multi-track `type = 1` layout, is required. Format 0 is rejected with `F7 C0` even when it includes a valid instrument name.
2. Track 0 is the conductor track and must include `set_tempo` (`FF 51`) and `end_of_track` (`FF 2F`). Optional metadata such as `time_signature`, `key_signature`, and `smpte_offset` is accepted. Standard resolution is 480 ticks per beat.
3. Each voice track from Track 1 onward must contain a Meta `instrument_name` event (`FF 04`) matching an entry in `/extflash/orchestra/info.bin`. Missing or unrecognized instrument names fail with `F7 C0`.

## Supported MIDI events and authoring notes

- Channel events are strictly limited to Note Off (`80`), Note On (`90`), and Control Change (`B0`) for CC 7, Channel Volume, confirmed in firmware. Any other channel message or CC number logs an unsupported error.
- Supported Meta events include `03` for track name, which is ignored once an instrument is loaded, along with `04` for instrument name, `51` for set tempo, and `2F` for end of track.
- Multi-track simultaneous playback works cleanly and was verified with three concurrent voice tracks on firmware 0.4.40. True multi-slot polyphony was introduced in firmware 0.4.40; earlier V2.9 builds trimmed overlapping notes.
- Notes 12 through 84 parse and play cleanly. Factory tracks concentrate in notes 36–48, the transducer's near-infrasonic resonance band, with velocities around 97–110.
- CC 7 values from 0 to 127 shape smooth swells and fades during sustained notes, and the sampler also applies attack and release envelopes to active note slots.

## Verified onboard voices

All nine `instrument_name` strings below were uploaded in Type-1 MIDI tracks and verified live on firmware 0.4.40:

- `Sine Ten Seconds Low`
- `Sine Wave`
- `Sine Sub Bass`
- `Throbbing Bass`
- `FM Puls Bass`
- `PWM Hard Bass`
- `Fat Jupi AmbiFall`
- `Operator Two`
- `Alchemists Wavetable`, accepted both with and without the trailing space present in factory assets

## Direct waveform modes

Before opening `/extflash/midi/<name>.mid`, `C0` checks four special names that bypass the MIDI parser and drive the audio buffer directly. All four were verified live on hardware 2.9.10 with firmware 0.4.40. Each replies with a 2-byte `EC C0` ACK and no SHA-256; start and stop with `C1` and `C4`, and scale intensity with `C9`.

- `testSin<Hz>`, such as `testSin40`, generates a real-time pure sine wave at the integer frequency parsed by `atoi()` after `testSin`.
- `testRamp<inc>`, such as `testRamp10`, generates a direct linear ramp waveform with step `inc`.
- `hightone.wav` generates a 500 Hz certification sine wave.
- `lowtone.wav` generates a low-frequency certification wave.

During direct waveform playback, `READ 2a57` reports state `02` for playing and advances `position_ms` normally while keeping the previously loaded MIDI track name.

## Onboard sampler and orchestra internals

Confirmed from V2.9 firmware binaries:

- Rather than synthesizing notes with oscillators, V2.9 plays pre-recorded mono PCM [WAV](https://en.wikipedia.org/wiki/WAV) samples over [I2S](https://en.wikipedia.org/wiki/I%C2%B2S) at 8000 Hz, 16-bit mono, using two 2048-byte ping-pong DMA buffers driven by `ampbufld` and `ampbufch`. Master volume is persisted as gain and attenuation in [NVS](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/storage/nvs_flash.html) and scaled in software into the 16-bit PCM stream.
- The orchestra index at `/extflash/orchestra/info.bin` begins with the 4-byte ASCII magic `oasd`, followed by 4 bytes of metadata parameters including the instrument count, and per-instrument records mapping each `instrument_name` and MIDI note number to a WAV filename.
- Each sample must be a standard RIFF `WAVE` file with uncompressed mono PCM data. The engine resamples active note slots on the fly—interpolating or undersampling as needed—to 8000 Hz and mixes active slots together.
- Starting in firmware 0.4.40, `midi[parser]` merges tracks chronologically into a bounded in-memory event queue and refills from `/extflash/midi/<name>.mid` during playback instead of loading the entire file into RAM.
