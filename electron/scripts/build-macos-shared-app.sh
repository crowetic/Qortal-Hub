#!/bin/bash
# Build the architecture-independent portion of the signed desktop release.
set -euo pipefail
umask 022
cd "$(dirname "$0")/../.."
test "$(uname -s)" = Linux
test "$(node -p 'process.versions.node.split(".")[0]')" = 22
for dir in electron/app electron/build; do
    test ! -e "$dir"
    test ! -L "$dir"
done

npm ci --no-audit --no-fund
# TypeScript uses Electron's dependency declarations. Native postinstalls
# belong to the macOS jobs that own the executable payloads.
npm --prefix electron ci --ignore-scripts --no-audit --no-fund
npm run build
npm exec --no -- cap sync @capacitor-community/electron
(
    cd electron
    npm exec --no -- tsc
    npm run build:qapp-preload
)
test -s electron/app/index.html
test ! -e electron/app/hub-config.json
test -s electron/build/src/index.js
test -s electron/build/foreign-wallet-engine.cjs
test -s electron/build/src/qapp-guest-preload.bundle.js
test -s electron/build/src/qapp-file-worker-preload.bundle.js
# Allow only regular files and directories. Native objects and dependencies
# are produced separately on the matching macOS architecture.
test -z "$(find electron/app electron/build ! -type f ! -type d -print -quit)"
test -z "$(find electron/app electron/build -type f \( -name '*.node' -o -name '*.dylib' \) -print -quit)"
