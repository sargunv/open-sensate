import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  AlertCircle,
  Battery,
  BatteryCharging,
  BatteryLow,
  BatteryMedium,
  Pause,
  Play,
  Square,
  X,
} from "lucide-react";

import { formatClock } from "../lib/format";
import { usePlaybackPosition, useSensate } from "../lib/sensate";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { ledHue } from "./Pebble";

const REPO_URL = "https://github.com/sargunv/open-sensate";

export function bluetoothHelp(): string {
  const ua = navigator.userAgent;
  if (
    /iPhone|iPad|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  ) {
    return "Safari on iPhone and iPad can't connect to Bluetooth devices. Open this page in the Bluefy browser instead.";
  }
  if (/Firefox\//.test(ua)) {
    return "Firefox can't connect to Bluetooth devices. Open this page in Chrome or Edge.";
  }
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) {
    return "Safari can't connect to Bluetooth devices. Open this page in Chrome or Edge.";
  }
  return "This browser can't connect to Bluetooth devices. Open this page in Chrome or Edge on a computer or Android phone.";
}

export function AppShell() {
  const { bluetoothAvailable } = useSensate();
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      {!bluetoothAvailable && (
        <div className="border-b border-line bg-sunken">
          <p className="mx-auto max-w-6xl px-4 py-3 text-sm text-muted sm:px-6 lg:px-8">
            {bluetoothHelp()} You can still browse sessions and create vibration
            tracks here.
          </p>
        </div>
      )}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-36 sm:px-6 lg:px-8">
        <Outlet />
      </main>
      <Footer />
      <NowPlayingBar />
      <Toasts />
    </div>
  );
}

const NAV = [
  { to: "/", label: "Listen" },
  { to: "/create", label: "Create" },
  { to: "/device", label: "Device" },
] as const;

function Header() {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-2 px-4 pt-4 sm:flex-nowrap sm:px-6 sm:pt-0 lg:px-8">
        <Link to="/" search={{}} className="font-display text-xl sm:py-4">
          Open Sensate
        </Link>
        <div className="ml-auto sm:order-last">
          <ConnectionControl />
        </div>
        <nav aria-label="Main" className="-mb-px flex w-full gap-6 sm:w-auto">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: true, includeSearch: false }}
              className="border-b-2 border-transparent py-3 text-muted transition-colors hover:text-ink sm:py-4"
              activeProps={{
                className: "border-accent! text-ink!",
                "aria-current": "page",
              }}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}

function BatteryIcon({ percent, usb }: { percent: number; usb: boolean }) {
  const Icon = usb
    ? BatteryCharging
    : percent < 20
      ? BatteryLow
      : percent < 70
        ? BatteryMedium
        : Battery;
  return <Icon aria-hidden className="size-4" />;
}

function ConnectionControl() {
  const { status, device, battery, led, connect, bluetoothAvailable, notify } =
    useSensate();
  if (status === "connected" && device) {
    const hue = ledHue(led);
    return (
      <Link
        to="/device"
        className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-sunken"
      >
        <span
          aria-hidden
          className="size-2.5 rounded-full border-2"
          style={{ borderColor: hue ?? "var(--faint)" }}
        />
        <span>{device.name}</span>
        {battery && (
          <span className="flex items-center gap-1 text-muted tabular">
            <BatteryIcon percent={battery.percent} usb={battery.usbConnected} />
            {battery.percent}%
          </span>
        )}
      </Link>
    );
  }
  return (
    <Button
      variant="primary"
      size="sm"
      disabled={status === "connecting"}
      onClick={() => {
        if (!bluetoothAvailable) notify(bluetoothHelp(), "error");
        else void connect();
      }}
    >
      {status === "connecting" ? "Connecting…" : "Connect"}
    </Button>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto max-w-6xl px-4 py-8 text-sm text-muted sm:px-6 lg:px-8">
        <p className="max-w-[65ch]">
          Open Sensate is an independent project and isn't made by Sensate.
          Sessions, vibration tracks and firmware download straight from
          Sensate's servers.{" "}
          <a
            href={REPO_URL}
            className="underline decoration-line-strong underline-offset-3 hover:text-ink"
          >
            Source and protocol notes
          </a>
        </p>
      </div>
    </footer>
  );
}

function NowPlayingBar() {
  const { nowPlaying, phase, pause, resume, stop } = useSensate();
  const location = useRouterState({ select: (s) => s.location });
  const position = usePlaybackPosition();
  if (!nowPlaying || phase === null) return null;
  const search: { item?: unknown } = location.search;
  if (location.pathname === "/" && search.item === nowPlaying.key) return null;

  const state =
    phase === "starting"
      ? "Starting…"
      : phase === "paused"
        ? `Paused at ${formatClock(position)}`
        : phase === "ended"
          ? "Finished"
          : formatClock(position) +
            (nowPlaying.durationMs
              ? ` of ${formatClock(nowPlaying.durationMs)}`
              : "");

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-3 sm:px-6 sm:pb-5">
      <div className="mx-auto flex max-w-xl items-center gap-3 rounded-xl bg-bar py-2 pr-2 pl-2 text-on-bar shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]">
        {phase === "playing" || phase === "starting" ? (
          <BarButton
            label="Pause"
            onClick={() => void pause()}
            disabled={phase === "starting"}
          >
            <Pause className="size-4" fill="currentColor" />
          </BarButton>
        ) : phase === "paused" ? (
          <BarButton label="Resume" onClick={() => void resume()}>
            <Play className="size-4" fill="currentColor" />
          </BarButton>
        ) : (
          <span className="size-10" />
        )}
        <Link
          to="/"
          search={{ item: nowPlaying.key }}
          className="min-w-0 flex-1 rounded-md px-1 py-0.5"
        >
          <span className="block truncate font-medium">{nowPlaying.title}</span>
          <span className="block text-sm text-on-bar-muted tabular">
            {state}
          </span>
        </Link>
        {phase !== "ended" && (
          <BarButton label="Stop" onClick={() => void stop()}>
            <Square className="size-3.5" fill="currentColor" />
          </BarButton>
        )}
      </div>
    </div>
  );
}

function BarButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-white/10 disabled:opacity-45"
    >
      {children}
    </button>
  );
}

function Toasts() {
  const { toasts, dismissToast, nowPlaying } = useSensate();
  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        "pointer-events-none fixed inset-x-0 z-40 flex flex-col items-center gap-2 px-3 sm:items-end sm:px-6",
        nowPlaying ? "bottom-24" : "bottom-5",
      )}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="toast-in pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg bg-raised p-3 pl-4 shadow-[0_0_0_1px_var(--line),0_12px_28px_-14px_rgb(0_0_0/0.35)]"
        >
          {toast.tone === "error" && (
            <AlertCircle
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-danger"
            />
          )}
          <p className="flex-1 text-sm">{toast.message}</p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismissToast(toast.id)}
            className="-m-1 cursor-pointer rounded p-1 text-muted hover:bg-sunken hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
