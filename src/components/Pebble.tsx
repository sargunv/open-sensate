import { useId } from "react";

import type { RgbLedState } from "../lib/protocol";

/** The LED's hue at full brightness, or null when it is off. */
export function ledHue(led: RgbLedState | null): string | null {
  if (!led || led.mode === 0) return null;
  const peak = Math.max(led.r, led.g, led.b);
  if (peak === 0) return null;
  const scale = 255 / peak;
  const ch = (v: number) =>
    Math.round(v * scale)
      .toString(16)
      .padStart(2, "0");
  return `#${ch(led.r)}${ch(led.g)}${ch(led.b)}`;
}

// A graphite egg whose narrow end carries the ring-lit power button, tilted
// as the device usually rests on the chest.
const BODY =
  "M100 14C141 14 171 44 171 83C171 133 133 189 100 189C67 189 29 133 29 83C29 44 59 14 100 14Z";

interface PebbleProps {
  led: RgbLedState | null;
  className?: string;
}

export function Pebble({ led, className }: PebbleProps) {
  const id = useId();
  const hue = ledHue(led);
  const blinking = led?.mode === 2 && hue !== null;
  return (
    <svg
      viewBox="0 0 220 220"
      className={className}
      role="img"
      aria-label={
        hue ? "Sensate with its light on" : "Sensate with its light off"
      }
    >
      <defs>
        <radialGradient id={`${id}-body`} cx="0.36" cy="0.28" r="0.85">
          <stop offset="0" stopColor="var(--pebble-hi)" />
          <stop
            offset="0.55"
            stopColor="color-mix(in oklab, var(--pebble-hi), var(--pebble-lo) 60%)"
          />
          <stop offset="1" stopColor="var(--pebble-lo)" />
        </radialGradient>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <filter
          id={`${id}-shadow`}
          x="-30%"
          y="-30%"
          width="160%"
          height="160%"
        >
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <filter
          id={`${id}-glow`}
          x="-100%"
          y="-100%"
          width="300%"
          height="300%"
        >
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <g transform="translate(10 6) rotate(38 100 100)">
        <path
          d={BODY}
          transform="translate(6 9)"
          fill="#000"
          opacity="0.28"
          filter={`url(#${id}-shadow)`}
        />
        <path d={BODY} fill={`url(#${id}-body)`} />
        <path
          d={BODY}
          fill="none"
          stroke={`url(#${id}-rim)`}
          strokeWidth="1.5"
        />
        <g className={blinking ? "led-blink" : undefined}>
          {hue && (
            <circle
              cx="100"
              cy="160"
              r="9"
              fill="none"
              stroke={hue}
              strokeWidth="4"
              opacity="0.55"
              filter={`url(#${id}-glow)`}
            />
          )}
          <circle
            cx="100"
            cy="160"
            r="9"
            fill="none"
            stroke={hue ?? "#ffffff"}
            strokeOpacity={hue ? 1 : 0.12}
            strokeWidth="2"
          />
        </g>
      </g>
    </svg>
  );
}
