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
    umask 077
    certificates_dir=$(mktemp -d "$RUNNER_TEMP/developer-id-ca.XXXXXXXX")
    trap 'rm -f "$certificate" "$certificates_dir"/DeveloperIDCA.cer "$certificates_dir"/DeveloperIDG2CA.cer; rmdir "$certificates_dir"' EXIT
    printf '%s' "$MACOS_CERTIFICATE_BASE64" | base64 -D > "$certificate"
    security list-keychains -d user > "$search_list.tmp"
    mv "$search_list.tmp" "$search_list"
    password=$(openssl rand -base64 32)
    security create-keychain -p "$password" "$keychain"
    security set-keychain-settings -lut 14400 "$keychain"
    security unlock-keychain -p "$password" "$keychain"
    security import "$certificate" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
    # Fresh VMs may not have the issuing Developer ID CA cached.
    # Import only Apple's checked intermediates. System trust anchors stay unchanged.
    while read -r digest name; do
        if security find-certificate -a -Z "$keychain" | grep -i -F -- "$digest" >/dev/null; then
            continue
        fi
        curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
            --max-time 30 --retry 2 "https://www.apple.com/certificateauthority/$name" \
            -o "$certificates_dir/$name"
        printf '%s  %s\n' "$digest" "$certificates_dir/$name" | shasum -a 256 -c
        security add-certificates -k "$keychain" "$certificates_dir/$name"
    done <<'DIGESTS'
7afc9d01a62f03a2de9637936d4afe68090d2de18d03f29c88cfb0b1ba63587f DeveloperIDCA.cer
f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a DeveloperIDG2CA.cer
DIGESTS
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
    identities=$(security find-identity -v -p codesigning "$keychain")
    if ! printf '%s\n' "$identities" | grep -F -- "\"$MACOS_SIGNING_IDENTITY\"" >/dev/null; then
        printf '%s\n' "$identities" | sed -nE 's/^[[:space:]]*([0-9]+ valid identities found)$/\1/p' >&2
        echo 'The configured Developer ID identity is not valid in the temporary keychain.' >&2
        exit 1
    fi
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
