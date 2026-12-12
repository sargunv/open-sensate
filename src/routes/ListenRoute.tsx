import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Download, Plus } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import {
  AddSessionDialog,
  AddTrackDialog,
  RemoveTrackDialog,
  sessionLengthTitle,
} from "../components/TrackDialogs";
import { Transport } from "../components/Transport";
import {
  forgetTrackAudio,
  loadTrackAudio,
  saveTrackAudio,
  type StoredAudio,
} from "../lib/audio-store";
import { formatBytes, formatMinutes } from "../lib/format";
import {
  type CustomTrack,
  customTracks,
  findSessionLength,
  type LibraryItem,
  RAMP_RANGE,
  type SessionGroup,
  SINE_RANGE,
  TONES,
  type ToneItem,
  toneTrackName,
} from "../lib/library";
import { SESSIONS, useSensate } from "../lib/sensate";
import { Button, LinkButton } from "../ui/Button";
import { cx } from "../ui/cx";
import { FileButton } from "../ui/FileButton";
import { Segmented } from "../ui/Segmented";
import { Slider } from "../ui/Slider";

export function ListenRoute() {
  const { item: selectedKey } = useSearch({ from: "/" });
  const { tracks } = useSensate();
  const yourTracks = useMemo(
    () => customTracks(tracks ?? [], SESSIONS),
    [tracks],
  );
  const items: LibraryItem[] = [...SESSIONS, ...yourTracks, ...TONES];
  const selected = items.find((i) => i.key === selectedKey) ?? null;

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-16">
      <div className={cx(selected && "hidden lg:block")}>
        <Library selectedKey={selected?.key ?? null} yourTracks={yourTracks} />
      </div>
      <div className={cx(!selected && "hidden lg:block")}>
        <div className="lg:sticky lg:top-8">
          {selected ? (
            <>
              <Link
                to="/"
                search={{}}
                className="mb-6 -ml-1 inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-sm text-muted hover:text-ink lg:hidden"
              >
                <ArrowLeft aria-hidden className="size-4" />
                Library
              </Link>
              <ItemPanel key={selected.key} item={selected} />
            </>
          ) : (
            <Welcome />
          )}
        </div>
      </div>
    </div>
  );
}

function Welcome() {
  return (
    <div className="rounded-xl bg-raised p-8 shadow-[0_0_0_1px_var(--line)]">
      <h1 className="font-display text-2xl">Choose something to play</h1>
      <p className="mt-3 max-w-[52ch] text-muted">
        Sessions pair a soundscape played here with vibration from your Sensate.
        Rest the Sensate on your chest, put on headphones, and press play.
      </p>
    </div>
  );
}

/* Library list */

