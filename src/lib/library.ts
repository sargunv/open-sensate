/**
 * The listening library: Sensate's free sessions grouped by title, tracks the
 * user added to their Sensate, and the firmware's built-in tones.
 */

import type { FreeTrack } from "./catalog";

/** One length of a session, stored on the device as its own track. */
export interface SessionLength {
  trackName: string;
  minutes: number | null;
  audioUrl: string | null;
  audioBytes: number | null;
  midiUrl: string | null;
  midiBytes: number | null;
}

export interface SessionGroup {
  kind: "session";
  key: string;
  title: string;
  subtitle: string | null;
  lengths: SessionLength[];
}

export interface CustomTrack {
  kind: "track";
  key: string;
  title: string;
  trackName: string;
}

export type ToneKind = "sine" | "ramp" | "test";

export interface ToneItem {
  kind: "tone";
  key: string;
  tone: ToneKind;
  title: string;
  description: string;
}

export type LibraryItem = SessionGroup | CustomTrack | ToneItem;

const LENGTH_SUFFIX = /^(.*?)\s*\((\d+)\s*min\)\s*$/;

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Splits a catalog title such as "At Peace - an NSDR Soundscape (10 min)" into
 * a title, an optional subtitle, and a length in minutes.
 */
export function parseSessionTitle(raw: string): {
  title: string;
  subtitle: string | null;
  minutes: number | null;
} {
  const match = LENGTH_SUFFIX.exec(raw);
  const base = (match?.[1] ?? raw).trim();
  const minutes = match?.[2] ? Number.parseInt(match[2], 10) : null;
  const dash = base.indexOf(" - ");
  if (dash === -1) return { title: base, subtitle: null, minutes };
  const subtitle = base.slice(dash + 3).trim();
  return {
    title: base.slice(0, dash).trim(),
    subtitle: subtitle.charAt(0).toUpperCase() + subtitle.slice(1),
    minutes,
  };
}

/** Groups catalog entries that share a title into one session with lengths. */
export function groupSessions(tracks: readonly FreeTrack[]): SessionGroup[] {
  const groups = new Map<string, SessionGroup>();
  for (const track of tracks) {
    const parsed = parseSessionTitle(track.title);
    const key = `session:${slug(parsed.title)}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        kind: "session",
        key,
        title: parsed.title,
        subtitle: parsed.subtitle,
        lengths: [],
      };
      groups.set(key, group);
    }
    group.lengths.push({
      trackName: track.trackName,
      minutes: parsed.minutes ?? track.durationMinutes,
      audioUrl: track.audioUrl,
      audioBytes: track.audioSizeBytes,
      midiUrl: track.midiUrl,
      midiBytes: track.midiSizeBytes,
    });
  }
  for (const group of groups.values()) {
    group.lengths.sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0));
  }
  return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** Turns a stored track name such as `rain_at_night` into a readable title. */
export function titleFromTrackName(trackName: string): string {
  const spaced = trackName.replace(/[_-]+/g, " ").trim();
  if (!spaced) return trackName;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function customTracks(
  deviceTracks: readonly string[],
  sessions: readonly SessionGroup[],
): CustomTrack[] {
  const known = new Set(
    sessions.flatMap((s) => s.lengths.map((l) => l.trackName)),
  );
  return deviceTracks
    .filter((name) => !known.has(name))
    .map((trackName) => ({
      kind: "track" as const,
      key: `track:${trackName}`,
      title: titleFromTrackName(trackName),
      trackName,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export const TONES: readonly ToneItem[] = [
  {
    kind: "tone",
    key: "tone:sine",
    tone: "sine",
    title: "Sine wave",
    description: "A steady pure tone at the frequency you choose.",
  },
  {
    kind: "tone",
    key: "tone:ramp",
    tone: "ramp",
    title: "Ramp",
    description: "A repeating linear ramp. Larger steps make it faster.",
  },
  {
    kind: "tone",
    key: "tone:test",
    tone: "test",
    title: "Test tones",
    description:
      "Fixed tones for checking that the transducer works: a low tone and a 500 Hz high tone.",
  },
];

export const SINE_RANGE = { min: 10, max: 250, initial: 40 } as const;
export const RAMP_RANGE = { min: 1, max: 20, initial: 4 } as const;

/** The name the firmware plays for a tone with the given setting. */
export function toneTrackName(
  tone: ToneKind,
  setting: number | "low" | "high",
): string {
  switch (tone) {
    case "sine":
      return `testSin${Math.round(Number(setting))}`;
    case "ramp":
      return `testRamp${Math.round(Number(setting))}`;
    case "test":
      return setting === "high" ? "hightone.wav" : "lowtone.wav";
  }
}

/** Finds the catalog session and length that a device track name belongs to. */
export function findSessionLength(
  sessions: readonly SessionGroup[],
  trackName: string,
): { session: SessionGroup; length: SessionLength } | null {
  for (const session of sessions) {
    const length = session.lengths.find((l) => l.trackName === trackName);
    if (length) return { session, length };
  }
  return null;
}

/**
 * Recognizes a downloaded catalog vibration file by name, such as
 * `avian10m1.mid` for the track `avian10`.
 */
export function matchCatalogFile(
  sessions: readonly SessionGroup[],
  fileName: string,
): string | null {
  const base = fileName
    .replace(/\.mid$/i, "")
    .replace(/\s*\(\d+\)$/, "")
    .toLowerCase();
  for (const session of sessions) {
    for (const length of session.lengths) {
      const name = length.trackName.toLowerCase();
      if (base === name || base === `${name}m1`) return length.trackName;
    }
  }
  return null;
}
