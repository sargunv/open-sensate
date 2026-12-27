# Mobile releases

Use a full checkout and run `mise install`. Both apps use the identifier
`dev.sargunv.sensate`. Only Android signing keys go to GitHub Actions. Apple
uploads run on a Mac.

## Android

### Signing and recovery

The APK and F-Droid index use separate keys. Their encrypted backups and the
Apple API credentials are in `fnox.toml`. Use the maintainer's age identity on a
trusted machine. Keep a secure backup of that identity.

| Signing certificate | SHA-256 fingerprint                                                |
| ------------------- | ------------------------------------------------------------------ |
| APK                 | `06E08CE51FD03C52DACCA5AAB3F092ADCA99EEF8C2D67A57FB04AED6C98CE95A` |
| F-Droid repository  | `E9FD1D18321D607B9EBE4F0D8E05057EAB272F2328B7F35CE29F6F7876AFC7CB` |

- Run `mise run build:android:release` to sign locally. The APK appears in
  `build/release/`. Run `mise run catalog` first to refresh the generated
  catalog.
- To restore GitHub Actions secrets, run `mise run secrets:push`. This copies
  the six Android and F-Droid values to `sargunv/open-sensate` and leaves
  `FIREBASE_API_KEY` and Apple credentials alone.
- `mise run secrets:init` is only for a new application with an empty
  configuration. Changing keys breaks updates for existing installations. Forks
  should replace the age recipient and repository target before setup.

### Publish

- Pushes to main replace the **nightly** prerelease. Run **Publish Android**
  manually on main to rebuild it. Obtainium reads the release title, which
  matches the APK version name, e.g. `nightly-1a2b3c4`.
- For a stable release, tag the desired main commit, e.g. `android-v0.1.0`, and
  push the tag. The workflow creates a GitHub Release with generated notes and a
  signed `Open-Sensate-0.1.0.apk`. Use a new commit for each stable version. The
  version code is twice the commit count, plus one for a stable release so it
  can upgrade the same commit's nightly.
- The release triggers **Deploy GitHub Pages** on main. Each deployment builds
  the web app and, once there is a stable release, signs a fresh F-Droid index
  for the latest three stable APKs under `/open-sensate/repo/`. Run that
  workflow on main to repair the index without republishing an APK. The
  repository is self-hosted and excludes nightlies.

## iOS and TestFlight

Before the first upload, create the app record in App Store Connect with the
registered bundle ID `dev.sargunv.sensate`. Signing and provisioning run on a
Mac with Xcode. To rotate the team API key, update these encrypted entries with
the new key's details and downloaded P8 file.

```sh
fnox set --provider age APPLE_TEAM_ID
fnox set --provider age ASC_API_KEY_ID
fnox set --provider age ASC_API_ISSUER_ID
fnox set --provider age ASC_API_KEY --from-file /path/to/AuthKey.p8
```

Generate the catalog with `mise run catalog` before archiving. Without
`FIREBASE_API_KEY`, this gives the app an empty catalog. A signed dry run
requires Apple access for provisioning and leaves the IPA under
`build/release/`.

```sh
mise run release:ios --dry-run
mise run release:ios --version 0.1.0
```

The second command uploads the archive to App Store Connect. After processing,
assign the build to a TestFlight group if automatic distribution is off. An
exact `ios-vX.Y.Z` tag sets the default version. Otherwise the script uses
`MARKETING_VERSION` in `iosApp/project.yml`. The build number defaults to the
Git commit count. Use `--build-number` for another upload of the same commit.
