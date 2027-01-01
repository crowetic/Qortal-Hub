#!/bin/bash
set -euo pipefail
set +x

keychain="${RUNNER_TEMP:?}/qortal-release.keychain-db"
search_list="$RUNNER_TEMP/qortal-keychain-search-list"
case "${1:-}" in
  create)
    : "${MACOS_CERTIFICATE_BASE64:?missing certificate secret}"
    : "${MACOS_CERTIFICATE_PASSWORD:?missing certificate password secret}"
    : "${MACOS_SIGNING_IDENTITY:?missing signing identity variable}"
    case "$MACOS_SIGNING_IDENTITY" in
      'Developer ID Application: '*) ;;
      *) echo 'Expected a Developer ID Application identity' >&2; exit 1 ;;
    esac
    certificate="$RUNNER_TEMP/qortal-signing.p12"
    trap 'rm -f "$certificate"' EXIT
    umask 077
    printf '%s' "$MACOS_CERTIFICATE_BASE64" | base64 -D > "$certificate"
    security list-keychains -d user > "$search_list.tmp"
    mv "$search_list.tmp" "$search_list"
    password=$(openssl rand -base64 32)
    security create-keychain -p "$password" "$keychain"
    security set-keychain-settings -lut 14400 "$keychain"
    security unlock-keychain -p "$password" "$keychain"
    security import "$certificate" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
    python3 - "$keychain" "$search_list" <<'PYTHON'
import shlex
import subprocess
import sys
from pathlib import Path

keychain, search_list = sys.argv[1:]
prior = shlex.split(Path(search_list).read_text())
subprocess.run(["security", "list-keychains", "-d", "user", "-s", keychain, *prior], check=True)
PYTHON
    security find-identity -v -p codesigning "$keychain" | grep -F -q -- "\"$MACOS_SIGNING_IDENTITY\""
    ;;
  delete)
    status=0
    if [ -f "$keychain" ]; then security delete-keychain "$keychain" || status=$?; fi
    if [ -f "$search_list" ]; then
        python3 - "$search_list" <<'PYTHON'
import shlex
import subprocess
import sys
from pathlib import Path

search_list = Path(sys.argv[1])
prior = shlex.split(search_list.read_text())
subprocess.run(["security", "list-keychains", "-d", "user", "-s", *prior], check=True)
search_list.unlink()
PYTHON
    fi
    exit "$status"
    ;;
  *) echo 'Usage: macos-ci-keychain.sh create|delete' >&2; exit 2 ;;
esac
