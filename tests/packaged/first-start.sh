#!/usr/bin/env bash
# What macOS does with a downloaded copy that nobody has approved yet, started as the app and as the command. It only looks: nothing here
# removes quarantine or changes a setting of Gatekeeper. The approval itself ("Open Anyway") needs a person.
#   tests/packaged/first-start.sh <dmg> "<name of the app>"        ONLY FOR CI: macOS shows its warnings on the screen.
set -uo pipefail
[ -n "${CI:-}" ] || { echo "This shows system warnings on the screen. It is for CI."; exit 1; }
dmg="$1"; name="$2"; work="$(mktemp -d)"; mkdir "$work/mnt"
sw_vers; spctl --status
cp "$dmg" "$work/download.dmg"
xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" "$work/download.dmg"
hdiutil attach -nobrowse -noautoopen -mountpoint "$work/mnt" "$work/download.dmg" >/dev/null || exit 1
cp -R "$work/mnt/$name.app" "$work/"
app="$work/$name.app"
for f in "$app" "$app/Contents/Helpers/$name Engine.app" "$app/Contents/Helpers/$name Engine.app/Contents/MacOS/$name Engine" "$app/Contents/Resources/bin/mslides"; do
  echo "quarantine of ${f#"$work"/}: $(xattr -p com.apple.quarantine "$f" 2>&1)"
done
since="$(date '+%Y-%m-%d %H:%M:%S')"
try() { # <title> <program …>: how it ends, at most 40 s
  local title="$1" t=$SECONDS; shift
  "$@" >"$work/out" 2>"$work/err" & local p=$!
  ( sleep 40; kill -9 $p 2>/dev/null ) & local guard=$!
  wait $p; local code=$?; kill $guard 2>/dev/null
  echo "$title: exit $code after $((SECONDS - t)) s; output: $(head -c 300 "$work/out"); errors: $(head -c 500 "$work/err")"
}
try "the command (documents only)" "$app/Contents/Resources/bin/mslides" docs guide
try "the command (with the engine)" "$app/Contents/Resources/bin/mslides" layouts --json
try "the app with open" open "$app"
try "the command inside the disk image" "$work/mnt/$name.app/Contents/Resources/bin/mslides" docs guide
screencapture -x "${SCREEN:-$work/screen.png}" 2>/dev/null || true
echo "--- syspolicyd"; log show --start "$since" --style compact --predicate 'process == "syspolicyd" AND (eventMessage CONTAINS[c] "mathslides" OR eventMessage CONTAINS[c] "prompt" OR eventMessage CONTAINS[c] "denied")' 2>/dev/null | cut -c1-260 | tail -40
hdiutil detach "$work/mnt" -force >/dev/null 2>&1
exit 0
