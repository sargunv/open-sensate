# Sensate BLE Protocol and Firmware

Unofficial technical documentation for the Sensate ("Pebble") tactile relaxation device, derived from live Bluetooth probing and static analysis of the Android companion app and firmware images.

## How Sensate works

Sensate is a [Bluetooth Low Energy (BLE)](https://en.wikipedia.org/wiki/Bluetooth_Low_Energy) device that drives an infrasonic bone-conduction transducer. Audible soundscapes play on the phone or computer while Sensate receives control commands over BLE and generates synchronized vibrations on its own.

All playback, track management, LED, and battery commands run unencrypted over [GATT](https://learn.adafruit.com/introduction-to-bluetooth-low-energy/gatt), BLE's service-and-characteristic model for reading, writing, and subscribing to data. No OS Bluetooth pairing, bonding, or cloud account is required.

Vibration tracks are stored on the device's flash filesystem as [Standard MIDI Files](https://midi.org/specs) and rendered locally through an onboard sample bank. The firmware also supports real-time sine and ramp waveforms without uploading a MIDI file.

## Hardware generations

- **V2.9** (hardware 2.9.x, firmware 0.4.x) uses a single [ESP32-S3](https://www.espressif.com/en/products/socs/esp32-s3) with external Quad-SPI flash and exposes a custom GATT service (`1813`) with characteristics `2a55` through `2a5b`. These docs focus on V2.9, verified live on hardware 2.9.10 with firmware 0.4.40 and checked statically through firmware 0.4.43.
- **V1, V2.3, and V2.4** used an older dual-microcontroller design pairing a Nordic nRF52 for Bluetooth with an STM32 for audio, multiplexing commands over two stream characteristics (`fff1` and `fff2`). Those revisions are documented separately in [docs/legacy-protocol.md](docs/legacy-protocol.md) from static analysis only.

## Quickstart (V2.9)

To vibrate a Sensate V2.9 without uploading a MIDI file:

1. Hold the power button until the LED lights up.
2. Scan for a BLE device whose local name starts with `BioSelf ` (firmware 0.4.41 and earlier) or `Sensate ` (firmware 0.4.42 and later).
3. Connect directly over GATT without OS Bluetooth pairing, request an [MTU](https://en.wikipedia.org/wiki/Maximum_transmission_unit) (maximum packet size) of 512 bytes, and enable notifications on characteristic `2a57` (`00002a57-0000-1000-8000-00805f9b34fb`).
4. Write the commands below to `2a57`, waiting for each notification reply with about 40 ms between writes:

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

- [BLE protocol (V2.9)](docs/ble-protocol.md): discovery, GATT characteristics, response framing, commands for `2a55`–`2a5b`, live playback status, and MIDI upload and deletion.
- [MIDI format and audio engine](docs/midi-and-audio.md): Standard MIDI File Type 1 rules, supported events, the nine onboard voices, direct waveform modes, and the 8 kHz WAV sample engine.
- [Firmware, hardware, and OTA](docs/firmware-and-hardware.md): ESP32-S3 architecture, Secure Boot v2 constraints, firmware version history (0.4.31–0.4.43), GPIO pinout, external flash layout, and Firebase/BLE updates.
- [Legacy protocol (V1 / V2.3 / V2.4)](docs/legacy-protocol.md): static-only notes for the older nRF52 and STM32 stream protocol and V2.4 MIDI format.

## Evidence levels

Where a distinction matters, the docs note how a behavior was established:

- Verified on hardware means tested live over BLE against Sensate V2.9 (hardware 2.9.10, firmware 0.4.40).
- From firmware means confirmed by static inspection of firmware binaries (V2.9 0.4.31–0.4.43 or legacy images).
- From Android app means derived from static inspection of `com.bioself.sensatepebble` v1.9.9.4 and not tested on hardware.
