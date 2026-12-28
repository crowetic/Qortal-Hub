#!/bin/bash
set -euo pipefail
: "${MACOS_SIGNING_IDENTITY:?missing expected Developer ID identity}"
: "${APPLE_TEAM_ID:?missing expected Apple team ID}"
file="${1:?missing path to verify}"
codesign --verify --strict "$file"
metadata=$(codesign -dv --verbose=4 "$file" 2>&1)
printf '%s\n' "$metadata" | grep -Fqx "Authority=$MACOS_SIGNING_IDENTITY"
printf '%s\n' "$metadata" | grep -Fqx "TeamIdentifier=$APPLE_TEAM_ID"
