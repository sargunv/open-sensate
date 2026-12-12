import { useEffect, useRef, useState } from "react";

import type { TransferProgress } from "../lib/ble";
import { errorMessage, formatBytes, formatClock } from "../lib/format";
import {
  matchCatalogFile,
  type SessionGroup,
  type SessionLength,
} from "../lib/library";
import { parseAndValidateSensateMidi } from "../lib/midi";
import { sanitizeTrackName } from "../lib/protocol";
import { SESSIONS, useSensate } from "../lib/sensate";
import { Button, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FileButton } from "../ui/FileButton";

/**
 * Estimates the time left from the average rate since the current stage
 * began. Returns null until there's enough data for a steady estimate.
 */
function useTimeLeft(progress: TransferProgress): number | null {
  const anchor = useRef<{ stage: string; bytes: number; at: number } | null>(
    null,
  );
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const { stage, sentBytes, totalBytes } = progress;

  useEffect(() => {
    const now = performance.now();
    const start = anchor.current;
    if (!start || start.stage !== stage || sentBytes < start.bytes) {
      anchor.current = { stage, bytes: sentBytes, at: now };
      setTimeLeft(null);
      return;
    }
    const elapsed = now - start.at;
    const sent = sentBytes - start.bytes;
    if (elapsed < 3000 || sent <= 0) return;
    setTimeLeft(((totalBytes - sentBytes) * elapsed) / sent);
  }, [stage, sentBytes, totalBytes]);

  return stage === "Sending" ? timeLeft : null;
}

function formatTimeLeft(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return "A few seconds left";
  if (seconds < 60) return "Less than a minute left";
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "About a minute left" : `About ${minutes} min left`;
}

