import { describe, expect, it } from "vite-plus/test";

import { buildSensateMidi, parseAndValidateSensateMidi } from "../midi";
import {
  encodeAsciiCommand,
  encodeOtaInit,
  inspectFirmwareImage,
  isFirmwareAtLeast,
  isReplyTo,
  OPCODE,
  parseBatteryTelemetry,
  parseLedState,
  parsePlaybackStatus,
  parseTrackListPayload,
  sanitizeTrackName,
} from "../protocol";
import {
  analyzeMono4kHz,
  generateTactileFromAnalysis,
} from "../tactile-generator";

describe("protocol framing codecs", () => {
  it("parses READ 2a57 playback status", () => {
    // 02 CF070000 "besens10" 00 -> Playing, 1999 ms, besens10
    const payload = new Uint8Array([
      0x02, 0xcf, 0x07, 0x00, 0x00, 0x62, 0x65, 0x73, 0x65, 0x6e, 0x73, 0x31,
      0x30, 0x00,
    ]);
    expect(parsePlaybackStatus(payload)).toEqual({
      state: "playing",
      positionMs: 1999,
      loadedTrack: "besens10",
    });
  });

  it("parses ED A2 battery telemetry", () => {
    // ED A2 45 01 5A 0F -> 69%, USB connected, 3930 mV
    const payload = new Uint8Array([0xed, 0xa2, 0x45, 0x01, 0x5a, 0x0f]);
    expect(parseBatteryTelemetry(payload)).toEqual({
      percent: 69,
      usbConnected: true,
      millivolts: 3930,
    });
  });

  it("parses EB CC RGB LED response", () => {
    const payload = new Uint8Array([0xeb, 0xcc, 0x00, 0x28, 0x28, 0x01]);
    expect(parseLedState(payload)).toEqual({ r: 0, g: 40, b: 40, mode: 1 });
  });

  it("strips EC C7 header and trailing NUL from ListTracks JSON", () => {
    const body = new TextEncoder().encode('["besens10","fore20"]');
    const raw = new Uint8Array(2 + body.length + 1);
    raw[0] = 0xec;
    raw[1] = 0xc7;
    raw.set(body, 2);
    raw[raw.length - 1] = 0x00;
    expect(parseTrackListPayload(raw)).toEqual(["besens10", "fore20"]);
  });

  it("sanitizes track names to avoid dots hidden by ListTracks", () => {
    expect(sanitizeTrackName("my.song v2.mid")).toBe("my_song_v2");
  });

  it("compares firmware semver and encodes OTA init", () => {
    expect(isFirmwareAtLeast("0.4.43", 0, 4, 43)).toBe(true);
    expect(isFirmwareAtLeast("0.4.40", 0, 4, 43)).toBe(false);
    expect(Array.from(encodeOtaInit(1052672, 500))).toEqual([
      0xd5, 0x00, 0x10, 0x10, 0x00, 0xf4, 0x01,
    ]);
    expect(
      Array.from(encodeAsciiCommand(OPCODE.selectTrack, "testSin40")),
    ).toEqual([0xc0, 0x74, 0x65, 0x73, 0x74, 0x53, 0x69, 0x6e, 0x34, 0x30]);
  });

  it("validates ESP32-S3 header and Secure Boot v2 trailer", () => {
    const img = new Uint8Array(4096 + 512);
    const view = new DataView(img.buffer);
    img[0] = 0xe9;
    view.setUint16(12, 9, true);
    view.setUint32(0x20, 0xabcd5432, true);
    img.set(new TextEncoder().encode("0.4.43"), 0x20 + 16);
    img.set(new TextEncoder().encode("sensatefw"), 0x20 + 48);
    img[img.length - 4096] = 0xe7;
    img[img.length - 4096 + 1] = 0x02;

    const info = inspectFirmwareImage(img);
    expect(info.validEsp32S3).toBe(true);
    expect(info.hasSecureBootSignature).toBe(true);
    expect(info.appVersion).toBe("0.4.43");
    expect(info.projectName).toBe("sensatefw");
    expect(info.warnings).toEqual([]);
  });
});

