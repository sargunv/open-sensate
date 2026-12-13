/**
 * Sensate V2.9 BLE GATT protocol constants, framing codecs, voice catalog,
 * and ESP32-S3 firmware image header inspection.
 */

export const SENSATE_SERVICE_UUID = "00001813-0000-1000-8000-00805f9b30fb";

export const CHAR_UUIDS = {
  otaControl: "00002a55-0000-1000-8000-00805f9b34fb",
  otaData: "00002a56-0000-1000-8000-00805f9b34fb",
  playback: "00002a57-0000-1000-8000-00805f9b34fb",
  fileControl: "00002a58-0000-1000-8000-00805f9b34fb",
  fileData: "00002a59-0000-1000-8000-00805f9b34fb",
  devControl: "00002a5a-0000-1000-8000-00805f9b34fb",
  listTracks: "00002a5b-0000-1000-8000-00805f9b34fb",
} as const;

export type CharacteristicKey = keyof typeof CHAR_UUIDS;

export const CHAR_SHORT_NAME: Record<CharacteristicKey, string> = {
  otaControl: "2a55",
  otaData: "2a56",
  playback: "2a57",
  fileControl: "2a58",
  fileData: "2a59",
  devControl: "2a5a",
  listTracks: "2a5b",
};

export const STATUS_CODE = {
  fileVersion: 0xe0,
  volumeQuery: 0xe9,
  ledQuery: 0xeb,
  ok: 0xec,
  batteryTelemetry: 0xed,
  fileSha256: 0xef,
  midiReadError: 0xf7,
  retryableSelectError: 0xf8,
  trackNotFound: 0xf9,
  batteryTooLow: 0xfb,
  unsupportedOpcode: 0xff,
} as const;

export const OPCODE = {
  // 2a55 OTA_Control & info
  getFirmwareVersion: 0xd1,
  getHardwareVersion: 0xd2,
  otaInit: 0xd5,
  otaReset: 0xd6,
  otaApply: 0xd8,
  otaReboot: 0xd9,
  getSerialId: 0xda,

  // 2a57 PLAYBACK
  selectTrack: 0xc0,
  play: 0xc1,
  pause: 0xc2,
  stop: 0xc4,
  resume: 0xc5,
  setIntensity: 0xc9,
  getIntensity: 0xca,
  setLed: 0xcb,
  getLed: 0xcc,
  loop: 0xcd,

  // 2a58 FILE_Control
  uploadStart: 0xb0,
  setFileName: 0xb2,
  setFileVersion: 0xb3,
  getFileVersion: 0xb4,
  deleteTrack: 0xb5,
  uploadCommitOrReset: 0xb6,
  getFileSha256: 0xb7,

  // 2a5a DEVCONTROL
  getBatteryTelemetry: 0xa2,

  // 2a5b ListTracks
  listTracks: 0xc7,
} as const;

export const MAX_INTENSITY = 95;
export const MIDI_CHUNK_SIZE = 256;
export const OTA_CHUNK_SIZE = 500;
export const CMD_PACING_MS = 40;
export const OTA_PACING_MS = 20;

export type PlaybackStateCode = "unknown" | "stopped" | "playing" | "paused";

export interface PlaybackStatus {
  state: PlaybackStateCode;
  positionMs: number;
  loadedTrack: string;
}

export interface BatteryTelemetry {
  percent: number;
  usbConnected: boolean;
  millivolts: number;
}

export type LedMode = 0 | 1 | 2;

export interface RgbLedState {
  r: number;
  g: number;
  b: number;
  mode: LedMode;
}

export interface VoiceSpec {
  name: string;
  baseOctaveMidi: number;
  naturalDurSec: number;
  velocity: number;
  verifiedLive: boolean;
  character: string;
}

