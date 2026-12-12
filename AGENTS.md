# Open Sensate

Unofficial technical documentation and local Web Bluetooth controller for the
Sensate V2.9 tactile relaxation device.

## Project map

- `docs/`: V2.9 BLE protocol, MIDI format, hardware/firmware, legacy protocol,
  and tactile generation docs.
- `scripts/`: build-time catalog URL extractor (`fetch-catalog.ts`).
- `src/lib/`: BLE GATT client, app state and player (`sensate.tsx`), library
  grouping, Type-1 MIDI writer and validator, tactile generator and its analysis
  worker, firmware image inspection, and catalog loader.
- `src/ui/`: Radix UI and Tailwind primitives.
- `src/components/`: app shell, player transport, pebble drawing, and the track
  and firmware dialogs.
- `src/routes/`: TanStack Router pages: Listen, Create, and Device.

## Dev tool commands

- `mise run dev`: start the Vite dev server.
- `mise run catalog`: fetch official free track and firmware download links into
  `src/generated/catalog.json` (requires `FIREBASE_API_KEY`; writes an empty
  placeholder when unset).
- `mise run build`: build the static GitHub Pages SPA into `dist/`.
- `mise run test`: run unit tests via `vp test run`.
- `mise run check` / `mise run fix`: run `hk` checks and `dprint` + `vp check`.

## Project invariants

- Never redistribute proprietary Sensate firmware binaries (`.bin`), audio
  (`.mp3`), or MIDI (`.mid`) assets in this repository. Only link to official
  Firebase download URLs extracted at build time.
- Never fetch, list, or bypass paywall-gated (`access != "free"`) catalog items.
- Never commit raw Firebase API keys (`AIzaSy...`) or factory auth codes.
- Keep `src/generated/catalog.json` gitignored and generated at build time.
