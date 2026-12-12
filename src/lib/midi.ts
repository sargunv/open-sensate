/**
 * Pure TypeScript Standard MIDI File (SMF) Format 1 writer and Sensate V2.9
 * parser/validator. Zero external dependencies.
 */

import { VOICE_BY_NAME } from "./protocol";

export interface MidiNoteEvent {
  startSec: number;
  endSec: number;
  note: number;
  velocity: number;
  voice: string;
}

export interface MidiCc7Point {
  timeSec: number;
  value: number;
}

export interface MidiVoiceTrack {
  instrumentName: string;
  notes: Omit<MidiNoteEvent, "voice">[];
  cc7: MidiCc7Point[];
}

export interface ParsedSensateMidi {
  format: number;
  ticksPerBeat: number;
  durationSec: number;
  voices: string[];
  notes: MidiNoteEvent[];
  errors: string[];
  warnings: string[];
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

function encodeVlq(value: number): number[] {
  const clamped = Math.max(0, Math.floor(value));
  const bytes: number[] = [clamped & 0x7f];
  let v = clamped >>> 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.reverse();
  return bytes;
}

function readVlq(
  data: Uint8Array,
  offset: number,
): { value: number; nextOffset: number } {
  let value = 0;
  let pos = offset;
  for (let i = 0; i < 4 && pos < data.length; i++) {
    const b = data[pos++] ?? 0;
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { value, nextOffset: pos };
}

function makeChunk(tag: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = tag.charCodeAt(i);
  view.setUint32(4, body.length, false);
  out.set(body, 8);
  return out;
}

/**
 * Serialize tracks into a Sensate V2.9 compliant SMF Format 1 file (480 TPB,
 * Track 0 conductor with set_tempo + end_of_track, one track per voice with
 * FF 04 instrument_name and strictly Note Off 80 / Note On 90 / CC 7 B0 07).
 */
export function buildSensateMidi(
  tracks: MidiVoiceTrack[],
  bpm = 120,
  ticksPerBeat = 480,
): Uint8Array {
  const tempoUs = Math.round(60_000_000 / bpm);
  const ticksPerSec = (ticksPerBeat * 1_000_000) / tempoUs;

  const chunks: Uint8Array[] = [];

  // MThd header
  const header = new Uint8Array(6);
  const hView = new DataView(header.buffer);
  hView.setUint16(0, 1, false); // Format 1
  hView.setUint16(2, 1 + tracks.length, false);
  hView.setUint16(4, ticksPerBeat, false);
  chunks.push(makeChunk("MThd", header));

  // Track 0: conductor with FF 51 set_tempo and FF 2F end_of_track
  const tr0 = new Uint8Array([
    0x00,
    0xff,
    0x51,
    0x03,
    (tempoUs >>> 16) & 0xff,
    (tempoUs >>> 8) & 0xff,
    tempoUs & 0xff,
    0x00,
    0xff,
    0x2f,
    0x00,
  ]);
  chunks.push(makeChunk("MTrk", tr0));

  for (const tr of tracks) {
    const out: number[] = [];

    // FF 04 instrument_name at tick 0
    const nameBytes = textEncoder.encode(tr.instrumentName);
    out.push(0x00, 0xff, 0x04, ...encodeVlq(nameBytes.length), ...nameBytes);

    interface RawEvt {
      tick: number;
      priority: number; // 0 = note_off, 1 = cc7, 2 = note_on
      bytes: [number, number, number];
    }

    const evts: RawEvt[] = [];
    for (const n of tr.notes) {
      const t0 = Math.max(0, Math.round(n.startSec * ticksPerSec));
      const t1 = Math.max(t0 + 1, Math.round(n.endSec * ticksPerSec));
      const note = Math.max(12, Math.min(84, Math.round(n.note)));
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity)));
      evts.push({ tick: t0, priority: 2, bytes: [0x90, note, vel] });
      evts.push({ tick: t1, priority: 0, bytes: [0x80, note, 0] });
    }
    for (const cc of tr.cc7) {
      const tick = Math.max(0, Math.round(cc.timeSec * ticksPerSec));
      const val = Math.max(0, Math.min(127, Math.round(cc.value)));
      evts.push({ tick, priority: 1, bytes: [0xb0, 7, val] });
    }

