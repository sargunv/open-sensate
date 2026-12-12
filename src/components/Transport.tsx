import { Pause, Play, Repeat, Square } from "lucide-react";
import { useState } from "react";

import { formatClock } from "../lib/format";
import { MAX_INTENSITY } from "../lib/protocol";
import {
  type AudioSource,
  usePlaybackPosition,
  useSensate,
} from "../lib/sensate";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { Slider } from "../ui/Slider";

export interface TransportItem {
  key: string;
  title: string;
  trackName: string;
  durationMs: number | null;
  hasAudio: boolean;
}

interface TransportProps {
  item: TransportItem;
  /** Builds the soundscape when playback starts. */
  resolveAudio?: () => AudioSource | null;
  canRepeat?: boolean;
}

export function Transport({
  item,
  resolveAudio,
  canRepeat = true,
}: TransportProps) {
  const { nowPlaying, phase, status, start, pause, resume, stop } =
    useSensate();
  const [repeat, setRepeat] = useState(false);
  const isCurrent =
    nowPlaying?.key === item.key &&
    nowPlaying.trackName === item.trackName &&
    phase !== null;
  const active =
    isCurrent &&
    (phase === "playing" || phase === "paused" || phase === "starting");
  const looping = active ? (nowPlaying?.loop ?? false) : repeat;

  const play = () =>
    void start(
      {
        key: item.key,
        title: item.title,
        trackName: item.trackName,
        audio: resolveAudio?.() ?? null,
        durationMs: item.durationMs,
      },
      repeat,
    );

  return (
    <div className="space-y-6">
      <Progress item={item} isCurrent={isCurrent} />
      <div className="flex flex-wrap items-center gap-3">
        {active && phase === "playing" ? (
          <Button
            variant="primary"
            className="h-11 min-w-32 px-5"
            onClick={() => void pause()}
          >
            <Pause aria-hidden className="size-4" fill="currentColor" />
            Pause
          </Button>
        ) : active && phase === "paused" ? (
          <Button
            variant="primary"
            className="h-11 min-w-32 px-5"
            onClick={() => void resume()}
          >
            <Play aria-hidden className="size-4" fill="currentColor" />
            Resume
          </Button>
        ) : (
          <Button
            variant="primary"
            className="h-11 min-w-32 px-5"
            disabled={phase === "starting" || status === "connecting"}
            onClick={play}
          >
            <Play aria-hidden className="size-4" fill="currentColor" />
            {phase === "starting" && isCurrent
              ? "Starting…"
              : status === "connected"
                ? isCurrent && phase === "ended"
                  ? "Play again"
                  : "Play"
                : "Connect and play"}
          </Button>
        )}
        {active && (
          <Button className="h-11" onClick={() => void stop()}>
            <Square aria-hidden className="size-3.5" fill="currentColor" />
            Stop
          </Button>
        )}
        {canRepeat && (
          <button
            type="button"
            aria-pressed={looping}
            disabled={active}
            title={active ? "Stop to change repeat" : undefined}
            onClick={() => setRepeat((r) => !r)}
            className={cx(
              "ml-auto inline-flex h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed",
              looping
                ? "text-accent-strong"
                : "text-muted hover:text-ink disabled:hover:text-muted",
            )}
          >
            <Repeat aria-hidden className="size-4" />
            {looping ? "Repeat on" : "Repeat off"}
          </button>
        )}
      </div>
      <Levels hasAudio={item.hasAudio} />
    </div>
  );
}

function Progress({
  item,
  isCurrent,
}: {
  item: TransportItem;
  isCurrent: boolean;
}) {
  const { phase } = useSensate();
  const position = usePlaybackPosition();
  const elapsed = isCurrent ? position : 0;
  const duration = item.durationMs;
  const fraction = duration ? Math.min(1, elapsed / duration) : 0;
  const label =
    isCurrent && phase === "paused"
      ? "Paused"
      : isCurrent && phase === "ended"
        ? "Finished"
        : null;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm text-muted tabular">
        <span>
          <span className="text-ink">{formatClock(elapsed)}</span>
          {label && <span className="ml-2">{label}</span>}
        </span>
        {duration ? <span>{formatClock(duration)}</span> : null}
      </div>
      {duration ? (
        <div className="mt-2 h-[3px] rounded-full bg-line" aria-hidden>
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-300 ease-linear"
            style={{ width: `${fraction * 100}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

function Levels({ hasAudio }: { hasAudio: boolean }) {
  const { intensity, setIntensity, audioVolume, setAudioVolume, status } =
    useSensate();
  const pct = Math.round((intensity / MAX_INTENSITY) * 100);
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)_3.5rem] sm:items-center">
      <span className="text-sm text-muted">Vibration</span>
      <Slider
        label="Vibration intensity"
        valueText={`${pct}%`}
        min={0}
        max={MAX_INTENSITY}
        value={intensity}
        disabled={status !== "connected"}
        onValueChange={setIntensity}
      />
      <span className="hidden text-right text-sm tabular sm:block">
        {status === "connected" ? `${pct}%` : ""}
      </span>
      {hasAudio && (
        <>
          <span className="text-sm text-muted">Soundscape</span>
          <Slider
            label="Soundscape volume"
            valueText={`${Math.round(audioVolume * 100)}%`}
            min={0}
            max={100}
            value={Math.round(audioVolume * 100)}
            onValueChange={(v) => setAudioVolume(v / 100)}
          />
          <span className="hidden text-right text-sm tabular sm:block">
            {Math.round(audioVolume * 100)}%
          </span>
        </>
      )}
    </div>
  );
}
