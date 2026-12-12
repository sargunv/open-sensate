# Generating Tactile Tracks from Audio

Notes on generating Sensate V2.9 [Standard MIDI File](https://midi.org/specs) tactile tracks from arbitrary audio. Sensate does not ship a public generator; the observations and proposed approach below come from analyzing Sensate's 19 free paired MP3 and V2.9 MIDI sessions alongside the playback rules in [midi-and-audio.md](midi-and-audio.md).

## Properties of Sensate's paired tracks

Sensate's tactile tracks are not frame-by-frame audio transcriptions. Across the 19 paired sessions, four patterns stand out:

- Continuous tactile presence: duty cycle is 96–100% on 18 of 19 tracks, and 91% on `templ20`. The transducer stays active from the opening fade-in until the closing fade-out rather than dropping out during quiet passages.
- Slow harmonic grounding instead of melody: 12 of 19 tracks hold a single pitch class for the entire 10–30 minute session, locked to the audio's tonal center. When the audio shifts root slowly, such as alternating D and C every 30 seconds in `soundsilence30` or E and D every 16 seconds in `somnol20`, the MIDI follows that shift cleanly while ignoring fast chord changes and melodies.
- Independent mid-track dynamics: outside the 2-second fade-in and 4–10 second fade-out, mid-track CC 7 does not mirror audio loudness. Instead, CC 7 handles intro and outro fades and 0.5–4 second crossfades between voice sections, while samples such as `Sine Ten Seconds Low` carry a 10-second breathing swell inside the WAV itself.
- Periodic texture rotation: multi-voice tracks rotate through 4–9 voices every 15–30 seconds on repeating cycles for sensory variety rather than syncing switches to audio section boundaries. Even in 9-track files, polyphony caps at two notes, overlapping only during transitions.

### Observed voice ranges and note lengths

Because Sensate plays fixed-length WAV samples rather than looping oscillators, each onboard voice has its own working MIDI octave and typical note length. The ten voices below account for over 90% of notes across the 19 free V2.9 tracks:

| Voice | Observed notes | Median note length | Notes |
| :--- | :--- | ---: | :--- |
| `Sine Ten Seconds Low` | 26, 36–48 | 10 s | Smooth, built-in 10 s breathing swell |
| `Sine Sub Bass` | 48–54 | 10 s | Deep sub sine, voiced one octave higher |
| `Sine Ten Seconds` | 48–55 | 10 s | Smooth 10 s swell, voiced one octave higher |
| `Sine Wave` | 36–43 | 6 s | Clean steady sine |
| `Morphed Sines` | 37–39 | 8 s | Soft shifting sine texture |
| `Throbbing Bass` | 36–48 | 8 s | Rhythmic pulsing low texture |
| `PWM Hard Bass` | 36–48 | 9 s | Richer harmonic pulse |
| `Fat Jupi AmbiFall` | 36–43 | 6 s | Warm synth swell |
| `FM Puls Bass` | 36–38 | 8 s | Modulated rhythmic pulse |
| `Wobble Buzz Bass` | 36–48 | 7 s | Textured vibrato buzz |

Eleven additional voices appear more sparingly in the catalog; see [midi-and-audio.md](midi-and-audio.md#onboard-voices) for the full list.

## Proposed generation approach

Because Sensate's tracks depend on duration, fade boundaries, and slow pitch centers, a generator for arbitrary audio only needs standard FFT and envelope analysis.

### Duration and fade boundaries

Downmixing the input audio to mono at 4000 Hz or 8000 Hz is sufficient because harmonic grounding and bass energy sit below 1000 Hz. Locating the first and last frames above a quiet noise floor such as −45 dBFS gives the active audio span so a 2-second opening CC 7 ramp and a 4–6 second closing ramp finish cleanly inside the audio.

### Slow pitch tracking

A 12-bin [chroma](https://en.wikipedia.org/wiki/Chroma_feature) representation over 40–800 Hz using a ~1-second FFT window, such as 4096 samples at 4000 Hz stepped every 0.25–0.5 seconds, provides roughly 1 Hz resolution for separating low bass fundamentals. Comparing the strongest pitch class against the 12-bin mean gives a tonal-clarity signal that separates pitched music from noise:

- In tonic-lock mode on tonal audio, summing chroma across the whole track yields a single root pitch class, matching 12 of Sensate's 19 free tracks.
- In slow-harmony mode on tonal audio, smoothing chroma over 8–16 second windows with hysteresis—requiring a new pitch class to lead for at least 10–15 seconds before switching—tracks slow root changes like `soundsilence30` and `somnol20` without chasing fast chords.
- On atonal audio such as rain, ocean waves, noise, or spoken voice, low tonal clarity falls back to a fixed base pitch class such as C.

### Optional slow swell modulation

Leaving mid-track CC 7 flat at 127 matches Sensate's own tracks for steady ambient music. For dynamic tracks or non-tonal soundscapes such as ocean waves, mapping a heavily smoothed low-frequency RMS envelope with a 5–15 second time constant into a bounded CC 7 range such as 75–127 lets intensity breathe with the audio without dropping to zero mid-track.

### Voice scheduling and MIDI output

Dividing the active span into 15–45 second sections, or a single section for a drone, and filling each section with back-to-back notes near that voice's natural sample length reproduces the catalog's pacing. Each pitch class `0..11` projects into the voice's octave—36–47 for most voices and 48–59 for `Sine Sub Bass` and `Sine Ten Seconds`—at velocities around 98–120. Section transitions either abut cleanly or overlap by 1–4 seconds with opposing CC 7 fade-out and fade-in ramps so at most two notes sound at once.

The output serializes as [Standard MIDI File](https://midi.org/specs) Format 1 at 480 ticks per beat following [midi-and-audio.md](midi-and-audio.md#midi-file-requirements): Track 0 holds `FF 51` set tempo and `FF 2F` end of track, each unique voice gets its own track beginning with `FF 04` instrument name, and channel events stay limited to Note On `90`, Note Off `80`, and CC 7 `B0 07`. Quantizing CC 7 ramps to roughly 20–50 ms steps keeps files compact for BLE upload on `2a58` and `2a59`.

## Parameters not determined by audio

Duration, fade boundaries, per-voice octave placement, polyphony limits, and MIDI framing can all be derived automatically. The remaining choices reflect listener preference rather than properties of the audio:

| Parameter | Typical options | Role |
| :--- | :--- | :--- |
| Voice palette | Drone, Smooth, Sculpted, or custom voice subset | Picks `Sine Ten Seconds Low` alone, gentle sine and sub voices, or pulsing and modulated basses |
| Audio tracking | Lock to key, Follow slow harmony, Follow swells | Selects global tonic lock vs. 15–30 s root tracking, and whether slow loudness modulates bounded CC 7 |
| Pacing | Slow to active | Scales note duration around each voice's baseline and adjusts voice rotation between roughly 15 and 45 seconds |
| Base pitch | Auto, or C2–C3 override | Fallback pitch for atonal audio or manual key override |
| Intensity | 0–95 | Controlled live over BLE with `C9` on `2a57` rather than baked into the MIDI file; see [ble-protocol.md](ble-protocol.md#playback-volume-rgb-led-and-direct-waveforms-on-2a57) |
