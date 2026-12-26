#!/usr/bin/env bash
# Installs the debug build on the running emulator, starts it, and fails when it crashed or is not on screen.
set -euo pipefail
id=net.r4ckd.staff
adb install -r staff/android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
adb shell am start -W -n "$id/.MainActivity" | tee /dev/stderr | grep -q 'Status: ok'
sleep 12
adb exec-out screencap -p > smoke-android.png
adb shell pidof "$id" > /dev/null || { echo 'The app stopped'; adb logcat -d -t 200; exit 1; }
if adb logcat -d | grep -E "FATAL EXCEPTION|Capacitor.*(Uncaught|Error)"; then exit 1; fi
adb shell uiautomator dump /sdcard/ui.xml > /dev/null && adb shell cat /sdcard/ui.xml | grep -q 'Sign in' || { echo 'The sign-in screen did not appear'; exit 1; }