export const VOICE_CATALOG: readonly VoiceSpec[] = [
  {
    name: "Sine Ten Seconds Low",
    baseOctaveMidi: 36,
    naturalDurSec: 10,
    velocity: 98,
    verifiedLive: true,
    character: "Smooth, built-in 10 s breathing swell",
  },
  {
    name: "Sine Sub Bass",
    baseOctaveMidi: 48,
    naturalDurSec: 10,
    velocity: 98,
    verifiedLive: true,
    character: "Deep sub sine, voiced one octave higher",
  },
  {
    name: "Sine Ten Seconds",
    baseOctaveMidi: 48,
    naturalDurSec: 10,
    velocity: 98,
    verifiedLive: false,
    character: "Smooth 10 s swell, voiced one octave higher",
  },
  {
    name: "Sine Wave",
    baseOctaveMidi: 36,
    naturalDurSec: 6,
    velocity: 98,
    verifiedLive: true,
    character: "Clean steady sine",
  },
  {
    name: "Morphed Sines",
    baseOctaveMidi: 36,
    naturalDurSec: 8,
    velocity: 110,
    verifiedLive: false,
    character: "Soft shifting sine texture",
  },
  {
    name: "Throbbing Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 8,
    velocity: 98,
    verifiedLive: true,
    character: "Rhythmic pulsing low texture",
  },
  {
    name: "PWM Hard Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 9,
    velocity: 98,
    verifiedLive: true,
    character: "Richer harmonic pulse",
  },
  {
    name: "Fat Jupi AmbiFall",
    baseOctaveMidi: 36,
    naturalDurSec: 6,
    velocity: 110,
    verifiedLive: true,
    character: "Warm synth swell",
  },
  {
    name: "FM Puls Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 8,
    velocity: 127,
    verifiedLive: true,
    character: "Modulated rhythmic pulse",
  },
  {
    name: "Wobble Buzz Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 7,
    velocity: 122,
    verifiedLive: false,
    character: "Textured vibrato buzz",
  },
  {
    name: "Deep Sub Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 6,
    velocity: 98,
    verifiedLive: false,
    character: "Sustained low sub bass",
  },
  {
    name: "Alchemists Wavetable",
    baseOctaveMidi: 36,
    naturalDurSec: 7,
    velocity: 127,
    verifiedLive: true,
    character: "Slow wavetable sweep",
  },
  {
    name: "Siren",
    baseOctaveMidi: 36,
    naturalDurSec: 5,
    velocity: 111,
    verifiedLive: false,
    character: "Gliding harmonic swell",
  },
  {
    name: "Tau Hollow Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 6.5,
    velocity: 98,
    verifiedLive: false,
    character: "Hollow resonant drone",
  },
  {
    name: "Operator Two",
    baseOctaveMidi: 36,
    naturalDurSec: 6,
    velocity: 115,
    verifiedLive: true,
    character: "FM bass texture",
  },
  {
    name: "Amped Peak",
    baseOctaveMidi: 36,
    naturalDurSec: 6,
    velocity: 127,
    verifiedLive: false,
    character: "Pronounced resonant peak",
  },
  {
    name: "Deep Atmospheric",
    baseOctaveMidi: 36,
    naturalDurSec: 4.5,
    velocity: 127,
    verifiedLive: false,
    character: "Short atmospheric sub swell",
  },
  {
    name: "Torn Up Wobble Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 7,
    velocity: 127,
    verifiedLive: false,
    character: "Coarse wobble modulation",
  },
  {
    name: "Thoughts In Reverse",
    baseOctaveMidi: 24,
    naturalDurSec: 5.5,
    velocity: 127,
    verifiedLive: false,
    character: "Reversed swell texture",
  },
  {
    name: "Sidechain Ostinato",
    baseOctaveMidi: 36,
    naturalDurSec: 5,
    velocity: 110,
    verifiedLive: false,
    character: "Pumping rhythmic pulse",
  },
  {
    name: "Upright Studio Bass",
    baseOctaveMidi: 36,
    naturalDurSec: 4.5,
    velocity: 127,
    verifiedLive: false,
    character: "Acoustic bass pluck",
  },
] as const;

export const VOICE_BY_NAME: ReadonlyMap<string, VoiceSpec> = new Map(
  VOICE_CATALOG.map((v) => [v.name, v]),
);

export type TexturePreset = "drone" | "smooth" | "sculpted" | "custom";

export const PRESET_VOICES: Record<
  Exclude<TexturePreset, "custom">,
  string[]
> = {
  drone: ["Sine Ten Seconds Low"],
  smooth: [
    "Sine Ten Seconds Low",
    "Sine Sub Bass",
    "Sine Ten Seconds",
    "Sine Wave",
    "Morphed Sines",
  ],
  sculpted: [
    "Sine Ten Seconds Low",
    "Sine Sub Bass",
    "Throbbing Bass",
    "PWM Hard Bass",
    "Fat Jupi AmbiFall",
    "FM Puls Bass",
    "Wobble Buzz Bass",
    "Sine Wave",
  ],
};

export const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) =>
    b.toString(16).padStart(2, "0").toUpperCase(),
  ).join(" ");
}

export function toCompactHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function encodeAsciiCommand(opcode: number, text: string): Uint8Array {
  const payload = textEncoder.encode(text);
  const out = new Uint8Array(1 + payload.length);
  out[0] = opcode;
  out.set(payload, 1);
  return out;
}

