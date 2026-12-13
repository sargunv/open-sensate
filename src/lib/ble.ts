/**
 * Sensate V2.9 Web Bluetooth GATT driver exposing all known V2.9 commands
 * across characteristics 2a55..2a5b.
 */

import {
  type BatteryTelemetry,
  CHAR_SHORT_NAME,
  CHAR_UUIDS,
  type CharacteristicKey,
  CMD_PACING_MS,
  describeBleErrorCode,
  encodeAsciiCommand,
  encodeOtaInit,
  encodeU16LECommand,
  isFirmwareAtLeast,
  isReplyTo,
  MAX_INTENSITY,
  MIDI_CHUNK_SIZE,
  OPCODE,
  OTA_CHUNK_SIZE,
  OTA_PACING_MS,
  parseBatteryTelemetry,
  parseLedState,
  parsePlaybackStatus,
  parseTrackListPayload,
  type PlaybackStatus,
  type RgbLedState,
  SENSATE_SERVICE_UUID,
  STATUS_CODE,
  toCompactHex,
  toHex,
} from "./protocol";

export interface WireLogEntry {
  id: number;
  timestamp: number;
  direction: "tx" | "rx" | "info";
  char: string;
  hex: string;
  note?: string;
}

export interface DeviceInfo {
  name: string;
  hardwareVersion: string;
  firmwareVersion: string;
  serialId: string;
}

export interface SelectTrackResult {
  sha256Hex: string | null;
  isDirectWaveform: boolean;
}

export interface TransferProgress {
  sentBytes: number;
  totalBytes: number;
  stage: string;
}

export interface SensateTransport {
  connect(): Promise<DeviceInfo>;
  disconnect(): Promise<void>;
  getDeviceInfo(): Promise<DeviceInfo>;
  getBatteryTelemetry(): Promise<BatteryTelemetry>;
  readBatteryPercent(): Promise<number>;
  listTracks(): Promise<string[]>;
  readPlaybackStatus(): Promise<PlaybackStatus>;
  selectTrack(name: string): Promise<SelectTrackResult>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  resume(): Promise<void>;
  loop(): Promise<void>;
  setIntensity(level: number): Promise<void>;
  getIntensity(): Promise<number>;
  setLed(led: RgbLedState): Promise<void>;
  getLed(): Promise<RgbLedState>;
  getTrackVersion(name: string): Promise<number>;
  uploadTrack(
    name: string,
    midiBytes: Uint8Array,
    version: number,
    onProgress?: (p: TransferProgress) => void,
  ): Promise<string>;
  deleteTrack(name: string, firmwareVersion: string | null): Promise<void>;
  flashFirmwareOta(
    firmwareBytes: Uint8Array,
    onProgress?: (p: TransferProgress) => void,
  ): Promise<void>;
}

const textDecoder = new TextDecoder("utf-8", { fatal: false });

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return toCompactHex(new Uint8Array(digest));
}

export function isWebBluetoothSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.bluetooth !== "undefined" &&
    typeof navigator.bluetooth.requestDevice === "function"
  );
}

/**
 * Real Web Bluetooth V2.9 GATT transport.
 * Serializes all GATT operations with 40 ms command pacing (20 ms for OTA).
 */
export class SensateBleClient implements SensateTransport {
  private device: BluetoothDevice | null = null;
  private chars = new Map<
    CharacteristicKey,
    BluetoothRemoteGATTCharacteristic
  >();
  private waiters = new Map<
    CharacteristicKey,
    {
      accepts: (bytes: Uint8Array) => boolean;
      resolve: (bytes: Uint8Array) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }[]
  >();
  private queue: Promise<unknown> = Promise.resolve();
  private onLog: (entry: Omit<WireLogEntry, "id" | "timestamp">) => void;
  private onDisconnectCb: () => void;

  constructor(
    onLog: (entry: Omit<WireLogEntry, "id" | "timestamp">) => void,
    onDisconnect: () => void,
  ) {
    this.onLog = onLog;
    this.onDisconnectCb = onDisconnect;
  }

