import { useNavigate } from "@tanstack/react-router";
import { Download, Play, Plus } from "lucide-react";
import { useMemo, useState } from "react";

import { TransferBar } from "../components/TrackDialogs";
import { saveTrackAudio } from "../lib/audio-store";
import type { TransferProgress } from "../lib/ble";
import { errorMessage, formatClock } from "../lib/format";
import { titleFromTrackName } from "../lib/library";
import type { MidiNoteEvent } from "../lib/midi";
import { NOTE_NAMES, sanitizeTrackName } from "../lib/protocol";
import { useSensate } from "../lib/sensate";
import {
  analyzeAudioFile,
  type AudioAnalysis,
  generateTactileFromAnalysis,
  type TrackingMode,
} from "../lib/tactile-generator";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { FileButton } from "../ui/FileButton";
import { Segmented } from "../ui/Segmented";
import { Switch } from "../ui/Switch";

type Texture = "drone" | "smooth" | "sculpted";

const TEXTURES: { value: Texture; label: string; description: string }[] = [
  {
    value: "drone",
    label: "Drone",
    description: "One steady voice with a slow, breathing swell.",
  },
  {
    value: "smooth",
    label: "Smooth",
    description: "Gentle sine voices that change about every half minute.",
  },
  {
    value: "sculpted",
    label: "Textured",
    description: "Adds pulsing and buzzing voices for more variety.",
  },
];

interface Source {
  file: File;
  analysis: AudioAnalysis;
}

export function CreateRoute() {
  const [source, setSource] = useState<Source | null>(null);
  const [analyzing, setAnalyzing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const choose = async (file: File) => {
    setError(null);
    setAnalyzing(file.name);
    try {
      const analysis = await analyzeAudioFile(file);
      setSource({ file, analysis });
    } catch (err) {
      setError(
        /decode|EncodingError/i.test(errorMessage(err))
          ? "This browser can't read that file. Try an MP3, M4A, WAV or OGG file."
          : errorMessage(err),
      );
    } finally {
      setAnalyzing(null);
    }
  };

  return (
    <div
      className="max-w-3xl"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) void choose(file);
      }}
    >
      <h1 className="font-display text-3xl">Create a vibration track</h1>
      <p className="mt-3 max-w-[60ch] text-muted">
        Choose a song or soundscape. Open Sensate listens for its key and writes
        a slow vibration track to play alongside it. Everything happens in this
        browser.
      </p>

      <div
        className={cx(
          "mt-8 flex flex-wrap items-center gap-4 rounded-xl border border-dashed p-5 transition-colors",
          dragging ? "border-accent bg-accent-soft" : "border-line-strong",
        )}
      >
        <FileButton
          variant={source ? "secondary" : "primary"}
          accept="audio/*"
          disabled={analyzing !== null}
          onFile={(f) => void choose(f)}
        >
          {source ? "Choose different audio" : "Choose audio"}
        </FileButton>
        <p className="min-w-0 flex-1 text-sm text-muted">
          {analyzing
            ? `Listening to ${analyzing}…`
            : source
              ? `${source.file.name}, ${formatClock(source.analysis.durationSec * 1000)}`
              : "Or drop an audio file here."}
        </p>
      </div>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}

      {source && <Composer key={source.file.name} source={source} />}
    </div>
  );
}

