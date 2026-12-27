# Open Sensate

Unofficial technical documentation and local Kotlin Multiplatform controller for
the Sensate V2.9 tactile relaxation device.

## Project map

- `docs/` describes the V2.9 BLE protocol, MIDI format, firmware, earlier
  hardware and tactile generation.
- `core/` owns the Kable connection, V2.9 protocol and session state, catalog
  models, MIDI, analysis and generation. Tests use synthetic inputs.
- `presentation/` shares Compose runtime state and form behavior. Each host
  renders its own controls.
- `androidApp/` uses Material 3 Expressive and a bound playback service.
- `iosApp/` uses ComposeSwiftUI and a Swift host. Edit `project.yml` and
  regenerate the project with `mise run xcode`.
- `web/` uses Kilua and Kotlin/Wasm. `analysis/` runs the shared analyzer in a
  dedicated browser worker.
- `scripts/fetch-catalog.ts` extracts free catalog and firmware links at build
  time.

## Dev tool commands

- `mise run catalog` writes the ignored metadata file. Without
  `FIREBASE_API_KEY` it produces an empty catalog.
- `mise run dev` builds and serves the static site on localhost.
- `mise run build` assembles the Pages site into `dist/`.
- `mise run android` and `mise run ios` build the debug apps.
- `mise run test` runs common tests on the JVM.
- `mise run check` and `mise run fix` run hk, ktfmt, dprint and jactionlint.
- See `docs/releases.md` for local TestFlight upload, signed Android builds and
  the F-Droid index published alongside the web app.

## Project invariants

- Never redistribute proprietary Sensate firmware binaries (`.bin`), audio
  (`.mp3`), or MIDI (`.mid`) assets in this repository. Only link to official
  Firebase download URLs extracted at build time.
- Never fetch, list, or bypass paywall-gated (`access != "free"`) catalog items.
- Never commit raw Firebase API keys (`AIzaSy...`) or factory auth codes.
- Keep `src/generated/catalog.json` gitignored and generated at build time.
