#!/usr/bin/env bash
set -euo pipefail

# Local builds follow an exact release tag. CI passes the triggering tag or "nightly".
ref=${1:-$(git describe --tags --exact-match --match 'android-v*' 2>/dev/null || echo nightly)}
if [[ $(git rev-parse --is-shallow-repository) != false ]]; then
  echo 'Release version codes require the full Git history.' >&2
  exit 1
fi
count=$(git rev-list --count HEAD)
if [[ $ref == nightly ]]; then
  version="nightly-$(git rev-parse --short HEAD)"
  code=$((count * 2))
  apk=Open-Sensate-nightly.apk
elif [[ $ref =~ ^android-v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  version=${ref#android-v}
  # A release must upgrade the nightly built from the same commit.
  code=$((count * 2 + 1))
  apk="Open-Sensate-$version.apk"
else
  echo 'Expected nightly or android-vMAJOR.MINOR.PATCH.' >&2
  exit 1
fi

: "${OPEN_SENSATE_KEYSTORE_PASSWORD:?}" "${OPEN_SENSATE_KEY_ALIAS:?}" "${OPEN_SENSATE_KEY_PASSWORD:?}"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export OPEN_SENSATE_KEYSTORE="$dir/release.keystore"
printf '%s' "${OPEN_SENSATE_KEYSTORE_BASE64:?}" | base64 -d > "$OPEN_SENSATE_KEYSTORE"
unset OPEN_SENSATE_KEYSTORE_BASE64
export OPEN_SENSATE_VERSION_CODE=$code OPEN_SENSATE_VERSION_NAME=$version
echo "Building $apk ($version, $code)"
./gradlew --no-configuration-cache :androidApp:assembleRelease
mkdir -p build/release
cp androidApp/build/outputs/apk/release/androidApp-release.apk "build/release/$apk"
if [[ -n ${GITHUB_OUTPUT:-} ]]; then
  printf 'version=%s\napk=%s\n' "$version" "$apk" >> "$GITHUB_OUTPUT"
fi
