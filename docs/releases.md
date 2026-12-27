# Mobile releases

Use a full checkout and run `mise install`. Both apps use the identifier
`dev.sargunv.sensate`. Only Android signing keys go to GitHub Actions. Apple
uploads run on a Mac.

## Android

### First installation of the signing keys

The age recipient in `fnox.toml` is the maintainer's public key. For a fork,
replace it with your own before generating credentials. Keep a secure backup of
the corresponding private identity.

1. Run `mise run secrets:init` **once for a new app**. This generates separate
   keys for signing APKs and the F-Droid index and checks that both can be
   recovered. Keep the encrypted entries in `fnox.toml` under version control.
   Reuse those entries on other machines. Regenerating either key breaks trust
   for existing installations.
2. As a repository administrator, run `mise run secrets:push` to copy the six
   signing values to Actions. This task targets `sargunv/open-sensate`. It
   leaves the existing `FIREBASE_API_KEY` and Apple credentials alone.
3. Run `mise run build:android:release` to sign locally. The APK appears in
   `build/release/`. Local builds use the current generated catalog. Run
   `mise run catalog` first to refresh it.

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

On a Mac with Xcode, register the bundle ID and create the Open Sensate app
record in App Store Connect before the first upload. Use a team API key with
access to automatic signing and uploads. Store the following in fnox using the
age provider. The key is the contents of the downloaded P8 file.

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