function Composer({ source }: { source: Source }) {
  const { analysis, file } = source;
  const { status, connect, uploadTrack, start, notify, tracks } = useSensate();
  const navigate = useNavigate();
  const [texture, setTexture] = useState<Texture>("smooth");
  const [tracking, setTracking] = useState<TrackingMode>("lock");
  const [swells, setSwells] = useState(false);
  const [note, setNote] = useState<number | null>(null);
  const [name, setName] = useState(() =>
    sanitizeTrackName(file.name.replace(/\.[^.]+$/, "")),
  );
  const [progress, setProgress] = useState<TransferProgress | null>(null);

  const result = useMemo(
    () =>
      generateTactileFromAnalysis(analysis, {
        preset: texture,
        tracking,
        swells,
        fallbackPitchClass: note,
      }),
    [analysis, texture, tracking, swells, note],
  );

  const detected = analysis.isAtonal
    ? "No clear key, so the track uses C unless you pick a note."
    : `Sounds like it's in ${NOTE_NAMES[analysis.globalPitchClass]}.`;
  const cleanName = sanitizeTrackName(name);
  const replaces = tracks?.includes(cleanName) ?? false;

  const add = async (thenPlay: boolean) => {
    if (status !== "connected" && !(await connect())) return;
    setProgress({
      sentBytes: 0,
      totalBytes: result.midiBytes.length,
      stage: "Preparing",
    });
    const ok = await uploadTrack(cleanName, result.midiBytes, setProgress);
    setProgress(null);
    if (!ok) return;
    await saveTrackAudio(cleanName, file);
    const key = `track:${cleanName}`;
    notify(`Added ${titleFromTrackName(cleanName)} to your Sensate.`);
    if (thenPlay) {
      void start(
        {
          key,
          title: titleFromTrackName(cleanName),
          trackName: cleanName,
          audio: { src: URL.createObjectURL(file), label: file.name },
          durationMs: analysis.durationSec * 1000,
        },
        false,
      );
    }
    void navigate({ to: "/", search: { item: key } });
  };

  const download = () => {
    const copy = new Uint8Array(result.midiBytes);
    const url = URL.createObjectURL(new Blob([copy], { type: "audio/midi" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cleanName}.mid`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="mt-12 space-y-12">
      <section>
        <h2 className="font-display text-xl">Texture</h2>
        <div
          role="radiogroup"
          aria-label="Texture"
          className="mt-4 grid gap-3 sm:grid-cols-3"
        >
          {TEXTURES.map((t) => (
            <label
              key={t.value}
              className={cx(
                "cursor-pointer rounded-lg p-4 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                texture === t.value
                  ? "bg-raised shadow-[0_0_0_1.5px_var(--accent)]"
                  : "shadow-[0_0_0_1px_var(--line-strong)] hover:bg-sunken",
              )}
            >
              <input
                type="radio"
                name="texture"
                value={t.value}
                checked={texture === t.value}
                onChange={() => setTexture(t.value)}
                className="sr-only"
              />
              <span
                className={cx(
                  "block font-medium",
                  texture === t.value && "text-accent-strong",
                )}
              >
                {t.label}
              </span>
              <span className="mt-1 block text-sm text-muted">
                {t.description}
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-6">
        <h2 className="font-display text-xl">Pitch</h2>
        <p className="-mt-4 text-sm text-muted">{detected}</p>
        <Setting
          label="Follow"
          description={
            tracking === "lock"
              ? "Holds the song's home note the whole way through. Calmest, and right for most music."
              : "Moves with slow changes in harmony, holding each note at least half a minute."
          }
        >
          <Segmented
            label="Follow"
            value={tracking}
            options={[
              { value: "lock", label: "The key" },
              { value: "harmony", label: "Chord changes" },
            ]}
            onChange={setTracking}
            disabled={note !== null}
          />
        </Setting>
        <Setting
          label="Note"
          description="Pick a note yourself for rain, noise or spoken audio, or if you prefer a deeper or higher feel."
        >
          <select
            value={note ?? ""}
            onChange={(e) =>
              setNote(e.target.value === "" ? null : Number(e.target.value))
            }
            className="h-9 rounded-md border border-line-strong bg-bg px-2 text-sm"
          >
            <option value="">Match the audio</option>
            {NOTE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        </Setting>
        <Setting
          label="Swells"
          description="Lets the vibration rise and fall with the audio's loudness. Best for waves, storms and dynamic music."
        >
          <Switch checked={swells} onCheckedChange={setSwells} />
        </Setting>
      </section>

      <section>
        <h2 className="font-display text-xl">Preview</h2>
        <p className="mt-1 text-sm text-muted">
          Each bar is a note your Sensate plays, grouped by voice.
        </p>
        <Timeline
          notes={result.notes}
          voices={result.voices}
          durationSec={result.durationSec}
        />
      </section>

      <section className="border-t border-line pt-8">
        <label className="block max-w-sm">
          <span className="text-sm font-medium">Name on your Sensate</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setName(cleanName)}
            maxLength={36}
            spellCheck={false}
            className="mt-1.5 block h-10 w-full rounded-md border border-line-strong bg-bg px-3 outline-none focus:border-accent"
          />
          {replaces && (
            <span className="mt-1.5 block text-sm text-muted">
              Replaces the track that already has this name.
            </span>
          )}
        </label>

        <div className="mt-6">
          {progress ? (
            <div className="max-w-sm">
              <TransferBar progress={progress} />
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                onClick={() => void add(true)}
                disabled={!cleanName}
              >
                <Play aria-hidden className="size-4" fill="currentColor" />
                {status === "connected"
                  ? "Add and play"
                  : "Connect, add and play"}
              </Button>
              <Button onClick={() => void add(false)} disabled={!cleanName}>
                <Plus aria-hidden className="size-4" />
                Add to Sensate
              </Button>
              <Button variant="quiet" onClick={download}>
                <Download aria-hidden className="size-4" />
                Download MIDI file
              </Button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function Setting({
  label,
  description,
  children,
}: {
  label: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-x-8 gap-y-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
      <span className="pt-1.5 font-medium">{label}</span>
      <div>
        {children}
        <p className="mt-2 max-w-[52ch] text-sm text-muted">{description}</p>
      </div>
    </div>
  );
}

function Timeline({
  notes,
  voices,
  durationSec,
}: {
  notes: readonly MidiNoteEvent[];
  voices: readonly string[];
  durationSec: number;
}) {
  const rowH = 22;
  const height = voices.length * rowH;
  const span = Math.max(1, durationSec);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="mt-5">
      <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-4">
        <div>
          {voices.map((v) => (
            <div
              key={v}
              className="truncate text-xs leading-[22px] text-muted"
              title={v}
            >
              {v}
            </div>
          ))}
        </div>
        <svg
          viewBox={`0 0 1000 ${height}`}
          preserveAspectRatio="none"
          className="w-full"
          style={{ height }}
          role="img"
          aria-label={`${notes.length} notes across ${voices.length} voices`}
        >
          {voices.map((v, i) => (
            <line
              key={v}
              x1="0"
              x2="1000"
              y1={i * rowH + rowH / 2}
              y2={i * rowH + rowH / 2}
              stroke="var(--line)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {notes.map((n, i) => {
            const row = voices.indexOf(n.voice);
            const x = (n.startSec / span) * 1000;
            const w = Math.max(2, ((n.endSec - n.startSec) / span) * 1000);
            return (
              <rect
                key={`${i}-${n.startSec}`}
                x={x}
                y={row * rowH + 5}
                width={w}
                height={rowH - 10}
                rx="3"
                fill="var(--accent)"
                opacity={0.45 + (n.velocity / 127) * 0.55}
              />
            );
          })}
        </svg>
        <div />
        <div className="mt-2 flex justify-between text-xs text-muted tabular">
          {ticks.map((t) => (
            <span key={t}>{formatClock(t * span * 1000)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