    evts.sort((a, b) => a.tick - b.tick || a.priority - b.priority);

    let prevTick = 0;
    for (const ev of evts) {
      const dt = Math.max(0, ev.tick - prevTick);
      prevTick = ev.tick;
      out.push(...encodeVlq(dt), ev.bytes[0], ev.bytes[1], ev.bytes[2]);
    }

    // FF 2F end_of_track
    out.push(0x00, 0xff, 0x2f, 0x00);
    chunks.push(makeChunk("MTrk", new Uint8Array(out)));
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}

/**
 * Parse and validate an arbitrary MIDI file against Sensate V2.9 firmware rules.
 */
export function parseAndValidateSensateMidi(
  bytes: Uint8Array,
): ParsedSensateMidi {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (bytes.length < 14) {
    return {
      format: -1,
      ticksPerBeat: 0,
      durationSec: 0,
      voices: [],
      notes: [],
      errors: ["This isn't a MIDI file."],
      warnings,
    };
  }

  const magic = textDecoder.decode(bytes.subarray(0, 4));
  if (magic !== "MThd") {
    return {
      format: -1,
      ticksPerBeat: 0,
      durationSec: 0,
      voices: [],
      notes: [],
      errors: ["This isn't a MIDI file."],
      warnings,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(4, false);
  const format = view.getUint16(8, false);
  const numTracks = view.getUint16(10, false);
  const ticksPerBeat = view.getUint16(12, false);

  if (format !== 1) {
    errors.push(
      `This is a format ${format} MIDI file. Sensate plays only format 1 (multi-track) files.`,
    );
  }
  if ((ticksPerBeat & 0x8000) !== 0 || ticksPerBeat === 0) {
    errors.push(
      "This file times notes with SMPTE timecode. Sensate needs ticks per beat.",
    );
  }

  // Parse all MTrk chunks
  interface RawTrack {
    instrumentName: string | null;
    tempos: { tick: number; tempoUs: number }[];
    events: {
      tick: number;
      type: "note_on" | "note_off";
      note: number;
      velocity: number;
    }[];
  }

  const rawTracks: RawTrack[] = [];
  let pos = 8 + headerLen;
  let unsupportedEvents = 0;

  for (let ti = 0; ti < numTracks && pos + 8 <= bytes.length; ti++) {
    const tag = textDecoder.decode(bytes.subarray(pos, pos + 4));
    const len = view.getUint32(pos + 4, false);
    pos += 8;
    const end = Math.min(bytes.length, pos + len);
    if (tag !== "MTrk") {
      pos = end;
      continue;
    }

    const tr: RawTrack = { instrumentName: null, tempos: [], events: [] };
    let tick = 0;
    let runningStatus = 0;
    let p = pos;

    while (p < end) {
      const vlq = readVlq(bytes, p);
      tick += vlq.value;
      p = vlq.nextOffset;
      if (p >= end) break;

      let status = bytes[p] ?? 0;
      if (status < 0x80) {
        status = runningStatus;
      } else {
        p += 1;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        const metaType = bytes[p++] ?? 0;
        const mLen = readVlq(bytes, p);
        p = mLen.nextOffset;
        const mData = bytes.subarray(p, Math.min(end, p + mLen.value));
        p += mLen.value;

        if (metaType === 0x51 && mData.length === 3) {
          const tempoUs =
            ((mData[0] ?? 0) << 16) | ((mData[1] ?? 0) << 8) | (mData[2] ?? 0);
          if (tempoUs > 0) tr.tempos.push({ tick, tempoUs });
        } else if (metaType === 0x04) {
          tr.instrumentName = textDecoder.decode(mData).trim();
        } else if (metaType === 0x2f) {
          break;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const sLen = readVlq(bytes, p);
        p = sLen.nextOffset + sLen.value;
        unsupportedEvents += 1;
      } else {
        const kind = status & 0xf0;
        if (kind === 0xc0 || kind === 0xd0) {
          p += 1;
          unsupportedEvents += 1;
        } else {
          const d1 = bytes[p++] ?? 0;
          const d2 = bytes[p++] ?? 0;
          if (kind === 0x90 && d2 > 0) {
            tr.events.push({ tick, type: "note_on", note: d1, velocity: d2 });
          } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
            tr.events.push({ tick, type: "note_off", note: d1, velocity: 0 });
          } else if (kind === 0xb0) {
            if (d1 !== 7) unsupportedEvents += 1;
          } else {
            unsupportedEvents += 1;
          }
        }
      }
    }

    rawTracks.push(tr);
    pos = end;
  }

  // Build tempo map
  const allTempos = rawTracks
    .flatMap((t) => t.tempos)
    .sort((a, b) => a.tick - b.tick);
  if (allTempos.length === 0) {
    errors.push("The file has no tempo. Sensate needs one in the first track.");
  }
  const tempos =
    allTempos.length > 0 && (allTempos[0]?.tick ?? 1) === 0
      ? allTempos
      : [{ tick: 0, tempoUs: 500_000 }, ...allTempos];

  const tickToSec = (targetTick: number): number => {
    let sec = 0;
    let prevTick = 0;
    let curTempo = tempos[0]?.tempoUs ?? 500_000;
    for (const seg of tempos) {
      if (seg.tick >= targetTick) break;
      sec += ((seg.tick - prevTick) * (curTempo / 1e6)) / (ticksPerBeat || 480);
      prevTick = seg.tick;
      curTempo = seg.tempoUs;
    }
    return (
      sec + ((targetTick - prevTick) * (curTempo / 1e6)) / (ticksPerBeat || 480)
    );
  };

  const voices: string[] = [];
  const notes: MidiNoteEvent[] = [];
  let maxSec = 0;

  for (let i = 1; i < rawTracks.length; i++) {
    const tr = rawTracks[i];
    if (!tr) continue;
    const voice = tr.instrumentName;
    if (!voice) {
      errors.push(
        `Track ${i} doesn't name an instrument. Every track after the first needs one of Sensate's voices.`,
      );
    } else {
      voices.push(voice);
      if (!VOICE_BY_NAME.has(voice)) {
        warnings.push(
          `“${voice}” isn't a known Sensate voice, so your Sensate may refuse to play it.`,
        );
      }
    }

    const active = new Map<number, { startSec: number; velocity: number }>();
    for (const ev of tr.events) {
      const sec = tickToSec(ev.tick);
      if (sec > maxSec) maxSec = sec;
      if (ev.type === "note_on") {
        const prev = active.get(ev.note);
        if (prev) {
          notes.push({
            startSec: prev.startSec,
            endSec: sec,
            note: ev.note,
            velocity: prev.velocity,
            voice: voice ?? `Track ${i}`,
          });
        }
        active.set(ev.note, { startSec: sec, velocity: ev.velocity });
      } else {
        const prev = active.get(ev.note);
        if (prev) {
          active.delete(ev.note);
          notes.push({
            startSec: prev.startSec,
            endSec: sec,
            note: ev.note,
            velocity: prev.velocity,
            voice: voice ?? `Track ${i}`,
          });
        }
      }
    }
  }

  if (unsupportedEvents > 0) {
    warnings.push(
      `${unsupportedEvents} events other than notes and volume will be ignored.`,
    );
  }
  if (notes.length === 0) {
    warnings.push("The file has no notes.");
  }

  notes.sort((a, b) => a.startSec - b.startSec);

  return {
    format,
    ticksPerBeat,
    durationSec: maxSec,
    voices,
    notes,
    errors,
    warnings,
  };
}
