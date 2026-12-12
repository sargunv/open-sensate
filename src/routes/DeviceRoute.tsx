import { Check, Copy, Download } from "lucide-react";
import { type ReactNode, useState } from "react";

import { bluetoothHelp } from "../components/AppShell";
import { FirmwareDialog } from "../components/FirmwareDialog";
import { Pebble } from "../components/Pebble";
import {
  CATALOG,
  type FirmwareRelease,
  FIRMWARE_RELEASE_NOTES,
} from "../lib/catalog";
import { formatDate } from "../lib/format";
import {
  isFirmwareAtLeast,
  type LedMode,
  type RgbLedState,
} from "../lib/protocol";
import { useSensate } from "../lib/sensate";
import { clearWireLog, useWireLog } from "../lib/wire-log";
import { Button, LinkButton } from "../ui/Button";
import { cx } from "../ui/cx";
import { Segmented } from "../ui/Segmented";
import { Slider } from "../ui/Slider";

export function DeviceRoute() {
  const { status } = useSensate();
  return (
    <div className="max-w-4xl">
      <Hero />
      {status === "connected" && <LightSection />}
      <FirmwareSection />
      {status === "connected" && <DetailsSection />}
      <LogSection />
    </div>
  );
}

function Hero() {
  const {
    status,
    device,
    battery,
    led,
    connect,
    disconnect,
    bluetoothAvailable,
  } = useSensate();
  const connected = status === "connected" && device;
  return (
    <div className="flex flex-col items-start gap-6 pb-10 sm:flex-row sm:items-center sm:gap-10">
      <Pebble
        led={connected ? led : null}
        className="-my-4 size-44 shrink-0 sm:size-52"
      />
      <div>
        <h1 className="font-display text-3xl">
          {connected ? device.name : "No Sensate connected"}
        </h1>
        <p className="mt-2 max-w-[48ch] text-muted">
          {connected
            ? battery
              ? `${battery.percent}% battery, ${battery.usbConnected ? "plugged in" : "not plugged in"}.`
              : "Connected."
            : bluetoothAvailable
              ? "Hold your Sensate's button until its light turns on, then connect."
              : bluetoothHelp()}
        </p>
        <div className="mt-5">
          {connected ? (
            <Button size="sm" onClick={() => void disconnect()}>
              Disconnect
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={status === "connecting" || !bluetoothAvailable}
              onClick={() => void connect()}
            >
              {status === "connecting" ? "Connecting…" : "Connect"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-x-10 gap-y-4 border-t border-line py-8 md:grid-cols-[13rem_minmax(0,1fr)]">
      <div>
        <h2 className="font-display text-xl">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-muted">{description}</p>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/* Light */

type Rgb = readonly [number, number, number];

const SWATCHES: { name: string; hue: Rgb }[] = [
  { name: "Teal", hue: [0, 1, 1] },
  { name: "Blue", hue: [0, 0.3, 1] },
  { name: "Violet", hue: [0.55, 0, 1] },
  { name: "Rose", hue: [1, 0, 0.35] },
  { name: "Amber", hue: [1, 0.4, 0] },
  { name: "Warm white", hue: [1, 0.7, 0.4] },
  { name: "White", hue: [1, 1, 1] },
];

const DEFAULT_LED: RgbLedState = { r: 0, g: 40, b: 40, mode: 1 };

function hueOf(led: RgbLedState): Rgb {
  const peak = Math.max(led.r, led.g, led.b);
  if (peak === 0) return [0, 1, 1];
  return [led.r / peak, led.g / peak, led.b / peak];
}

function hueCss(hue: Rgb): string {
  return `rgb(${hue.map((c) => Math.round(c * 255)).join(" ")})`;
}

function hueHex(hue: Rgb): string {
  return `#${hue
    .map((c) =>
      Math.round(c * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function sameHue(a: Rgb, b: Rgb): boolean {
  return a.every((c, i) => Math.abs(c - (b[i] ?? 0)) < 0.06);
}

function LightSection() {
  const { led, setLed } = useSensate();
  const current = led ?? DEFAULT_LED;
  const hue = hueOf(current);
  const peak = Math.max(current.r, current.g, current.b);
  const brightness = Math.max(1, Math.round((peak / 255) * 100));

  const apply = (next: { hue?: Rgb; brightness?: number; mode?: LedMode }) => {
    const h = next.hue ?? hue;
    const p = Math.round(((next.brightness ?? brightness) / 100) * 255);
    setLed({
      r: Math.round(h[0] * p),
      g: Math.round(h[1] * p),
      b: Math.round(h[2] * p),
      mode: next.mode ?? (current.mode === 0 ? 1 : current.mode),
    });
  };

  const off = current.mode === 0;
  return (
    <Section title="Light" description="The ring around your Sensate's button.">
      <div className="space-y-6">
        <Segmented
          label="Light"
          value={String(current.mode)}
          options={[
            { value: "0", label: "Off" },
            { value: "1", label: "Steady" },
            { value: "2", label: "Blinking" },
          ]}
          onChange={(v) =>
            apply({ mode: Number(v) === 0 ? 0 : Number(v) === 1 ? 1 : 2 })
          }
        />
        <div
          className={cx("space-y-6", off && "pointer-events-none opacity-45")}
        >
          <div
            role="radiogroup"
            aria-label="Colour"
            className="flex flex-wrap items-center gap-3"
          >
            {SWATCHES.map((s) => {
              const checked = sameHue(s.hue, hue);
              return (
                <button
                  key={s.name}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-label={s.name}
                  title={s.name}
                  disabled={off}
                  onClick={() => apply({ hue: s.hue })}
                  className={cx(
                    "size-8 cursor-pointer rounded-full transition-shadow",
                    checked
                      ? "shadow-[0_0_0_2px_var(--raised),0_0_0_4px_var(--ink)]"
                      : "shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)]",
                  )}
                  style={{ backgroundColor: hueCss(s.hue) }}
                />
              );
            })}
            <label
              title="Other colour"
              className="relative grid size-8 cursor-pointer place-items-center rounded-full text-xs text-muted shadow-[inset_0_0_0_1px_var(--line-strong)] hover:text-ink"
            >
              <span aria-hidden>+</span>
              <span className="sr-only">Other colour</span>
              <input
                type="color"
                disabled={off}
                value={hueHex(hue)}
                onChange={(e) => {
                  const hex = e.target.value;
                  const rgb = [1, 3, 5].map((i) =>
                    Number.parseInt(hex.slice(i, i + 2), 16),
                  );
                  const max = Math.max(...rgb, 1);
                  apply({
                    hue: [
                      (rgb[0] ?? 0) / max,
                      (rgb[1] ?? 0) / max,
                      (rgb[2] ?? 0) / max,
                    ],
                  });
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>
          <div className="grid max-w-md grid-cols-[minmax(0,1fr)_3rem] items-center gap-x-5 gap-y-1">
            <span className="col-span-2 text-sm text-muted">Brightness</span>
            <Slider
              label="Brightness"
              valueText={`${brightness}%`}
              min={1}
              max={100}
              value={brightness}
              disabled={off}
              onValueChange={(v) => apply({ brightness: v })}
            />
            <span className="text-right text-sm tabular">{brightness}%</span>
          </div>
        </div>
        <Button
          size="sm"
          variant="quiet"
          className="-ml-3"
          onClick={() => setLed(DEFAULT_LED)}
        >
          Reset to Sensate's default
        </Button>
      </div>
    </Section>
  );
}

/* Firmware */

function FirmwareSection() {
  const { device, status } = useSensate();
  const [target, setTarget] = useState<FirmwareRelease | null | undefined>(
    undefined,
  );
  const releases = CATALOG.firmware;
  const latest = releases.find((r) => r.isCurrent) ?? releases[0] ?? null;
  const installed =
    status === "connected" ? (device?.firmwareVersion ?? null) : null;
  const [major, minor, patch] = (latest?.version ?? "0.0.0")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const upToDate =
    installed !== null &&
    latest !== null &&
    isFirmwareAtLeast(installed, major ?? 0, minor ?? 0, patch ?? 0);

  return (
    <Section title="Firmware">
      {installed && (
        <div className="mb-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <p className="flex-1">
            {upToDate || !latest
              ? `Your Sensate has the latest firmware, ${installed}.`
              : `Your Sensate has ${installed}. Version ${latest.version} is available.`}
          </p>
          {latest && !upToDate && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setTarget(latest)}
            >
              Update to {latest.version}
            </Button>
          )}
        </div>
      )}
      {releases.length === 0 ? (
        <p className="text-sm text-muted">
          This copy of Open Sensate doesn't include Sensate's firmware releases.
        </p>
      ) : (
        <ul className="border-t border-line">
          {releases.map((r) => (
            <li
              key={r.version}
              className="flex flex-wrap items-start gap-x-6 gap-y-2 border-b border-line py-4"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-display text-lg tabular">
                    {r.version}
                  </span>
                  <span className="text-sm text-muted">
                    {formatDate(r.updatedAt)}
                  </span>
                  {installed === r.version && (
                    <span className="text-sm text-accent-strong">
                      Installed
                    </span>
                  )}
                </p>
                {FIRMWARE_RELEASE_NOTES[r.version] && (
                  <p className="mt-1 max-w-[56ch] text-sm text-muted">
                    {FIRMWARE_RELEASE_NOTES[r.version]}
                  </p>
                )}
              </div>
              {r.downloadUrl && (
                <LinkButton
                  size="sm"
                  variant="quiet"
                  href={r.downloadUrl}
                  download
                >
                  <Download aria-hidden className="size-4" />
                  Download
                </LinkButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {status === "connected" && (
        <Button
          size="sm"
          variant="quiet"
          className="-ml-3 mt-4"
          onClick={() => setTarget(null)}
        >
          Install a firmware file…
        </Button>
      )}
      <FirmwareDialog
        open={target !== undefined}
        target={target ?? null}
        onOpenChange={(open) => {
          if (!open) setTarget(undefined);
        }}
      />
    </Section>
  );
}

/* Details */

function DetailsSection() {
  const { device, battery } = useSensate();
  const [copied, setCopied] = useState(false);
  if (!device) return null;
  const rows: [string, ReactNode][] = [
    ["Bluetooth name", device.name],
    ["Hardware", device.hardwareVersion],
    ["Firmware", device.firmwareVersion],
  ];
  if (battery) {
    rows.push([
      "Battery",
      `${battery.percent}%, ${(battery.millivolts / 1000).toFixed(2)} V`,
    ]);
  }
  return (
    <Section title="About this Sensate">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="tabular">{v}</dd>
          </div>
        ))}
        <dt className="text-muted">Serial number</dt>
        <dd className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-sm" title={device.serialId}>
            {device.serialId}
          </span>
          <button
            type="button"
            aria-label="Copy serial number"
            title="Copy"
            onClick={() => {
              void navigator.clipboard.writeText(device.serialId).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="shrink-0 cursor-pointer rounded p-1 text-muted hover:bg-sunken hover:text-ink"
          >
            {copied ? (
              <Check className="size-4" />
            ) : (
              <Copy className="size-4" />
            )}
          </button>
        </dd>
      </dl>
    </Section>
  );
}

/* Log */

function LogSection() {
  const log = useWireLog();
  return (
    <Section
      title="Bluetooth log"
      description="Every message between this page and your Sensate, for troubleshooting."
    >
      <details className="group">
        <summary className="cursor-pointer text-sm text-muted select-none hover:text-ink">
          <span className="group-open:hidden">Show {log.length} messages</span>
          <span className="hidden group-open:inline">Hide messages</span>
        </summary>
        <div className="mt-4">
          <div className="max-h-96 overflow-auto rounded-lg bg-sunken p-3 font-mono text-xs leading-relaxed">
            {log.length === 0 ? (
              <p className="text-muted">Nothing yet.</p>
            ) : (
              log.map((e) => (
                <div key={e.id} className="flex gap-3 whitespace-nowrap">
                  <span className="text-faint">
                    {new Date(e.timestamp).toLocaleTimeString(undefined, {
                      hour12: false,
                    })}
                  </span>
                  <span
                    className={cx(
                      e.direction === "tx"
                        ? "text-accent-strong"
                        : "text-muted",
                    )}
                  >
                    {e.direction === "tx"
                      ? "→"
                      : e.direction === "rx"
                        ? "←"
                        : "·"}
                  </span>
                  <span className="text-muted">{e.char}</span>
                  <span>{e.hex || e.note}</span>
                  {e.hex && e.note && (
                    <span className="text-faint">{e.note}</span>
                  )}
                </div>
              ))
            )}
          </div>
          <Button
            size="sm"
            variant="quiet"
            className="-ml-3 mt-2"
            onClick={clearWireLog}
          >
            Clear
          </Button>
        </div>
      </details>
    </Section>
  );
}
