# Generating Tactile Tracks from Audio

Notes on generating Sensate V2.9 [Standard MIDI File](https://midi.org/specs)
tactile tracks from arbitrary audio. Sensate does not ship a public generator;
the observations and approach below come from analyzing Sensate's 19 free paired
MP3 and V2.9 MIDI sessions alongside [midi-and-audio.md](midi-and-audio.md).

## Properties of Sensate's paired tracks

Sensate's official MIDI files are hand-authored in a DAW. They carry Logic Pro
export headers with manual key signatures and song tempos from 40 to 138 BPM,
hand-typed track labels such as `F#1` and `C#1`, and per-voice velocity
balances. Even two lengths of the same track diverge: `h2ohm10` alternates `F#`
and `C#` with velocities from 114 to 127, whereas `h2ohm20` holds `F#` at
velocity 98.

Across the 19 paired sessions, four patterns stand out:

- Duty cycle is 96–100% on 18 of 19 tracks, and 91% on `templ20`. Vibration
  stays active from the opening fade-in until the closing fade-out rather than
  dropping out during quiet passages.
- Twelve of 19 tracks hold a single pitch class for the entire 10–30 minute
  session, locked to the audio's tonal center. Slow root shifts such as
  `soundsilence30` alternating D and C every 30 seconds or `somnol20`
  alternating E and D every 16 seconds are tracked cleanly, while fast chord
  changes and melodies are ignored.
- Outside the 2-second fade-in and 4–10 second fade-out, mid-track CC 7 does not
  mirror audio loudness. It handles intro and outro fades and 0.5–4 second
  crossfades between voice sections, while samples such as
  `Sine Ten Seconds Low` carry a 10-second breathing swell inside the WAV
  itself.
- Multi-voice tracks rotate through 4–9 voices every 15–30 seconds on repeating
  cycles rather than syncing switches to audio section boundaries, capping
  polyphony at two notes during transitions.

### Observed voice ranges and note lengths

Because Sensate plays fixed-length WAV samples rather than looping oscillators,
each onboard voice has its own working MIDI octave, natural note length, and
relative loudness. The ten voices below account for over 90% of notes across the
19 free V2.9 tracks:

| Voice                  | Observed notes | Median note length | Median velocity | Character                                   |
| :--------------------- | :------------- | -----------------: | --------------: | :------------------------------------------ |
| `Sine Ten Seconds Low` | 26, 36–48      |               10 s |              98 | Smooth, built-in 10 s breathing swell       |
| `Sine Sub Bass`        | 48–54          |               10 s |              98 | Deep sub sine, voiced one octave higher     |
| `Sine Ten Seconds`     | 48–55          |               10 s |              98 | Smooth 10 s swell, voiced one octave higher |
| `Sine Wave`            | 36–43          |                6 s |              98 | Clean steady sine                           |
| `Morphed Sines`        | 37–39          |                8 s |             110 | Soft shifting sine texture                  |
| `Throbbing Bass`       | 36–48          |                8 s |              98 | Rhythmic pulsing low texture                |
| `PWM Hard Bass`        | 36–48          |                9 s |              98 | Richer harmonic pulse                       |
| `Fat Jupi AmbiFall`    | 36–43          |                6 s |             110 | Warm synth swell                            |
| `FM Puls Bass`         | 36–38          |                8 s |             127 | Modulated rhythmic pulse                    |
| `Wobble Buzz Bass`     | 36–48          |                7 s |             122 | Textured vibrato buzz                       |

Eleven additional voices appear more sparingly in the catalog; see
[midi-and-audio.md](midi-and-audio.md#onboard-voices) for the full list.

## Proposed generation approach

Because Sensate's tracks depend on duration, fade boundaries, and slow pitch
centers, a generator for arbitrary audio only needs standard FFT and envelope
analysis.

### Duration and fade boundaries

Downmixing to mono at 4000 Hz or 8000 Hz is sufficient because harmonic
grounding and bass energy sit below 1000 Hz. Locating the first and last frames
above a noise floor such as −35 dB relative to the 95th-percentile RMS level
sets the active span so a 2-second opening CC 7 ramp and a 4–6 second closing
ramp finish inside the audio.

### Slow pitch tracking

A bass-weighted 12-bin [chroma](https://en.wikipedia.org/wiki/Chroma_feature)
analysis over 40–800 Hz with a ~1-second FFT window, such as 4096 samples at
4000 Hz stepped every 0.25 seconds, gives roughly 1 Hz resolution for bass
fundamentals while down-weighting upper harmonics above 250 Hz.

Scoring each frame's log-compressed chroma against the 24 major and minor triad
templates, taking the stronger of major or minor per root, avoids raw
peak-picking errors where a loud minor third or fifth overrides the chord root.
One triad model covers all three cases:

- Tonic lock, the default for most music, averages the 12 root scores across the
  active span and holds the highest-scoring pitch class.
- Slow-harmony tracking runs zero-phase
  [Viterbi dynamic programming](https://en.wikipedia.org/wiki/Viterbi_algorithm)
  over the 12 per-frame root scores with a switch penalty large enough to ignore
  brief chords while placing transitions without causal lag when the root shifts
  for 15–30 seconds.
- Atonal audio such as rain, ocean waves, pink noise, or speech yields a flat
  profile whose top-to-median triad contrast sits near 0.01–0.04, compared to
  0.12 and higher on tonal tracks, falling back cleanly to a fixed pitch class
  such as C.

### Optional slow swell modulation

Leaving mid-track CC 7 flat at 127 matches Sensate's steady ambient catalog. For
dynamic non-ambient audio such as ocean waves, mapping a low-pass smoothed
low-frequency RMS envelope with a 5–15 second time constant into a bounded CC 7
range such as 75–127 lets intensity breathe without dropping to zero mid-track.

### Voice scheduling and MIDI output

Dividing the active span into ~25-second sections, or a single section for a
drone, and filling each section with back-to-back notes matching that voice's
natural sample length preserves each sample's built-in envelope without cutting
it short or leaving silence. Each pitch class `0..11` maps into the voice's
octave, 36–47 for most voices and 48–59 for `Sine Sub Bass` and
`Sine Ten Seconds`, at the catalog's median velocity. Transitions abut cleanly
or overlap by 1–4 seconds with opposing CC 7 ramps so at most two notes sound at
once.

The result serializes as Format 1 MIDI at 480 ticks per beat following
[midi-and-audio.md](midi-and-audio.md#midi-file-requirements), with CC 7 ramps
quantized to roughly 20–50 ms steps to keep BLE uploads compact.

## Benchmark against Sensate's free catalog

Evaluated across all 19 free MP3s with uniform settings—automatic base pitch,
swell modulation off, no per-track tuning, a Viterbi switch penalty of 4.0 at 4
Hz for slow-harmony mode, and the Drone palette on the 5 single-voice tracks vs.
Sculpted on the 14 multi-voice tracks:

- Tonic lock matches the official primary root on all 19 of 19 tracks: 100%
  exact pitch-class match across all 12 single-pitch tracks and primary-root
  lock across all 7 multi-pitch tracks, averaging 84.4% exact match and 93.1%
  unison, fourth, or fifth consonance.
- Slow-harmony tracking follows `soundsilence30`'s 30-second D and C alternation
  at 96% exact agreement and holds 94–100% agreement on steady tracks such as
  `atpeace10`, `sunrise10`, and `templ20`. On chordal songs where Sensate holds
  one tonic over changing chords, such as `besens10`, slow-harmony mode follows
  the chords instead, making tonic lock the safer default.
- Generated files match the official 99–100% duty cycle, stay within the 2-note
  polyphony ceiling, and serialize to 1–2 KB for drones and 8–24 KB for 10–30
  minute multi-voice tracks.
- Remaining differences reflect DAW-level composition choices: specific voice
  sequences and switch timings, octave steps such as `besens10` alternating C2
  and C3, deliberate tonic-fifth-fourth movement over static drones such as
  `avian10`, and counter-bass lines such as `somnol20` alternating E and D
  beneath a C, G, and Em pad.

## Parameters not determined by audio

Duration, fade boundaries, per-voice octave, velocity, and note-length
calibration, polyphony limits, and MIDI framing can all be derived
automatically. The remaining generation inputs are listener preferences:

| Parameter        | Options                                   | When it matters                                                         |
| :--------------- | :---------------------------------------- | :---------------------------------------------------------------------- |
| Voice palette    | Drone, Smooth, Sculpted, or custom subset | Single-voice swell vs. rotating sine or pulsing textures                |
| Pitch tracking   | Lock to key, Follow slow harmony          | Holding a single tonic over chords vs. tracking 15–30 s root shifts     |
| Swell modulation | Off, On                                   | Optional bounded CC 7 breathing for dynamic audio such as ocean waves   |
| Fallback pitch   | Auto, or C2–C3 override                   | Pitch choice when input audio is atonal, such as rain, noise, or speech |

Playback intensity is controlled live over BLE with `C9` on `2a57` rather than
baked into the MIDI file; see
[ble-protocol.md](ble-protocol.md#playback-volume-rgb-led-and-direct-waveforms-on-2a57).
