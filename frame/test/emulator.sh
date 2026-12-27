#!/usr/bin/env bash
# Runs the app on a pretend frame, against a real BooBooHome server on this machine. $1: "page" when the emulator's browser is new enough for our page.
set -euo pipefail
cd "$(dirname "$0")/../.."
apk=$(ls frame/out/BooBooHomeFrame-*.apk)
app=nz.booboohome.frame
export BOOBOOHOME_DATA=$RUNNER_TEMP/frame-data-$RANDOM TZ=Pacific/Auckland
ok() { echo "ok  $1"; }
no() { echo "FAILED: $1"; adb logcat -d | grep -iE "$app|chromium|AndroidRuntime" | tail -60; shot failed; exit 1; }
shot() { adb exec-out screencap -p > "$RUNNER_TEMP/$1.png" || true; echo "PICTURE $1.png"; base64 -w 8000 "$RUNNER_TEMP/$1.png" | sed 's/^/PIC:/'; }
front() { adb shell dumpsys window windows | grep -E 'mCurrentFocus|mFocusedApp' | tr -d '\r'; }
words() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true; adb shell cat /sdcard/ui.xml 2>/dev/null || true; }
wait_words() { for _ in $(seq 1 25); do words | grep -q "$1" && return 0; sleep 2; done; return 1; }
wait_front() { for _ in $(seq 1 40); do front | grep -q "$app" && return 0; sleep 3; done; return 1; }
start_server() { node --disable-warning=ExperimentalWarning server/src/main.js > "$RUNNER_TEMP/server.log" 2>&1 & server=$!; for _ in $(seq 1 20); do curl -fs http://127.0.0.1:8098/api/health >/dev/null && return 0; sleep 1; done; cat "$RUNNER_TEMP/server.log"; exit 1; }

adb shell wm density 213
adb install -r "$apk"
# As README.md says to on the real frame. Android 6 has it under pm, newer ones under cmd package.
home=$(adb shell "pm set-home-activity $app/$app.FrameActivity; cmd package set-home-activity $app/$app.FrameActivity" 2>&1 || true)
echo "$home" | head -5
case "$home" in *Success*) ok "it can be made the home app" ;; *) echo "Android 6 has no command for the home app: the app opens itself when the frame has started instead" ;; esac
adb shell am start -W -n $app/.FrameActivity >/dev/null
wait_words "Tap here to type" || no "it asks for the address when it has none"
ok "it asks for the address when it has none"
shot 1-no-address

adb shell am start -n $app/.FrameActivity --es address http://10.0.2.2:8098 >/dev/null
wait_words "reach BooBooHome" || no "it says so when the server is away"
ok "it says so when the server is away"
start_server
if [ "${1:-}" = page ]; then
  wait_words "Link this screen" || no "it finds the server by itself and shows the code"
  ok "it finds the server by itself and shows the code"
  shot 2-code
  code=$(words | grep -oE 'text="[A-Z2-9]{6}"' | head -1 | cut -d'"' -f2)
  node --disable-warning=ExperimentalWarning frame/test/link.js "$BOOBOOHOME_DATA" "$code"
  wait_words "Week" || wait_words "Open home" || no "it opens once it's linked"
  ok "it opens once it's linked"
  sleep 3; shot 3-photos
  adb shell input tap 400 300; sleep 4; shot 4-home
fi
for _ in $(seq 1 15); do words | grep -q "reach BooBooHome" || break; sleep 2; done
words | grep -q "reach BooBooHome" && no "the message goes once the server is back" || ok "the message goes once the server is back"

adb shell am start -n $app/.FrameActivity --es address http://192.0.2.1:8098 --ei turn 1 >/dev/null; sleep 5
adb shell dumpsys window displays | grep -oE 'cur=[0-9]+x[0-9]+' | head -1 | tee "$RUNNER_TEMP/size"
awk -F'[=x]' '{ exit !($2 < $3) }' "$RUNNER_TEMP/size" && ok "it turns to portrait" || no "it turns to portrait"
words | grep -q "reach BooBooHome" && no "another app can't point it somewhere else" || ok "another app can't point it somewhere else"
shot 5-portrait
adb shell input swipe 40 40 41 41 3600; sleep 2
wait_words "Turn the picture" && ok "holding the corner opens its settings" || no "holding the corner opens its settings"
shot 6-menu
adb shell input keyevent 4

adb reboot; adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 2; done
wait_front && ok "it opens by itself after a restart" || no "it opens by itself after a restart"
if [ "${1:-}" = page ]; then sleep 15; words | grep -q "Link this screen" && no "it's still linked after a restart" || ok "it's still linked after a restart"; shot 7-after-restart; fi
kill $server || true
echo "The frame app works on Android $(adb shell getprop ro.build.version.release)"
