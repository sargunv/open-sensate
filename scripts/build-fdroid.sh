#!/usr/bin/env bash
# Sign the index in a private directory. Only the resulting public files go to Pages.
set -euo pipefail
: "${FDROID_KEYSTORE_PASSWORD:?}" "${1:?Provide at least one stable APK}"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir -p "$dir/repo" dist
cp -R fdroid/. "$dir/"
icon=iosApp/App/Assets.xcassets/AppIcon.appiconset/Pebble.png
cp "$icon" "$dir/icon.png"
mkdir -p "$dir/metadata/dev.sargunv.sensate/en-US"
cp "$icon" "$dir/metadata/dev.sargunv.sensate/en-US/icon.png"
cp "$@" "$dir/repo/"
printf '%s' "${FDROID_KEYSTORE_BASE64:?}" | base64 -d > "$dir/keystore.p12"
unset FDROID_KEYSTORE_BASE64
chmod 600 "$dir/keystore.p12" "$dir/config.yml"
(cd "$dir" && fdroid update --pretty)
test -s "$dir/repo/index-v2.json"
test -s "$dir/repo/entry.jar"
test -s "$dir/repo/index.png"
cp -R "$dir/repo" "$dir/archive" dist/