describe("MIDI writer/validator and 24-triad tactile generator", () => {
  it("round-trips a compliant Type-1 Sensate MIDI file", () => {
    const bytes = buildSensateMidi([
      {
        instrumentName: "Sine Ten Seconds Low",
        notes: [
          { startSec: 2, endSec: 12, note: 36, velocity: 98 },
          { startSec: 12, endSec: 22, note: 36, velocity: 98 },
        ],
        cc7: [
          { timeSec: 2, value: 0 },
          { timeSec: 4, value: 127 },
          { timeSec: 18, value: 127 },
          { timeSec: 22, value: 0 },
        ],
      },
    ]);
    const parsed = parseAndValidateSensateMidi(bytes);
    expect(parsed.errors).toEqual([]);
    expect(parsed.format).toBe(1);
    expect(parsed.voices).toEqual(["Sine Ten Seconds Low"]);
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.notes[0]?.note).toBe(36);
  });

  it("detects G minor triad root and produces a valid Sensate MIDI", () => {
    const sr = 4000;
    const durSec = 24;
    const samples = new Float32Array(sr * durSec);
    // G minor triad (G2=98 Hz, Bb2=116.54 Hz louder than root, D3=146.83 Hz)
    for (let i = 0; i < samples.length; i++) {
      const t = i / sr;
      samples[i] =
        0.3 * Math.sin(2 * Math.PI * 98.0 * t) +
        0.5 * Math.sin(2 * Math.PI * 116.54 * t) +
        0.35 * Math.sin(2 * Math.PI * 146.83 * t);
    }
    const analysis = analyzeMono4kHz(samples);
    expect(analysis.isAtonal).toBe(false);
    expect(analysis.globalPitchClass).toBe(7); // G

    const generated = generateTactileFromAnalysis(analysis, {
      preset: "drone",
      tracking: "lock",
      swells: false,
      fallbackPitchClass: null,
    });
    expect(generated.resolvedPitchName).toBe("G");
    const parsed = parseAndValidateSensateMidi(generated.midiBytes);
    expect(parsed.errors).toEqual([]);
    expect(parsed.notes.every((n) => n.note === 43)).toBe(true); // G2
  });

  it("tracks a slow D-to-C root alternation with Viterbi DP", () => {
    const sr = 4000;
    const durSec = 60;
    const samples = new Float32Array(sr * durSec);
    // 0..30s D2 (73.42 Hz) + A2 (110 Hz), 30..60s C2 (65.41 Hz) + G2 (98 Hz)
    for (let i = 0; i < samples.length; i++) {
      const t = i / sr;
      if (t < 30) {
        samples[i] =
          0.5 * Math.sin(2 * Math.PI * 73.42 * t) +
          0.35 * Math.sin(2 * Math.PI * 110.0 * t);
      } else {
        samples[i] =
          0.5 * Math.sin(2 * Math.PI * 65.41 * t) +
          0.35 * Math.sin(2 * Math.PI * 98.0 * t);
      }
    }
    const analysis = analyzeMono4kHz(samples);
    const generated = generateTactileFromAnalysis(analysis, {
      preset: "drone",
      tracking: "harmony",
      swells: false,
      fallbackPitchClass: null,
    });
    const firstNote = generated.notes[0];
    const lastNote = generated.notes[generated.notes.length - 1];
    expect((firstNote?.note ?? 0) % 12).toBe(2); // D
    expect((lastNote?.note ?? 0) % 12).toBe(0); // C
  });

  it("falls back cleanly on atonal noise", () => {
    const sr = 4000;
    const samples = new Float32Array(sr * 20);
    // Deterministic pseudo-random white noise
    let seed = 123456789;
    for (let i = 0; i < samples.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      samples[i] = (seed / 0xffffffff) * 2 - 1;
    }
    const analysis = analyzeMono4kHz(samples);
    expect(analysis.isAtonal).toBe(true);

    const generated = generateTactileFromAnalysis(analysis, {
      preset: "drone",
      tracking: "lock",
      swells: true,
      fallbackPitchClass: null,
    });
    expect(generated.pitchModeUsed).toBe("atonal-fallback");
    expect(generated.resolvedPitchName).toBe("C");
  });
});

describe("isReplyTo", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it("accepts an acknowledgement that echoes the opcode", () => {
    expect(isReplyTo("playback", bytes(0xc1), bytes(0xec, 0xc1))).toBe(true);
    expect(isReplyTo("playback", bytes(0xca), bytes(0xe9, 0xca, 40))).toBe(
      true,
    );
  });

  it("rejects a stale value delivered as a notification", () => {
    expect(isReplyTo("otaControl", bytes(0xd2), bytes(0, 0, 0, 0, 0))).toBe(
      false,
    );
    expect(isReplyTo("playback", bytes(0xc1), bytes(1, 0, 0, 0, 0))).toBe(
      false,
    );
  });

  it("rejects the reply to a different command", () => {
    expect(isReplyTo("playback", bytes(0xc2), bytes(0xec, 0xc1))).toBe(false);
    expect(
      isReplyTo("otaControl", bytes(0xd1), bytes(0xec, 0xe3, 0x32, 0x2e)),
    ).toBe(false);
  });

  it("matches info queries by their reply type", () => {
    expect(
      isReplyTo("otaControl", bytes(0xd2), bytes(0xec, 0xe3, 0x32, 0x2e)),
    ).toBe(true);
    expect(isReplyTo("otaControl", bytes(0xd1), bytes(0xec, 0xe2, 0x30))).toBe(
      true,
    );
    expect(isReplyTo("otaControl", bytes(0xda), bytes(0xec, 0xee, 0x61))).toBe(
      true,
    );
  });

  it("accepts errors whatever they echo", () => {
    expect(isReplyTo("playback", bytes(0xc1), bytes(0xfb))).toBe(true);
    expect(isReplyTo("playback", bytes(0xc0, 0x61), bytes(0xf9, 0xc0))).toBe(
      true,
    );
  });

  it("matches upload chunks by their first byte", () => {
    expect(isReplyTo("fileData", bytes(0x4d, 0x54), bytes(0xec, 0x4d))).toBe(
      true,
    );
  });

  it("accepts the OTA init acknowledgement by its last byte", () => {
    expect(isReplyTo("otaControl", bytes(0xd5, 1, 2), bytes(0, 0xd5))).toBe(
      true,
    );
  });
});
