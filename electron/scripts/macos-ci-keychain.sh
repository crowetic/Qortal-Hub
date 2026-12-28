#!/bin/bash
set -euo pipefail
set +x

keychain="${RUNNER_TEMP:?}/qortal-release.keychain-db"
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
    password=$(openssl rand -base64 32)
    security create-keychain -p "$password" "$keychain"
    security set-keychain-settings -lut 14400 "$keychain"
    security unlock-keychain -p "$password" "$keychain"
    security import "$certificate" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
    security list-keychains -d user -s "$keychain" "$HOME/Library/Keychains/login.keychain-db"
    security find-identity -v -p codesigning "$keychain" | grep -F -q -- "\"$MACOS_SIGNING_IDENTITY\""
    ;;
  delete)
    if [ -f "$keychain" ]; then security delete-keychain "$keychain"; fi
    ;;
  *) echo 'Usage: macos-ci-keychain.sh create|delete' >&2; exit 2 ;;
esac
