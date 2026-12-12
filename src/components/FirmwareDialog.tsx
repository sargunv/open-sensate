import { useState } from "react";

import type { TransferProgress } from "../lib/ble";
import type { FirmwareRelease } from "../lib/catalog";
import { formatBytes } from "../lib/format";
import {
  type FirmwareImageInspection,
  inspectFirmwareImage,
} from "../lib/protocol";
import { useSensate } from "../lib/sensate";
import { Button, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FileButton } from "../ui/FileButton";
import { TransferBar } from "./TrackDialogs";

interface FirmwareDialogProps {
  open: boolean;
  /** The release to install, or null to install any chosen file. */
  target: FirmwareRelease | null;
  onOpenChange: (open: boolean) => void;
}

interface Chosen {
  fileName: string;
  bytes: Uint8Array;
  info: FirmwareImageInspection;
}

export function FirmwareDialog({
  open,
  target,
  onOpenChange,
}: FirmwareDialogProps) {
  const { flashFirmware } = useSensate();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [progress, setProgress] = useState<TransferProgress | null>(null);
  const [done, setDone] = useState(false);

  const close = (next: boolean) => {
    if (!next) {
      setChosen(null);
      setDone(false);
    }
    onOpenChange(next);
  };

  const problem = chosen
    ? !chosen.info.validEsp32S3
      ? "This isn't firmware for this Sensate."
      : !chosen.info.hasSecureBootSignature
        ? "This firmware isn't signed by Sensate, so your Sensate would refuse it."
        : null
    : null;

  const install = async () => {
    if (!chosen) return;
    setProgress({
      sentBytes: 0,
      totalBytes: chosen.bytes.length,
      stage: "Preparing",
    });
    const ok = await flashFirmware(chosen.bytes, setProgress);
    setProgress(null);
    if (ok) setDone(true);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      locked={progress !== null}
      title={target ? `Update to ${target.version}` : "Install firmware"}
    >
      {done ? (
        <div className="space-y-5">
          <p>
            Your Sensate is restarting with the new firmware. Connect again in a
            minute.
          </p>
          <div className="flex justify-end">
            <Button size="sm" variant="primary" onClick={() => close(false)}>
              Done
            </Button>
          </div>
        </div>
      ) : progress ? (
        <div className="space-y-4">
          <TransferBar progress={progress} />
          <p className="text-sm text-muted">
            Keep this page open and your Sensate nearby.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          <ol className="space-y-5">
            {target?.downloadUrl && (
              <li className="flex items-start gap-4">
                <span className="font-display text-xl leading-none text-faint">
                  1
                </span>
                <div className="flex-1">
                  <p>Download the firmware.</p>
                  <LinkButton
                    className="mt-3"
                    size="sm"
                    href={target.downloadUrl}
                    download
                  >
                    Download {target.version}{" "}
                    {target.sizeBytes
                      ? `(${formatBytes(target.sizeBytes)})`
                      : ""}
                  </LinkButton>
                </div>
              </li>
            )}
            <li className="flex items-start gap-4">
              {target?.downloadUrl && (
                <span className="font-display text-xl leading-none text-faint">
                  2
                </span>
              )}
              <div className="flex-1">
                <p>Choose the firmware file.</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <FileButton
                    size="sm"
                    accept=".bin,application/octet-stream"
                    onFile={(file) =>
                      void file.arrayBuffer().then((buf) => {
                        const bytes = new Uint8Array(buf);
                        setChosen({
                          fileName: file.name,
                          bytes,
                          info: inspectFirmwareImage(bytes),
                        });
                      })
                    }
                  >
                    Choose file
                  </FileButton>
                  {chosen && (
                    <span className="min-w-0 truncate text-sm text-muted">
                      {chosen.fileName}
                    </span>
                  )}
                </div>
                {chosen &&
                  (problem ? (
                    <p className="mt-3 text-sm text-danger">{problem}</p>
                  ) : (
                    <p className="mt-3 text-sm text-muted">
                      Signed firmware
                      {chosen.info.appVersion
                        ? `, version ${chosen.info.appVersion}`
                        : ""}
                      , {formatBytes(chosen.bytes.length)}.
                    </p>
                  ))}
              </div>
            </li>
          </ol>
          <p className="text-sm text-muted">
            Keep your Sensate plugged in and close by while it installs.
          </p>
          <div className="flex justify-end gap-3">
            <Button size="sm" variant="quiet" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!chosen || problem !== null}
              onClick={() => void install()}
            >
              Install
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
