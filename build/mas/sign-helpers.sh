#!/usr/bin/env bash
# Signs the Swift helpers before electron-builder packs them: codesign refuses
# to sign an app whose Contents/MacOS holds an unsigned program. They get the
# app's own sandbox (entitlements.inherit.plist) and nothing else.
#   build/mas/sign-helpers.sh <identity, or - for this Mac alone> [keychain]
set -euo pipefail
cd "$(dirname "$0")/../.."
identity="$1"
keychain=()
if [ -n "${2:-}" ]; then keychain=(--keychain "$2"); fi
for helper in native/device-ai/dist/device-ai native/device-calendars/dist/device-calendars "native/touch-id/dist/Flowplan Touch ID"; do
  codesign --sign "$identity" ${keychain[@]+"${keychain[@]}"} --force --identifier "app.flowplan.mobile.$(basename "$helper" | tr 'A-Z ' 'a-z-')" --entitlements build/mas/entitlements.inherit.plist "$helper"
  codesign --verify --strict --verbose=2 "$helper"
done
if [ "$identity" = "-" ]; then
  # The app group a real signature would bring (config.cjs, ADHOC_TEAM).
  adhoc=build/mas/entitlements.adhoc.plist
  cp build/mas/entitlements.plist "$adhoc"
  /usr/libexec/PlistBuddy -c "Add :com.apple.security.application-groups array" -c "Add :com.apple.security.application-groups:0 string FLOWPLANCI.app.flowplan.mobile" "$adhoc"
fi
