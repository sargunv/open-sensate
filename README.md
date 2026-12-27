# Sensate BLE Protocol and Firmware

Unofficial technical documentation for the Sensate tactile relaxation device,
derived from live Bluetooth probing on hardware 2.9.10 with firmware 0.4.40 and
static analysis of firmware 0.4.31–0.4.43 and Android app
`com.bioself.sensatepebble` v1.9.9.4.

## Open Sensate

[Open Sensate](https://code.sargunv.dev/open-sensate/) plays free sessions,
pairs audio with vibration tracks, creates new tracks from local recordings and
manages V2.9 devices over Bluetooth. It runs on Android, iOS and the web. The
website needs Web Bluetooth, such as Chrome or Edge on desktop or Android.

Turn on the Sensate and choose **Connect**. Try a built-in tone or choose a
session. If a track is missing, download the linked vibration file and choose it
in the app. To make your own, open **Create**, pick audio and adjust the
preview. You can save the MIDI without a Sensate. Audio analysis runs locally.

### Install on Android

Get the signed APK from
[GitHub Releases](https://github.com/sargunv/open-sensate/releases). The
floating [nightly](https://github.com/sargunv/open-sensate/releases/tag/nightly)
tracks main. Stable releases use `android-vX.Y.Z` tags.

- **Obtainium** —
  [track stable releases](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22dev.sargunv.sensate%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fsargunv%2Fopen-sensate%22%2C%22author%22%3A%22sargunv%22%2C%22name%22%3A%22Open%20Sensate%22%2C%22preferredApkIndex%22%3A0%2C%22additionalSettings%22%3A%22%7B%5C%22includePrereleases%5C%22%3Afalse%2C%5C%22fallbackToOlderReleases%5C%22%3Atrue%2C%5C%22releaseTitleAsVersion%5C%22%3Atrue%2C%5C%22versionDetection%5C%22%3Atrue%2C%5C%22apkFilterRegEx%5C%22%3A%5C%22%5EOpen-Sensate-%5B0-9%5D%2B%5C%5C%5C%5C.%5B0-9%5D%2B%5C%5C%5C%5C.%5B0-9%5D%2B%5C%5C%5C%5C.apk%24%5C%22%2C%5C%22autoApkFilterByArch%5C%22%3Atrue%2C%5C%22trackOnly%5C%22%3Afalse%7D%22%2C%22overrideSource%22%3Anull%7D)
  or
  [track nightlies](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22dev.sargunv.sensate%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fsargunv%2Fopen-sensate%22%2C%22author%22%3A%22sargunv%22%2C%22name%22%3A%22Open%20Sensate%22%2C%22preferredApkIndex%22%3A0%2C%22additionalSettings%22%3A%22%7B%5C%22includePrereleases%5C%22%3Atrue%2C%5C%22fallbackToOlderReleases%5C%22%3Atrue%2C%5C%22releaseTitleAsVersion%5C%22%3Atrue%2C%5C%22versionDetection%5C%22%3Atrue%2C%5C%22apkFilterRegEx%5C%22%3A%5C%22%5EOpen-Sensate-nightly%5C%5C%5C%5C.apk%24%5C%22%2C%5C%22autoApkFilterByArch%5C%22%3Atrue%2C%5C%22trackOnly%5C%22%3Afalse%7D%22%2C%22overrideSource%22%3Anull%7D).
- **F-Droid** — after the first stable release, open the
  [Open Sensate repository](https://code.sargunv.dev/open-sensate/repo/) or scan
  its QR code with the F-Droid client.

  <a href="https://code.sargunv.dev/open-sensate/repo/"><img src="https://code.sargunv.dev/open-sensate/repo/index.png" width="160" alt="Add the Open Sensate repository to F-Droid"></a>

All three channels use the same application ID and
[signing key](docs/releases.md#signing-and-recovery). A debug installation needs
to be uninstalled before switching to signed builds.

### Development

Install [mise](https://mise.jdx.dev), then run `mise install` and
`mise run catalog`. Without `FIREBASE_API_KEY` this creates an empty catalog.
Tones, local files and generation work without it. With a key, the build queries
free catalog entries and official firmware metadata. Only links and metadata go
into the apps. Regenerate the catalog before building to refresh it.

| Task          | Command                           | Requirements                                                                                                |
| ------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Web           | `mise run dev`                    | Open `http://127.0.0.1:8000` after the build                                                                |
| GitHub Pages  | `mise run build`                  | Publish the entire `dist/` directory, including `analysis/`                                                 |
| Android       | `mise run android`                | Android SDK 37 and `ANDROID_HOME`. Install the APK from `androidApp/build/outputs/apk/debug/` on Android 8+ |
| iOS Simulator | `mise run ios`                    | Apple silicon Mac with Xcode 26.4.1 or compatible                                                           |
| iPhone        | `mise run xcode`                  | Open `iosApp/OpenSensate.xcodeproj`, choose a signing team and run on iOS 18+                               |
| Checks        | `mise run check`, `mise run test` | Formatting, workflow lint and common JVM tests                                                              |

Run builds inside the mise environment. The Xcode build phase calls the Gradle
wrapper and requires a JDK on its path. The Swift renderer and Xcode project are
generated. Kotlin 2.4.21 and ComposeSwiftUI 1.0 keep the app buildable with
Xcode 26. The Pages workflow deploys from main. Pull request builds use the
empty catalog and have no Firebase credentials.

See [Mobile releases](docs/releases.md) for Android signing, F-Droid and
TestFlight.

### Architecture

`core` implements V2.9 once. Kable supplies platform Bluetooth operations. One
connection serializes complete transactions, matches notifications to commands
and verifies uploads before committing them. The player follows the device's
playback state, including button presses. Each app plays its own soundscape. The
device and host have independent clocks.

The shared analyzer takes mono 4 kHz PCM. The web build runs it in a separate
Wasm worker so the UI and Bluetooth callbacks remain responsive. The phone apps
use native decoders and background coroutines. Settings reuse the analysis.

`presentation` shares form behavior and state through the Compose runtime.
Android uses Material 3 Expressive, iOS uses
[ComposeSwiftUI](https://github.com/NucleusFramework/ComposeSwiftUI), and the
[Kilua](https://kilua.dev/) site uses HTML controls and IndexedDB.

Hardware validation needs a physical Sensate. Check reconnect, button pause,
soundscape playback with the screen locked and track upload on each phone.
Firmware updates require 500-byte writes. Use only an official V2.9 image and
keep the app open until reboot. The app checks the image structure. The device
authenticates the signature.

## How Sensate works

Sensate is a
[Bluetooth Low Energy (BLE)](https://en.wikipedia.org/wiki/Bluetooth_Low_Energy)
device that drives an infrasonic bone-conduction transducer. Audible soundscapes
play on the phone or computer while Sensate receives control commands over BLE
and generates synchronized vibrations on its own.

All playback, track management, LED, and battery commands run unencrypted over
[GATT](https://learn.adafruit.com/introduction-to-bluetooth-low-energy/gatt),
BLE's service-and-characteristic model for reading, writing, and subscribing to
data. No OS Bluetooth pairing, bonding, or cloud account is required.

Vibration tracks are stored on the device's flash filesystem as
[Standard MIDI Files](https://midi.org/specs) and rendered locally through an
onboard sample bank. The firmware also supports real-time sine and ramp
waveforms without uploading a MIDI file.

## Hardware generations

- **V2.9** covers hardware 2.9.x and firmware 0.4.x. It uses a single
  [ESP32-S3](https://www.espressif.com/en/products/socs/esp32-s3) with external
  Quad-SPI flash and exposes custom GATT service `1813` with characteristics
  `2a55` through `2a5b`. These docs focus on V2.9.
- **V1, V2.3, and V2.4** used an older dual-microcontroller design pairing a
  Nordic nRF52 for Bluetooth with an STM32 for audio, multiplexing commands over
  two stream characteristics, `fff1` and `fff2`. Those revisions are documented
  separately in [docs/legacy-protocol.md](docs/legacy-protocol.md) from static
  analysis only.

## V2.9 quickstart

To vibrate a Sensate V2.9 without uploading a MIDI file:

1. Hold the power button until the LED lights up.
2. Scan for a BLE device whose local name starts with `BioSelf ` on firmware
   0.4.41 and earlier, or `Sensate ` on firmware 0.4.42 and later.
3. Connect directly over GATT without OS Bluetooth pairing, request a 512-byte
   [MTU](https://en.wikipedia.org/wiki/Maximum_transmission_unit) for larger
   writes, and enable notifications on characteristic `2a57`, full UUID
   `00002a57-0000-1000-8000-00805f9b34fb`.
4. Write the commands below to `2a57`, waiting for each notification reply with
   about 40 ms between writes:

```text
# 1. Set intensity to 20 (range 0..95)
WRITE  2a57  C9 14
NOTIFY 2a57  EC C9

# 2. Select a direct 40 Hz sine wave (or "besens10" for a factory MIDI track)
WRITE  2a57  C0 74 65 73 74 53 69 6E 34 30   # "testSin40"
NOTIFY 2a57  EC C0

# 3. Start playback
WRITE  2a57  C1
NOTIFY 2a57  EC C1

# 4. Stop playback
WRITE  2a57  C4
NOTIFY 2a57  EC C4
```

## Contents

- [V2.9 BLE protocol](docs/ble-protocol.md): discovery, GATT characteristics,
  response framing, commands for `2a55`–`2a5b`, live playback status, and MIDI
  upload and deletion.
- [MIDI format and audio engine](docs/midi-and-audio.md): Standard MIDI File
  Type 1 rules, supported events, onboard voices, track composition and audio
  pairing, direct waveform modes, and the 8 kHz WAV sample engine.
- [Generating tactile tracks from audio](docs/tactile-generation.md): analysis
  of Sensate's paired tracks, per-voice note ranges, and a proposed approach for
  generating V2.9 vibration MIDI from arbitrary audio.
- [Firmware, hardware, and OTA](docs/firmware-and-hardware.md): ESP32-S3
  architecture, Secure Boot v2, firmware version history for 0.4.31–0.4.43, GPIO
  pinout, external flash layout, and Firebase/BLE updates.
- [Legacy protocol for V1, V2.3, and V2.4](docs/legacy-protocol.md): static-only
  notes for the older nRF52 and STM32 stream protocol and V2.4 MIDI format.