export function TransferBar({ progress }: { progress: TransferProgress }) {
  const pct = progress.totalBytes
    ? Math.round((progress.sentBytes / progress.totalBytes) * 100)
    : 0;
  const timeLeft = useTimeLeft(progress);
  return (
    <div>
      <div className="flex justify-between gap-4 text-sm text-muted tabular">
        <span>{progress.stage}…</span>
        <span className="flex gap-3">
          {timeLeft !== null && (
            <span className="text-faint">{formatTimeLeft(timeLeft)}</span>
          )}
          <span>{pct}%</span>
        </span>
      </div>
      <div
        className="mt-2 h-[3px] rounded-full bg-line"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Transfer progress"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function sessionLengthTitle(
  session: SessionGroup,
  length: SessionLength,
): string {
  return session.lengths.length > 1 && length.minutes
    ? `${session.title}, ${length.minutes} min`
    : session.title;
}

interface AddSessionDialogProps {
  session: SessionGroup;
  length: SessionLength;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddSessionDialog({
  session,
  length,
  open,
  onOpenChange,
}: AddSessionDialogProps) {
  const { uploadTrack, notify } = useSensate();
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<TransferProgress | null>(null);
  const title = sessionLengthTitle(session, length);

  const onFile = async (file: File) => {
    setError(null);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sameFile =
      matchCatalogFile(SESSIONS, file.name) === length.trackName ||
      (length.midiBytes !== null && bytes.length === length.midiBytes);
    if (!sameFile) {
      setError(
        `That doesn't look like the vibration track for ${title}. Choose the file you just downloaded.`,
      );
      return;
    }
    const parsed = parseAndValidateSensateMidi(bytes);
    if (parsed.errors.length > 0) {
      setError(parsed.errors[0] ?? null);
      return;
    }
    setProgress({ sentBytes: 0, totalBytes: bytes.length, stage: "Preparing" });
    const ok = await uploadTrack(length.trackName, bytes, setProgress);
    setProgress(null);
    if (ok) {
      notify(`Added ${title} to your Sensate.`);
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
      locked={progress !== null}
      title={`Add ${title}`}
      description="Sensate's server doesn't let other websites fetch its files, so this takes two steps."
    >
      {progress ? (
        <TransferBar progress={progress} />
      ) : (
        <ol className="space-y-5">
          <li className="flex items-start gap-4">
            <span className="font-display text-xl leading-none text-faint">
              1
            </span>
            <div className="flex-1">
              <p>Download the vibration track.</p>
              <LinkButton
                className="mt-3"
                size="sm"
                href={length.midiUrl ?? undefined}
                download
              >
                Download{" "}
                {length.midiBytes ? `(${formatBytes(length.midiBytes)})` : ""}
              </LinkButton>
            </div>
          </li>
          <li className="flex items-start gap-4">
            <span className="font-display text-xl leading-none text-faint">
              2
            </span>
            <div className="flex-1">
              <p>Choose the file you downloaded.</p>
              <div className="mt-3">
                <FileButton
                  size="sm"
                  accept=".mid,.midi,audio/midi,audio/mid"
                  onFile={(f) => void onFile(f)}
                >
                  Choose file
                </FileButton>
              </div>
              {error && <p className="mt-3 text-sm text-danger">{error}</p>}
            </div>
          </li>
        </ol>
      )}
    </Dialog>
  );
}

interface AddTrackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (trackName: string) => void;
}

interface ChosenFile {
  fileName: string;
  bytes: Uint8Array;
  durationSec: number;
  voices: number;
  errors: string[];
  warnings: string[];
  recognized: string | null;
}

export function AddTrackDialog({
  open,
  onOpenChange,
  onAdded,
}: AddTrackDialogProps) {
  const { uploadTrack, tracks, notify } = useSensate();
  const [chosen, setChosen] = useState<ChosenFile | null>(null);
  const [name, setName] = useState("");
  const [progress, setProgress] = useState<TransferProgress | null>(null);

  const reset = () => {
    setChosen(null);
    setName("");
    setProgress(null);
  };

  const onFile = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseAndValidateSensateMidi(bytes);
      const recognized = matchCatalogFile(SESSIONS, file.name);
      setChosen({
        fileName: file.name,
        bytes,
        durationSec: parsed.durationSec,
        voices: parsed.voices.length,
        errors: parsed.errors,
        warnings: parsed.warnings,
        recognized,
      });
      setName(recognized ?? sanitizeTrackName(file.name));
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const cleanName = sanitizeTrackName(name);
  const replaces = tracks?.includes(cleanName) ?? false;
  const canAdd = chosen !== null && chosen.errors.length === 0 && name !== "";

  const add = async () => {
    if (!chosen) return;
    setProgress({
      sentBytes: 0,
      totalBytes: chosen.bytes.length,
      stage: "Preparing",
    });
    const ok = await uploadTrack(cleanName, chosen.bytes, setProgress);
    setProgress(null);
    if (ok) {
      notify("Added the track to your Sensate.");
      onAdded(cleanName);
      reset();
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      locked={progress !== null}
      title="Add a track"
      description="Add a vibration track saved as a MIDI file, such as one you made on the Create page."
    >
      {progress ? (
        <TransferBar progress={progress} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <FileButton
              size="sm"
              accept=".mid,.midi,audio/midi,audio/mid"
              onFile={(f) => void onFile(f)}
            >
              {chosen ? "Choose another file" : "Choose MIDI file"}
            </FileButton>
            {chosen && (
              <span className="min-w-0 truncate text-sm text-muted">
                {chosen.fileName}
              </span>
            )}
          </div>

          {chosen && chosen.errors.length > 0 && (
            <div className="space-y-1 text-sm text-danger">
              <p>Sensate can't play this file:</p>
              <ul className="list-disc space-y-1 pl-5">
                {chosen.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {chosen && chosen.errors.length === 0 && (
            <>
              <p className="text-sm text-muted">
                {formatClock(chosen.durationSec * 1000)} long,{" "}
                {chosen.voices === 1 ? "1 voice" : `${chosen.voices} voices`}.
                {chosen.warnings.map((w) => ` ${w}`)}
              </p>
              <label className="block">
                <span className="text-sm font-medium">
                  Name on your Sensate
                </span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => setName(cleanName)}
                  maxLength={36}
                  spellCheck={false}
                  className="mt-1.5 block h-10 w-full rounded-md border border-line-strong bg-bg px-3 text-base outline-none focus:border-accent"
                />
                <span className="mt-1.5 block text-sm text-muted">
                  {chosen.recognized === cleanName
                    ? "This is one of Sensate's free sessions, so it keeps its original name."
                    : replaces
                      ? "Replaces the track that already has this name."
                      : "Letters, numbers, dashes and underscores."}
                </span>
              </label>
            </>
          )}

          <div className="flex justify-end gap-3 pt-1">
            <Button
              size="sm"
              variant="quiet"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!canAdd}
              onClick={() => void add()}
            >
              Add to Sensate
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

interface RemoveTrackDialogProps {
  title: string;
  trackName: string;
  isSession: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRemoved?: () => void;
}

export function RemoveTrackDialog({
  title,
  trackName,
  isSession,
  open,
  onOpenChange,
  onRemoved,
}: RemoveTrackDialogProps) {
  const { deleteTrack, notify } = useSensate();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      locked={busy}
      title={`Remove ${title}?`}
      description={
        isSession
          ? "You can add it back later from this page."
          : "To add it back later, you'll need the MIDI file again."
      }
    >
      <div className="flex justify-end gap-3">
        <Button size="sm" variant="quiet" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void deleteTrack(trackName).then((ok) => {
              setBusy(false);
              if (ok) {
                notify(`Removed ${title} from your Sensate.`);
                onOpenChange(false);
                onRemoved?.();
              }
            });
          }}
        >
          {busy ? "Removing…" : "Remove"}
        </Button>
      </div>
    </Dialog>
  );
}
