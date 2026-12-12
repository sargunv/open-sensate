# MIDI Format and Audio Engine

Authoring rules for custom vibration tracks, direct real-time waveform modes,
and how Sensate V2.9's onboard WAV sample engine plays them.

## MIDI file requirements

Sensate validates MIDI files when a track is selected with `C0` on `2a57`, not
during upload. An invalid file uploads and passes SHA-256 verification, then
fails `C0` with `F7 C0`, the `ERR_MIDI_READ` error.

Verified on hardware 2.9.10 with firmware 0.4.40 and confirmed in firmware:

1. [Standard MIDI File (SMF)](https://midi.org/specs) Format 1, the multi-track
   `type = 1` layout, is required. Format 0 is rejected with `F7 C0` even when
   it includes a valid instrument name.
2. Track 0 is the conductor track and must include meta events `FF 51` for set
   tempo and `FF 2F` for end of track. Optional metadata such as
   `time_signature`, `key_signature`, and `smpte_offset` is accepted. Standard
   resolution is 480 ticks per beat.
3. Each voice track from Track 1 onward must contain a meta `FF 04` instrument
   name event matching an entry in `/extflash/orchestra/info.bin`. Missing or
   unrecognized instrument names fail with `F7 C0`.

## Supported MIDI events

- Channel events are limited to Note Off `80`, Note On `90`, and Control Change
  `B0` for CC 7, Channel Volume. Any other channel message or CC number logs an
  unsupported error.
- Supported meta events include `03` for track name, which is ignored once an
  instrument is loaded, along with `04` for instrument name, `51` for set tempo,
  and `2F` for end of track.
- Multi-track simultaneous playback works cleanly and was verified with three
  concurrent voice tracks on firmware 0.4.40. True multi-slot polyphony was
  introduced in firmware 0.4.40; earlier V2.9 builds trimmed overlapping notes.
- Notes 12 through 84 parse and play cleanly on hardware.

## Onboard voices

Nine voices were uploaded in custom Type-1 tracks and accepted with `EC C0` on
firmware 0.4.40:

- `Sine Ten Seconds Low`
- `Sine Wave`
- `Sine Sub Bass`
- `Throbbing Bass`
- `FM Puls Bass`
- `PWM Hard Bass`
- `Fat Jupi AmbiFall`
- `Operator Two`
- `Alchemists Wavetable`, accepted both with and without the trailing space
  present in factory assets

Twelve additional voices appear in Sensate's free V2.9 MIDI tracks:

- `Sine Ten Seconds`
- `Wobble Buzz Bass`
- `Morphed Sines`
- `Siren`
- `Tau Hollow Bass`
- `Deep Sub Bass`
- `Amped Peak`
- `Torn Up Wobble Bass`
- `Sidechain Ostinato`
- `Upright Studio Bass`
- `Thoughts In Reverse`
- `Deep Atmospheric`

## Track composition and audio pairing

Tactile tracks act as slow, low-frequency accompaniment rather than
note-for-note transcriptions of the paired audio. The companion app starts local
audio playback when the BLE `EC C1` notification confirms vibration has begun,
then forwards pause, resume, and stop events without continuous clock sync.

Across Sensate's free V2.9 tracks, notes are long and sparse. Median note length
is 6.5–11 seconds, and at most two notes sound at once even in files with up to
nine voice tracks. Notes span MIDI numbers 26–55 and concentrate in 36–50,
roughly 65–147 Hz, at velocities near 97–110. Volume shaping uses CC 7
exclusively.

Tracks generally follow one of two styles. Single-voice drones such as
`besens10` and `soundsilence30` use `Sine Ten Seconds Low` on 10–11 second notes
locked to the song's tonic or octave, using CC 7 only for a 2-second fade-in and
a 4-second fade-out because the breathing swell is baked into the sample itself.
In `besens10`'s paired audio, `be_sensate.mp3`, most energy sits in 150–400 Hz
with a 60–150 Hz low-end layer on a matching 10–12 second swell cycle while the
vibration stays on C2 and C3 through chord changes. Multi-voice tracks such as
`avian`, `h2ohm`, and `sunrise` cycle through four to nine voices every 15–30
seconds using 0.5–4 second CC 7 attack and crossfade ramps.

In the Android app's Firebase backend, free sessions are stored in the Firestore
`tracks` collection with `access` set to `free` on the session item or its
parent document. Each item references Cloud Storage paths in the same bucket
used for
[firmware updates](firmware-and-hardware.md#fetching-images-from-firebase):
`audio` for the MP3, `vibe_s2` for the V2.9 Type-1 MIDI file, and `vibe_s2_4`
for the legacy V2.4 Type-0 MIDI file. Storage objects carry `downloadTokens`
metadata for direct `?alt=media&token=<token>` downloads. One exception is
`besens10`, whose MP3 is bundled inside the Android APK at
`assets/be_sensate.mp3`.

## Direct waveform modes

Before opening `/extflash/midi/<name>.mid`, `C0` checks four special names that
bypass the MIDI parser and drive the audio buffer directly. All four were
verified live on hardware 2.9.10 with firmware 0.4.40. Each replies with a
2-byte `EC C0` ACK and no SHA-256; start and stop with `C1` and `C4`, and scale
intensity with `C9`.

- `testSin<Hz>`, such as `testSin40`, generates a real-time pure sine wave at
  the integer frequency parsed by `atoi()` after `testSin`.
- `testRamp<inc>`, such as `testRamp10`, generates a direct linear ramp waveform
  with step `inc`.
- `hightone.wav` generates a 500 Hz certification sine wave.
- `lowtone.wav` generates a low-frequency certification wave.

During direct waveform playback, `READ 2a57` reports state `02` for playing and
advances `position_ms` normally while keeping the previously loaded MIDI track
name.

## Onboard sampler and orchestra internals

Confirmed from V2.9 firmware binaries:

- Rather than synthesizing notes with oscillators, V2.9 plays pre-recorded mono
  PCM [WAV](https://en.wikipedia.org/wiki/WAV) samples over
  [I2S](https://en.wikipedia.org/wiki/I%C2%B2S) at 8000 Hz, 16-bit mono, using
  two 2048-byte ping-pong DMA buffers driven by `ampbufld` and `ampbufch`.
  Master volume is persisted as gain and attenuation in
  [NVS](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/storage/nvs_flash.html)
  and scaled in software into the 16-bit PCM stream.
- The orchestra index at `/extflash/orchestra/info.bin` begins with the 4-byte
  ASCII magic `oasd`, followed by 4 bytes of metadata parameters including the
  instrument count, and per-instrument records mapping each `instrument_name`
  and MIDI note number to a WAV filename.
- Each sample must be a standard RIFF `WAVE` file with uncompressed mono PCM
  data. The engine resamples active note slots on the fly—interpolating or
  undersampling as needed—to 8000 Hz and mixes active slots together.
- Starting in firmware 0.4.40, `midi[parser]` merges tracks chronologically into
  a bounded in-memory event queue and refills from `/extflash/midi/<name>.mid`
  during playback instead of loading the entire file into RAM.
