#!/usr/bin/env python3
"""Archive Open Sensate locally and export an IPA or upload to TestFlight."""

import argparse
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IOS = ROOT / "iosApp"


def capture(*command):
    return subprocess.check_output(command, text=True).strip()


def secret(name):
    value = capture("fnox", "get", name)
    if not value:
        raise SystemExit(f"Missing fnox secret {name}")
    return value


def default_version():
    tags = capture("git", "tag", "--points-at", "HEAD", "--list", "ios-v*")
    if tags:
        if len(tags.splitlines()) != 1:
            raise SystemExit("Multiple ios-v tags on HEAD. Specify --version.")
        return tags.removeprefix("ios-v")
    project = (IOS / "project.yml").read_text()
    return re.search(r'MARKETING_VERSION: "([^"]+)"', project).group(1)


def main():
    os.chdir(ROOT)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Export a signed IPA locally")
    parser.add_argument("--version", help="Marketing version, e.g. 0.1.0")
    parser.add_argument("--build-number", help="Defaults to the Git commit count")
    args = parser.parse_args()
    version = args.version or default_version()
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("Expected MAJOR.MINOR.PATCH")
    if not args.build_number and capture("git", "rev-parse", "--is-shallow-repository") == "true":
        parser.error("Provide --build-number in a shallow checkout")
    build = args.build_number or capture("git", "rev-list", "--count", "HEAD")
    if not re.fullmatch(r"[1-9][0-9]*", build):
        parser.error("Build number must be a positive integer")

    team = secret("APPLE_TEAM_ID")
    key_id = secret("ASC_API_KEY_ID")
    issuer = secret("ASC_API_ISSUER_ID")
    if not key_id.isalnum():
        raise SystemExit("Invalid App Store Connect key ID")
    subprocess.run(["mise", "run", "xcode"], check=True)
    output = ROOT / "build" / "release"
    output.mkdir(parents=True, exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix=f"OpenSensate-{version}-{build}-", dir=output))
    archive = out / "OpenSensate.xcarchive"
    print(f"Archiving Open Sensate {version} ({build}) in {out}", flush=True)
    with tempfile.TemporaryDirectory(prefix="open-sensate-signing-") as temp:
        key = Path(temp) / f"AuthKey_{key_id}.p8"
        key.write_text(secret("ASC_API_KEY") + "\n")
        key.chmod(0o600)
        auth = [
            "-allowProvisioningUpdates",
            "-authenticationKeyPath", str(key),
            "-authenticationKeyID", key_id,
            "-authenticationKeyIssuerID", issuer,
        ]

        def xcode(*args):
            # Xcode prints command-line flags and build settings, including the team ID.
            with subprocess.Popen(
                ["xcodebuild", *args, *auth], cwd=IOS,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
            ) as proc:
                for line in proc.stdout:
                    for value in (str(key), team, key_id, issuer):
                        line = line.replace(value, "<redacted>")
                    print(line, end="", flush=True)
            if proc.returncode:
                raise SystemExit(f"xcodebuild failed ({proc.returncode})")

        xcode(
            "archive", "-project", "OpenSensate.xcodeproj", "-scheme", "OpenSensate",
            "-configuration", "Release", "-destination", "generic/platform=iOS",
            "-archivePath", str(archive), f"DEVELOPMENT_TEAM={team}",
            f"MARKETING_VERSION={version}", f"CURRENT_PROJECT_VERSION={build}",
        )
        options = Path(temp) / "ExportOptions.plist"
        options.write_bytes(plistlib.dumps({
            "method": "app-store-connect",
            "destination": "export" if args.dry_run else "upload",
            "teamID": team,
            "signingStyle": "automatic",
            "manageAppVersionAndBuildNumber": False,
            "uploadSymbols": True,
        }))
        xcode(
            "-exportArchive", "-archivePath", str(archive),
            "-exportOptionsPlist", str(options), "-exportPath", str(out / "export"),
        )
    print(f"Exported to {out / 'export'}" if args.dry_run else "Uploaded to App Store Connect.")


if __name__ == "__main__":
    main()