export function encodeU16LECommand(opcode: number, value: number): Uint8Array {
  const out = new Uint8Array(3);
  out[0] = opcode;
  out[1] = value & 0xff;
  out[2] = (value >>> 8) & 0xff;
  return out;
}

export function encodeOtaInit(
  firmwareLength: number,
  blockSize = OTA_CHUNK_SIZE,
): Uint8Array {
  const out = new Uint8Array(7);
  const view = new DataView(out.buffer);
  out[0] = OPCODE.otaInit;
  view.setUint32(1, firmwareLength, true);
  view.setUint16(5, blockSize, true);
  return out;
}

export function parsePlaybackStatus(bytes: Uint8Array): PlaybackStatus {
  if (bytes.length < 5) {
    return { state: "unknown", positionMs: 0, loadedTrack: "" };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stateByte = bytes[0];
  const state: PlaybackStateCode =
    stateByte === 0x01
      ? "stopped"
      : stateByte === 0x02
        ? "playing"
        : stateByte === 0x03
          ? "paused"
          : "unknown";
  const positionMs = view.getUint32(1, true);
  let nulIdx = bytes.indexOf(0x00, 5);
  if (nulIdx === -1) nulIdx = bytes.length;
  const loadedTrack = textDecoder.decode(bytes.subarray(5, nulIdx));
  return { state, positionMs, loadedTrack };
}

export function parseBatteryTelemetry(
  bytes: Uint8Array,
): BatteryTelemetry | null {
  if (
    bytes.length < 6 ||
    bytes[0] !== STATUS_CODE.batteryTelemetry ||
    bytes[1] !== OPCODE.getBatteryTelemetry
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    percent: bytes[2] ?? 0,
    usbConnected: (bytes[3] ?? 0) !== 0,
    millivolts: view.getUint16(4, true),
  };
}

export function parseLedState(bytes: Uint8Array): RgbLedState | null {
  if (
    bytes.length < 6 ||
    bytes[0] !== STATUS_CODE.ledQuery ||
    bytes[1] !== OPCODE.getLed
  ) {
    return null;
  }
  const rawMode = bytes[5] ?? 0;
  const mode: LedMode = rawMode === 0 ? 0 : rawMode === 1 ? 1 : 2;
  return {
    r: bytes[2] ?? 0,
    g: bytes[3] ?? 0,
    b: bytes[4] ?? 0,
    mode,
  };
}

export function parseTrackListPayload(rawChunks: Uint8Array): string[] {
  let start = 0;
  if (rawChunks[0] === STATUS_CODE.ok) start += 1;
  if (rawChunks[start] === OPCODE.listTracks) start += 1;
  let end = rawChunks.length;
  while (end > start && rawChunks[end - 1] === 0x00) {
    end -= 1;
  }
  const jsonText = textDecoder.decode(rawChunks.subarray(start, end)).trim();
  if (!jsonText) return [];
  const parsed: unknown = JSON.parse(jsonText);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is string => typeof item === "string");
}

export function sanitizeTrackName(raw: string): string {
  // Firmware ListTracks hides names containing '.' before '.mid'
  const cleaned = raw
    .replace(/\.mid$/i, "")
    .replaceAll(".", "_")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return cleaned || "custom_track";
}

export function isFirmwareAtLeast(
  version: string | null,
  major: number,
  minor: number,
  patch: number,
): boolean {
  if (!version) return false;
  const parts = version.split(".").map((n) => Number.parseInt(n, 10));
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  const c = parts[2] ?? 0;
  if (a !== major) return a > major;
  if (b !== minor) return b > minor;
  return c >= patch;
}

/** Explains a non-OK status byte in words a person can act on. */
/** The reply type byte of each info query on `2a55`, which isn't its opcode. */
const INFO_REPLY_TYPE: Readonly<Record<number, number>> = {
  [OPCODE.getFirmwareVersion]: 0xe2,
  [OPCODE.getHardwareVersion]: 0xe3,
  [OPCODE.getSerialId]: 0xee,
};

/**
 * Whether a notification on `key` answers the command `payload` written to
 * it. A reply starts with a status byte (E0 and up) and echoes the opcode;
 * errors (F0 and up) don't always echo it. Some browsers also deliver a
 * characteristic's stale value as a notification, which this rejects.
 */