  private rejectAllWaiters(err: Error): void {
    for (const list of this.waiters.values()) {
      for (const waiter of list.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(err);
      }
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private getChar(key: CharacteristicKey): BluetoothRemoteGATTCharacteristic {
    const ch = this.chars.get(key);
    if (!ch) {
      throw new Error("Your Sensate isn't connected.");
    }
    return ch;
  }

  private handleNotification(key: CharacteristicKey, ev: Event): void {
    const target = ev.target as BluetoothRemoteGATTCharacteristic | null;
    const dv = target?.value;
    if (!dv) return;
    const bytes = new Uint8Array(
      dv.buffer,
      dv.byteOffset,
      dv.byteLength,
    ).slice();
    const list = this.waiters.get(key) ?? [];
    const idx = list.findIndex((waiter) => waiter.accepts(bytes));
    this.onLog({
      direction: "rx",
      char: CHAR_SHORT_NAME[key],
      hex: toHex(bytes),
      ...(idx < 0 && list.length > 0 ? { note: "ignored" } : {}),
    });
    const [waiter] = idx >= 0 ? list.splice(idx, 1) : [];
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(bytes);
    }
  }

  private async writeAndWait(
    key: CharacteristicKey,
    payload: Uint8Array,
    timeoutMs = 5000,
    pacingMs = CMD_PACING_MS,
  ): Promise<Uint8Array> {
    const ch = this.getChar(key);
    const waitPromise = new Promise<Uint8Array>((resolve, reject) => {
      const list = this.waiters.get(key) ?? [];
      const entry = {
        accepts: (bytes: Uint8Array) => isReplyTo(key, payload, bytes),
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = list.indexOf(entry);
          if (idx >= 0) list.splice(idx, 1);
          reject(
            new Error(
              "Your Sensate stopped responding. Move it closer and try again.",
            ),
          );
        }, timeoutMs),
      };
      list.push(entry);
      this.waiters.set(key, list);
    });

    this.onLog({
      direction: "tx",
      char: CHAR_SHORT_NAME[key],
      hex:
        payload.length > 32
          ? `${toHex(payload.subarray(0, 16))} … (${payload.length} B)`
          : toHex(payload),
    });

