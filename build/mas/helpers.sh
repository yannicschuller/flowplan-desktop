#!/usr/bin/env bash
# Builds the Swift helpers (native/) universal into their dist folders, where
# electron-builder takes them from, with the macOS 26 SDK if there is one
# (FoundationModels; without it device-ai reports the model as unavailable).
set -euo pipefail
cd "$(dirname "$0")/../.."
if ! xcrun --sdk macosx --show-sdk-version | grep -Eq '^(2[6-9]|[3-9][0-9])'; then
  xcode="$(ls -d /Applications/Xcode_26*.app 2> /dev/null | sort -V | tail -n 1 || true)"
  if [ -n "$xcode" ]; then sudo xcode-select -s "$xcode/Contents/Developer"; fi
fi
echo "macOS SDK $(xcrun --sdk macosx --show-sdk-version)"
build() { # folder, product, name in the app
  (
    cd "native/$1"
    swift build -c release --arch arm64 --arch x86_64
    mkdir -p dist
    cp "$(swift build -c release --arch arm64 --arch x86_64 --show-bin-path)/$2" "dist/$3"
    chmod 755 "dist/$3"
    lipo -info "dist/$3"
  )
}
build device-ai device-ai device-ai
build device-calendars device-calendars device-calendars
build touch-id touch-id "Flowplan Touch ID"