export function isReplyTo(
  key: CharacteristicKey,
  payload: Uint8Array,
  reply: Uint8Array,
): boolean {
  const status = reply[0];
  if (status === undefined || status < 0xe0) {
    // OTA init's acknowledgement is only documented as ending with D5.
    return (
      key === "otaControl" &&
      payload[0] === OPCODE.otaInit &&
      reply[reply.length - 1] === OPCODE.otaInit
    );
  }
  if (status >= 0xf0) return true;
  const opcode = payload[0];
  if (opcode === undefined) return false;
  switch (key) {
    case "otaData":
      return true;
    case "otaControl": {
      const type = INFO_REPLY_TYPE[opcode];
      return type === undefined || reply[1] === type;
    }
    default:
      return reply[1] === opcode;
  }
}

export function describeBleErrorCode(code: number): string {
  switch (code) {
    case STATUS_CODE.midiReadError:
      return "Your Sensate couldn't read this track. The file may not be a Sensate vibration track.";
    case STATUS_CODE.retryableSelectError:
      return "Your Sensate was busy. Try again.";
    case STATUS_CODE.trackNotFound:
      return "This track isn't on your Sensate anymore.";
    case STATUS_CODE.batteryTooLow:
      return "The battery is too low to play. Charge your Sensate and try again.";
    case STATUS_CODE.unsupportedOpcode:
      return "Your Sensate's firmware doesn't support this.";
    default:
      return `Your Sensate replied with an unexpected status (0x${code.toString(16).padStart(2, "0").toUpperCase()}).`;
  }
}

export interface FirmwareImageInspection {
  validEsp32S3: boolean;
  hasSecureBootSignature: boolean;
  chipId: number;
  sizeBytes: number;
  appVersion: string | null;
  projectName: string | null;
  idfVersion: string | null;
  warnings: string[];
}

/**
 * Inspect an ESP-IDF ESP32-S3 firmware binary before BLE OTA flashing.
 * Checks ESP image magic (0xE9), ESP32-S3 chip_id (9), esp_app_desc_t magic
 * (0xABCD5432 at offset 0x20), and the trailing 4096-byte Secure Boot v2 block
 * starting with magic byte 0xE7.
 */
export function inspectFirmwareImage(
  bytes: Uint8Array,
): FirmwareImageInspection {
  const warnings: string[] = [];
  if (bytes.length < 0x120) {
    return {
      validEsp32S3: false,
      hasSecureBootSignature: false,
      chipId: -1,
      sizeBytes: bytes.length,
      appVersion: null,
      projectName: null,
      idfVersion: null,
      warnings: ["File is too small to be an ESP-IDF firmware image."],
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = bytes[0];
  const chipId = view.getUint16(12, true);
  const validEsp32S3 = magic === 0xe9 && chipId === 9;
  if (magic !== 0xe9) {
    warnings.push("Missing ESP-IDF image magic byte (0xE9).");
  }
  if (chipId !== 9) {
    warnings.push(
      `Unexpected chip_id ${chipId}; Sensate V2.9 uses ESP32-S3 (9).`,
    );
  }

  // esp_app_desc_t lives at offset 0x20 (after 24-byte header + 8-byte segment header)
  let appVersion: string | null = null;
  let projectName: string | null = null;
  let idfVersion: string | null = null;
  const descOffset = 0x20;
  if (
    bytes.length >= descOffset + 0x100 &&
    view.getUint32(descOffset, true) === 0xabcd5432
  ) {
    const readCStr = (off: number, maxLen: number): string => {
      const slice = bytes.subarray(off, off + maxLen);
      const nul = slice.indexOf(0x00);
      return textDecoder
        .decode(nul === -1 ? slice : slice.subarray(0, nul))
        .trim();
    };
    appVersion = readCStr(descOffset + 16, 32) || null;
    projectName = readCStr(descOffset + 48, 32) || null;
    idfVersion = readCStr(descOffset + 112, 32) || null;
  } else {
    warnings.push("Could not locate esp_app_desc_t header at offset 0x20.");
  }

  // Secure Boot v2 signature block is 4096 bytes at the end, starting with 0xE7 0x02
  const sigOffset = bytes.length - 4096;
  const hasSecureBootSignature =
    sigOffset > 0 && bytes[sigOffset] === 0xe7 && bytes[sigOffset + 1] === 0x02;
  if (!hasSecureBootSignature) {
    warnings.push(
      "Missing trailing 4096-byte Secure Boot v2 signature block; retail V2.9 units will reject unsigned firmware.",
    );
  }

  return {
    validEsp32S3,
    hasSecureBootSignature,
    chipId,
    sizeBytes: bytes.length,
    appVersion,
    projectName,
    idfVersion,
    warnings,
  };
}