    const copy = new Uint8Array(payload.length);
    copy.set(payload);
    await ch.writeValueWithResponse(copy);
    const reply = await waitPromise;
    if (pacingMs > 0) await sleep(pacingMs);
    return reply;
  }

  private async readChar(key: CharacteristicKey): Promise<Uint8Array> {
    const ch = this.getChar(key);
    const dv = await ch.readValue();
    const bytes = new Uint8Array(
      dv.buffer,
      dv.byteOffset,
      dv.byteLength,
    ).slice();
    this.onLog({
      direction: "rx",
      char: CHAR_SHORT_NAME[key],
      hex:
        bytes.length > 32
          ? `${toHex(bytes.subarray(0, 16))} … (${bytes.length} B)`
          : toHex(bytes),
      note: "READ",
    });
    return bytes;
  }

  private assertOk(
    reply: Uint8Array,
    expectedStatus: number = STATUS_CODE.ok,
  ): void {
    const code = reply[0] ?? 0;
    if (code !== expectedStatus) {
      throw new Error(describeBleErrorCode(code));
    }
  }

  async connect(): Promise<DeviceInfo> {
    if (!isWebBluetoothSupported()) {
      throw new Error(
        "This browser can't connect to Bluetooth devices. Open this page in Chrome or Edge.",
      );
    }

    let device: BluetoothDevice;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: "BioSelf" }, { namePrefix: "Sensate" }],
        optionalServices: [SENSATE_SERVICE_UUID],
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("globally disabled")) {
        throw new Error(
          "Bluetooth is turned off for websites in this browser. In Brave, enable brave://flags/#brave-web-bluetooth-api and relaunch.",
        );
      }
      throw err;
    }
    this.device = device;
    device.addEventListener("gattserverdisconnected", () => {
      this.chars.clear();
      this.rejectAllWaiters(new Error("Your Sensate disconnected."));
      this.onLog({
        direction: "info",
        char: "ble",
        hex: "",
        note: "Disconnected",
      });
      this.onDisconnectCb();
    });

    const server = await device.gatt?.connect();
    if (!server) throw new Error("Couldn't connect to your Sensate.");
    const service = await server.getPrimaryService(SENSATE_SERVICE_UUID);

    const keys = Object.keys(CHAR_UUIDS) as CharacteristicKey[];
    for (const key of keys) {
      const ch = await service.getCharacteristic(CHAR_UUIDS[key]);
      this.chars.set(key, ch);
      ch.addEventListener("characteristicvaluechanged", (ev) =>
        this.handleNotification(key, ev),
      );
      await ch.startNotifications();
      await sleep(25);
    }

    this.onLog({
      direction: "info",
      char: "ble",
      hex: "",
      note: `Connected to ${device.name ?? "Sensate"}`,
    });

    return this.getDeviceInfo();
  }

  async disconnect(): Promise<void> {
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect();
    }
    this.chars.clear();
  }

  async getDeviceInfo(): Promise<DeviceInfo> {
    return this.enqueue(async () => {
      const hwRep = await this.writeAndWait(
        "otaControl",
        new Uint8Array([OPCODE.getHardwareVersion]),
      );
      this.assertOk(hwRep);
      const hardwareVersion = textDecoder.decode(hwRep.subarray(2)).trim();

      const fwRep = await this.writeAndWait(
        "otaControl",
        new Uint8Array([OPCODE.getFirmwareVersion]),
      );
      this.assertOk(fwRep);
      const firmwareVersion = textDecoder.decode(fwRep.subarray(2)).trim();

      const snRep = await this.writeAndWait(
        "otaControl",
        new Uint8Array([OPCODE.getSerialId]),
      );
      this.assertOk(snRep);
      const serialId = textDecoder.decode(snRep.subarray(2)).trim();

      return {
        name: this.device?.name ?? "Sensate V2.9",
        hardwareVersion,
        firmwareVersion,
        serialId,
      };
    });
  }

  async getBatteryTelemetry(): Promise<BatteryTelemetry> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "devControl",
        new Uint8Array([OPCODE.getBatteryTelemetry]),
      );
      const parsed = parseBatteryTelemetry(rep);
      if (!parsed) {
        throw new Error(`Invalid battery telemetry frame: ${toHex(rep)}`);
      }
      return parsed;
    });
  }

  async readBatteryPercent(): Promise<number> {
    return this.enqueue(async () => {
      const bytes = await this.readChar("devControl");
      return bytes[0] ?? 0;
    });
  }

  async listTracks(): Promise<string[]> {
    return this.enqueue(async () => {
      const ack = await this.writeAndWait(
        "listTracks",
        new Uint8Array([OPCODE.listTracks]),
      );
      this.assertOk(ack);

      const parts: Uint8Array[] = [];
      for (let i = 0; i < 64; i++) {
        const chunk = await this.readChar("listTracks");
        if (chunk.length === 0) break;
        parts.push(chunk);
        if (chunk[chunk.length - 1] === 0x00) break;
        await sleep(20);
      }

      const total = parts.reduce((acc, p) => acc + p.length, 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        merged.set(p, off);
        off += p.length;
      }
      return parseTrackListPayload(merged);
    });
  }

  async readPlaybackStatus(): Promise<PlaybackStatus> {
    return this.enqueue(async () => {
      const bytes = await this.readChar("playback");
      return parsePlaybackStatus(bytes);
    });
  }

  async selectTrack(name: string): Promise<SelectTrackResult> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        encodeAsciiCommand(OPCODE.selectTrack, name),
        8000,
      );
      this.assertOk(rep);
      if (rep.length >= 34) {
        return {
          sha256Hex: toCompactHex(rep.subarray(2, 34)),
          isDirectWaveform: false,
        };
      }
      return { sha256Hex: null, isDirectWaveform: true };
    });
  }

  async play(): Promise<void> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.play]),
      );
      this.assertOk(rep);
    });
  }

  async pause(): Promise<void> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.pause]),
      );
      this.assertOk(rep);
    });
  }

  async stop(): Promise<void> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.stop]),
      );
      this.assertOk(rep);
    });
  }

  async resume(): Promise<void> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.resume]),
      );
      this.assertOk(rep);
    });
  }

  async loop(): Promise<void> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.loop]),
      );
      this.assertOk(rep);
    });
  }

  async setIntensity(level: number): Promise<void> {
    const clamped = Math.max(0, Math.min(MAX_INTENSITY, Math.round(level)));
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.setIntensity, clamped]),
      );
      this.assertOk(rep);
    });
  }

  async getIntensity(): Promise<number> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.getIntensity]),
      );
      this.assertOk(rep, STATUS_CODE.volumeQuery);
      return rep[2] ?? 0;
    });
  }

  async setLed(led: RgbLedState): Promise<void> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([
          OPCODE.setLed,
          Math.max(0, Math.min(255, Math.round(led.r))),
          Math.max(0, Math.min(255, Math.round(led.g))),
          Math.max(0, Math.min(255, Math.round(led.b))),
          led.mode,
        ]),
      );
      this.assertOk(rep);
    });
  }

  async getLed(): Promise<RgbLedState> {
    return this.enqueue(async () => {
      const rep = await this.writeAndWait(
        "playback",
        new Uint8Array([OPCODE.getLed]),
      );
      const parsed = parseLedState(rep);
      if (!parsed) throw new Error(`Invalid LED query reply: ${toHex(rep)}`);
      return parsed;
    });
  }

  async getTrackVersion(name: string): Promise<number> {
    return this.enqueue(async () => {
      const nRep = await this.writeAndWait(
        "fileControl",
        encodeAsciiCommand(OPCODE.setFileName, name),
      );
      this.assertOk(nRep);
      const vRep = await this.writeAndWait(
        "fileControl",
        new Uint8Array([OPCODE.getFileVersion]),
      );
      this.assertOk(vRep, STATUS_CODE.fileVersion);
      const view = new DataView(vRep.buffer, vRep.byteOffset, vRep.byteLength);
      return vRep.length >= 4 ? view.getUint16(2, true) : 0;
    });
  }

  async uploadTrack(
    name: string,
    midiBytes: Uint8Array,
    version: number,
    onProgress?: (p: TransferProgress) => void,
  ): Promise<string> {
    return this.enqueue(async () => {
      const total = midiBytes.length;
      onProgress?.({ sentBytes: 0, totalBytes: total, stage: "Preparing" });

      this.assertOk(
        await this.writeAndWait(
          "fileControl",
          new Uint8Array([OPCODE.uploadCommitOrReset]),
        ),
      );
      this.assertOk(
        await this.writeAndWait(
          "fileControl",
          encodeAsciiCommand(OPCODE.setFileName, name),
        ),
      );
      this.assertOk(
        await this.writeAndWait(
          "fileControl",
          encodeU16LECommand(OPCODE.setFileVersion, version),
        ),
      );
      this.assertOk(
        await this.writeAndWait(
          "fileControl",
          new Uint8Array([OPCODE.uploadStart]),
        ),
      );

      for (let off = 0; off < total; off += MIDI_CHUNK_SIZE) {
        const chunk = midiBytes.subarray(
          off,
          Math.min(total, off + MIDI_CHUNK_SIZE),
        );
        const ack = await this.writeAndWait(
          "fileData",
          chunk,
          5000,
          CMD_PACING_MS,
        );
        this.assertOk(ack);
        onProgress?.({
          sentBytes: Math.min(total, off + chunk.length),
          totalBytes: total,
          stage: "Sending",
        });
      }

      onProgress?.({
        sentBytes: total,
        totalBytes: total,
        stage: "Checking",
      });
      const shaRep = await this.writeAndWait(
        "fileControl",
        new Uint8Array([OPCODE.getFileSha256]),
        8000,
      );
      this.assertOk(shaRep, STATUS_CODE.fileSha256);
      const deviceSha = toCompactHex(shaRep.subarray(2, 34));
      const localSha = await sha256Hex(midiBytes);
      if (deviceSha !== localSha) {
        throw new Error("The track arrived damaged. Try adding it again.");
      }

      onProgress?.({
        sentBytes: total,
        totalBytes: total,
        stage: "Saving",
      });
      this.assertOk(
        await this.writeAndWait(
          "fileControl",
          new Uint8Array([OPCODE.uploadCommitOrReset]),
        ),
      );

      return deviceSha;
    });
  }

  async deleteTrack(
    name: string,
    firmwareVersion: string | null,
  ): Promise<void> {
    return this.enqueue(async () => {
      // Pre-0.4.43 guard: unload target track if currently loaded
      if (!isFirmwareAtLeast(firmwareVersion, 0, 4, 43)) {
        const stBytes = await this.readChar("playback");
        const status = parsePlaybackStatus(stBytes);
        if (status.loadedTrack === name) {
          if (status.state === "playing" || status.state === "paused") {
            this.assertOk(
              await this.writeAndWait(
                "playback",
                new Uint8Array([OPCODE.stop]),
              ),
            );
          }
          // Select direct sine briefly to release the open file handle
          this.assertOk(
            await this.writeAndWait(
              "playback",
              encodeAsciiCommand(OPCODE.selectTrack, "testSin40"),
            ),
          );
        }
      }
      const rep = await this.writeAndWait(
        "fileControl",
        encodeAsciiCommand(OPCODE.deleteTrack, name),
      );
      this.assertOk(rep);
    });
  }

  async flashFirmwareOta(
    firmwareBytes: Uint8Array,
    onProgress?: (p: TransferProgress) => void,
  ): Promise<void> {
    return this.enqueue(async () => {
      const total = firmwareBytes.length;
      onProgress?.({
        sentBytes: 0,
        totalBytes: total,
        stage: "Preparing",
      });
      this.assertOk(
        await this.writeAndWait(
          "otaControl",
          new Uint8Array([OPCODE.otaReset]),
        ),
      );

      onProgress?.({ sentBytes: 0, totalBytes: total, stage: "Preparing" });
      const initRep = await this.writeAndWait(
        "otaControl",
        encodeOtaInit(total, OTA_CHUNK_SIZE),
        8000,
      );
      if (initRep[initRep.length - 1] !== OPCODE.otaInit) {
        throw new Error("Your Sensate didn't accept the firmware update.");
      }

      const padded = new Uint8Array(OTA_CHUNK_SIZE);
      for (let off = 0; off < total; off += OTA_CHUNK_SIZE) {
        padded.fill(0);
        const slice = firmwareBytes.subarray(
          off,
          Math.min(total, off + OTA_CHUNK_SIZE),
        );
        padded.set(slice, 0);
        const ack = await this.writeAndWait(
          "otaData",
          padded,
          8000,
          OTA_PACING_MS,
        );
        this.assertOk(ack);
        onProgress?.({
          sentBytes: Math.min(total, off + slice.length),
          totalBytes: total,
          stage: "Sending",
        });
      }

      onProgress?.({
        sentBytes: total,
        totalBytes: total,
        stage: "Installing",
      });
      this.assertOk(
        await this.writeAndWait(
          "otaControl",
          new Uint8Array([OPCODE.otaApply]),
          15000,
        ),
      );

      onProgress?.({
        sentBytes: total,
        totalBytes: total,
        stage: "Restarting",
      });
      await this.writeAndWait(
        "otaControl",
        new Uint8Array([OPCODE.otaReboot]),
        5000,
      ).catch(() => {
        // Reboot may drop BLE before the final notification completes.
      });
    });
  }
}
