#!/usr/bin/env bash
# Installs the simulator build on an iPhone simulator, starts it, and fails when it is not running a little later.
set -euo pipefail
id=net.r4ckd.staff
phone=$(xcrun simctl list devices available -j | python3 -c "import json,sys; print([d['udid'] for v in json.load(sys.stdin)['devices'].values() for d in v if 'iPhone' in d['name']][-1])")
xcrun simctl boot "$phone" || true
xcrun simctl bootstatus "$phone"
xcrun simctl install "$phone" "$1"
xcrun simctl launch "$phone" "$id"
sleep 12
xcrun simctl io "$phone" screenshot smoke-ios.png
xcrun simctl spawn "$phone" launchctl list | grep -q "$id" || { echo 'The app stopped'; exit 1; }
