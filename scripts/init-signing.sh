#!/usr/bin/env bash
# One-time setup. The APK and the repository have independent, long-lived identities.
set -euo pipefail
umask 077
if grep -Eq '^(OPEN_SENSATE_|FDROID_)' fnox.toml; then
  echo 'Signing credentials already exist. Keep the original keys for updates.' >&2
  exit 1
fi
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp fnox.toml "$dir/"
(
  cd "$dir"
  for alias in open-sensate open-sensate-fdroid; do
    if [[ $alias == open-sensate ]]; then prefix=OPEN_SENSATE; else prefix=FDROID; fi
    password=$(openssl rand -hex 32)
    STOREPASS="$password" keytool -genkeypair -storetype PKCS12 -keystore "$alias.p12" \
      -alias "$alias" -storepass:env STOREPASS -keyalg RSA -keysize 4096 \
      -validity 10000 -dname "CN=$alias"
    base64 < "$alias.p12" | tr -d '\n' | fnox set --provider age "${prefix}_KEYSTORE_BASE64"
    printf '%s' "$password" | fnox set --provider age "${prefix}_KEYSTORE_PASSWORD"
    if [[ $prefix == OPEN_SENSATE ]]; then
      printf '%s' "$alias" | fnox set --provider age OPEN_SENSATE_KEY_ALIAS
      printf '%s' "$password" | fnox set --provider age OPEN_SENSATE_KEY_PASSWORD
    fi
    # Check the local age identity can recover the generated key before removing it.
    fnox get "${prefix}_KEYSTORE_BASE64" | base64 -d | cmp - "$alias.p12"
  done
)
cp "$dir/fnox.toml" fnox.toml