function Library({
  selectedKey,
  yourTracks,
}: {
  selectedKey: string | null;
  yourTracks: CustomTrack[];
}) {
  const { status, tracks } = useSensate();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-12">
      <Section title="Sessions">
        {SESSIONS.length === 0 ? (
          <Empty>
            This copy of Open Sensate doesn't include Sensate's sessions.
          </Empty>
        ) : (
          <ul>
            {SESSIONS.map((session) => {
              const onDevice =
                tracks === null
                  ? null
                  : session.lengths.some((l) => tracks.includes(l.trackName));
              return (
                <Row
                  key={session.key}
                  itemKey={session.key}
                  selected={selectedKey === session.key}
                  title={session.title}
                  subtitle={session.subtitle}
                  meta={
                    onDevice === false
                      ? "Not on your Sensate"
                      : formatMinutes(session.lengths.map((l) => l.minutes))
                  }
                />
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        title="Your tracks"
        action={
          status === "connected" && (
            <Button size="sm" variant="quiet" onClick={() => setAdding(true)}>
              <Plus aria-hidden className="size-4" />
              Add track
            </Button>
          )
        }
      >
        {status !== "connected" ? (
          <Empty>Connect your Sensate to see the tracks you've added.</Empty>
        ) : yourTracks.length === 0 ? (
          <Empty>
            Tracks you add or{" "}
            <Link
              to="/create"
              className="underline underline-offset-3 hover:text-ink"
            >
              create from your own audio
            </Link>{" "}
            show up here.
          </Empty>
        ) : (
          <ul>
            {yourTracks.map((track) => (
              <Row
                key={track.key}
                itemKey={track.key}
                selected={selectedKey === track.key}
                title={track.title}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Tones">
        <ul>
          {TONES.map((tone) => (
            <Row
              key={tone.key}
              itemKey={tone.key}
              selected={selectedKey === tone.key}
              title={tone.title}
            />
          ))}
        </ul>
      </Section>

      <AddTrackDialog
        open={adding}
        onOpenChange={setAdding}
        onAdded={(trackName) => {
          const key =
            findSessionLength(SESSIONS, trackName)?.session.key ??
            `track:${trackName}`;
          void navigate({ to: "/", search: { item: key } });
        }}
      />
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex min-h-9 items-center justify-between gap-4 border-b border-line-strong pb-2">
        <h2 className="font-display text-xl">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-sm text-muted">{children}</p>;
}

function Row({
  itemKey,
  selected,
  title,
  subtitle,
  meta,
}: {
  itemKey: string;
  selected: boolean;
  title: string;
  subtitle?: string | null;
  meta?: string;
}) {
  const { nowPlaying, phase } = useSensate();
  const playing =
    nowPlaying?.key === itemKey && (phase === "playing" || phase === "paused");
  return (
    <li className="border-b border-line">
      <Link
        to="/"
        search={{ item: itemKey }}
        aria-current={selected ? "true" : undefined}
        className={cx(
          "-mx-3 flex items-baseline gap-4 rounded-md px-3 py-3 transition-colors",
          selected
            ? "bg-raised shadow-[0_0_0_1px_var(--line)]"
            : "hover:bg-sunken",
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block font-display text-lg">{title}</span>
          {subtitle && (
            <span className="block text-sm text-muted">{subtitle}</span>
          )}
        </span>
        {playing ? (
          <span className="flex items-center gap-1.5 text-sm text-accent-strong">
            <span
              aria-hidden
              className="size-2 rounded-full border-2 border-current"
            />
            {phase === "paused" ? "Paused" : "Playing"}
          </span>
        ) : (
          meta && <span className="shrink-0 text-sm text-muted">{meta}</span>
        )}
      </Link>
    </li>
  );
}

/* Item panels */

function ItemPanel({ item }: { item: LibraryItem }) {
  return (
    <article className="lg:rounded-xl lg:bg-raised lg:p-8 lg:shadow-[0_0_0_1px_var(--line)]">
      {item.kind === "session" ? (
        <SessionPanel session={item} />
      ) : item.kind === "track" ? (
        <TrackPanel track={item} />
      ) : (
        <TonePanel tone={item} />
      )}
    </article>
  );
}

function PanelHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mb-8">
      <h1 className="font-display text-3xl text-balance">{title}</h1>
      {description && (
        <p className="mt-2 max-w-[56ch] text-muted">{description}</p>
      )}
      {children && <div className="mt-5">{children}</div>}
    </header>
  );
}

function SessionPanel({ session }: { session: SessionGroup }) {
  const { tracks, nowPlaying } = useSensate();
  const [index, setIndex] = useState(() => {
    const playing = session.lengths.findIndex(
      (l) => l.trackName === nowPlaying?.trackName,
    );
    return playing === -1 ? 0 : playing;
  });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const length = session.lengths[index] ?? session.lengths[0];
  if (!length) return null;
  const onDevice = tracks === null ? null : tracks.includes(length.trackName);
  const title = sessionLengthTitle(session, length);
  const audioUrl = length.audioUrl;

  return (
    <>
      <PanelHeader
        title={session.title}
        description={session.subtitle ?? "A free session from Sensate."}
      >
        {session.lengths.length > 1 && (
          <Segmented
            label="Length"
            value={length.trackName}
            options={session.lengths.map((l) => ({
              value: l.trackName,
              label: l.minutes ? `${l.minutes} min` : l.trackName,
            }))}
            onChange={(name) =>
              setIndex(session.lengths.findIndex((l) => l.trackName === name))
            }
          />
        )}
      </PanelHeader>

      {onDevice === false ? (
        <div className="rounded-lg bg-sunken p-5">
          <p>This session isn't on your Sensate yet.</p>
          <Button
            variant="primary"
            className="mt-4"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-4" />
            Add to Sensate
          </Button>
        </div>
      ) : (
        <Transport
          item={{
            key: session.key,
            title,
            trackName: length.trackName,
            durationMs: length.minutes ? length.minutes * 60_000 : null,
            hasAudio: audioUrl !== null,
          }}
          resolveAudio={() =>
            audioUrl ? { src: audioUrl, label: "Soundscape" } : null
          }
        />
      )}

      {!audioUrl && (
        <p className="mt-6 text-sm text-muted">
          Sensate ships this length's soundscape only inside its own app, so
          here it plays vibration only.
        </p>
      )}

      <div className="mt-10 border-t border-line pt-6">
        <h2 className="text-sm font-semibold">Files</h2>
        <ul className="mt-2">
          {audioUrl && (
            <FileRow
              name="Soundscape"
              detail={`MP3, ${formatBytes(length.audioBytes)}`}
              href={audioUrl}
              note="Opens in a new tab, where you can save it."
            />
          )}
          {length.midiUrl && (
            <FileRow
              name="Vibration track"
              detail={`MIDI, ${formatBytes(length.midiBytes)}`}
              href={length.midiUrl}
            />
          )}
        </ul>
        {onDevice && (
          <Button
            size="sm"
            variant="quiet"
            className="-ml-3 mt-4 text-danger hover:text-danger"
            onClick={() => setRemoving(true)}
          >
            Remove from Sensate
          </Button>
        )}
      </div>

      <AddSessionDialog
        session={session}
        length={length}
        open={adding}
        onOpenChange={setAdding}
      />
      <RemoveTrackDialog
        title={title}
        trackName={length.trackName}
        isSession
        open={removing}
        onOpenChange={setRemoving}
      />
    </>
  );
}

function FileRow({
  name,
  detail,
  href,
  note,
}: {
  name: string;
  detail: string;
  href: string;
  note?: string;
}) {
  return (
    <li className="flex items-center gap-4 py-2">
      <div className="min-w-0 flex-1">
        <p>
          {name} <span className="text-muted">{detail}</span>
        </p>
        {note && <p className="text-sm text-muted">{note}</p>}
      </div>
      <LinkButton
        size="sm"
        variant="secondary"
        href={href}
        target="_blank"
        rel="noreferrer"
        download
      >
        <Download aria-hidden className="size-4" />
        Download
      </LinkButton>
    </li>
  );
}

function TrackPanel({ track }: { track: CustomTrack }) {
  const navigate = useNavigate();
  const [stored, setStored] = useState<StoredAudio | null>(null);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    let live = true;
    void loadTrackAudio(track.trackName).then((a) => {
      if (live) setStored(a);
    });
    return () => {
      live = false;
    };
  }, [track.trackName]);

  return (
    <>
      <PanelHeader
        title={track.title}
        description="A track you added to your Sensate."
      />
      <Transport
        item={{
          key: track.key,
          title: track.title,
          trackName: track.trackName,
          durationMs: null,
          hasAudio: stored !== null,
        }}
        resolveAudio={() =>
          stored
            ? { src: URL.createObjectURL(stored.blob), label: stored.fileName }
            : null
        }
      />

      <div className="mt-10 border-t border-line pt-6">
        <h2 className="text-sm font-semibold">Soundscape</h2>
        {stored ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 truncate">
              Plays with <span className="text-muted">{stored.fileName}</span>
            </p>
            <div className="flex gap-2">
              <FileButton
                size="sm"
                variant="quiet"
                accept="audio/*"
                onFile={(file) => {
                  void saveTrackAudio(track.trackName, file);
                  setStored({ fileName: file.name, blob: file });
                }}
              >
                Change
              </FileButton>
              <Button
                size="sm"
                variant="quiet"
                onClick={() => {
                  void forgetTrackAudio(track.trackName);
                  setStored(null);
                }}
              >
                Remove
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-2">
            <p className="text-sm text-muted">
              Choose an audio file to play alongside the vibration. This browser
              remembers it for next time.
            </p>
            <div className="mt-3">
              <FileButton
                size="sm"
                accept="audio/*"
                onFile={(file) => {
                  void saveTrackAudio(track.trackName, file);
                  setStored({ fileName: file.name, blob: file });
                }}
              >
                Choose audio
              </FileButton>
            </div>
          </div>
        )}
        <Button
          size="sm"
          variant="quiet"
          className="-ml-3 mt-6 text-danger hover:text-danger"
          onClick={() => setRemoving(true)}
        >
          Remove from Sensate
        </Button>
      </div>

      <RemoveTrackDialog
        title={track.title}
        trackName={track.trackName}
        isSession={false}
        open={removing}
        onOpenChange={setRemoving}
        onRemoved={() => {
          void forgetTrackAudio(track.trackName);
          void navigate({ to: "/", search: {} });
        }}
      />
    </>
  );
}

function TonePanel({ tone }: { tone: ToneItem }) {
  const { nowPlaying, phase, start } = useSensate();
  const [sine, setSine] = useState<number>(SINE_RANGE.initial);
  const [ramp, setRamp] = useState<number>(RAMP_RANGE.initial);
  const [test, setTest] = useState<"low" | "high">("low");

  const setting =
    tone.tone === "sine" ? sine : tone.tone === "ramp" ? ramp : test;
  const trackName = toneTrackName(tone.tone, setting);
  const title = toneTitle(tone.tone, setting);

  // Changing the setting while the tone plays switches to the new tone.
  const retune = (next: number | "low" | "high") => {
    if (nowPlaying?.key !== tone.key || phase !== "playing") return;
    void start(
      {
        key: tone.key,
        title: toneTitle(tone.tone, next),
        trackName: toneTrackName(tone.tone, next),
        audio: null,
        durationMs: null,
      },
      false,
    );
  };

  return (
    <>
      <PanelHeader title={tone.title} description={tone.description}>
        {tone.tone === "sine" && (
          <ToneSlider
            label="Frequency"
            unit="Hz"
            range={SINE_RANGE}
            value={sine}
            onChange={setSine}
            onCommit={retune}
          />
        )}
        {tone.tone === "ramp" && (
          <ToneSlider
            label="Step"
            range={RAMP_RANGE}
            value={ramp}
            onChange={setRamp}
            onCommit={retune}
          />
        )}
        {tone.tone === "test" && (
          <Segmented
            label="Tone"
            value={test}
            options={[
              { value: "low", label: "Low" },
              { value: "high", label: "High, 500 Hz" },
            ]}
            onChange={(next) => {
              setTest(next);
              retune(next);
            }}
          />
        )}
      </PanelHeader>
      <Transport
        item={{
          key: tone.key,
          title,
          trackName,
          durationMs: null,
          hasAudio: false,
        }}
        canRepeat={false}
      />
    </>
  );
}

function toneTitle(
  tone: ToneItem["tone"],
  setting: number | "low" | "high",
): string {
  switch (tone) {
    case "sine":
      return `Sine wave, ${setting} Hz`;
    case "ramp":
      return `Ramp, step ${setting}`;
    case "test":
      return setting === "high" ? "High test tone" : "Low test tone";
  }
}

function ToneSlider({
  label,
  unit,
  range,
  value,
  onChange,
  onCommit,
}: {
  label: string;
  unit?: string;
  range: { min: number; max: number };
  value: number;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
}) {
  return (
    <div className="grid max-w-md grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-x-5 gap-y-1">
      <span className="col-span-2 text-sm text-muted">{label}</span>
      <Slider
        label={label}
        valueText={unit ? `${value} ${unit}` : String(value)}
        min={range.min}
        max={range.max}
        value={value}
        onValueChange={onChange}
        onValueCommit={onCommit}
      />
      <span className="text-right font-display text-xl tabular">
        {value}
        {unit && (
          <span className="ml-1 font-sans text-sm text-muted">{unit}</span>
        )}
      </span>
    </div>
  );
}
