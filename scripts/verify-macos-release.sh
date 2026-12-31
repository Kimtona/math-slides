#!/usr/bin/env bash
# Verifies a MathSlides macOS release candidate (used by the release workflow and for local checks).
#
#   scripts/verify-macos-release.sh <MathSlides-X.Y.Z-arm64.dmg> <X.Y.Z> [SHA256SUMS]
#   APP_NAME="MathSlides Trial" APP_ID=com.mathslides.trial APP_EXT=mstrial … checks the build of scripts/trial-build.mjs
#
# Checks: checksum, DMG layout (Applications shortcut), bundle metadata, a VALID ad-hoc code signature
# (the app is deliberately not Developer-ID signed or notarized), the engine app inside with the command mslides, the Gatekeeper assessment of a quarantined copy,
# and that the app launches. It never removes quarantine from anything and never touches your real MathSlides data.
set -euo pipefail

DMG="${1:?usage: verify-macos-release.sh <dmg> <version> [SHA256SUMS]}"
VERSION="${2:?usage: verify-macos-release.sh <dmg> <version> [SHA256SUMS]}"
SUMS="${3:-}"
NAME="${APP_NAME:-MathSlides}"
ID="${APP_ID:-com.mathslides.app}"
EXT="${APP_EXT:-mslides}"
abspath() { echo "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; }
DMG="$(abspath "$DMG")"
[ -n "$SUMS" ] && SUMS="$(abspath "$SUMS")"

work="$(mktemp -d "${TMPDIR:-/tmp}/mathslides-verify.XXXXXX")"
mnt="$work/mnt"
mkdir -p "$mnt" "$work/app" "$work/quarantined"
pid=""
cleanup() {
  [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  hdiutil detach "$mnt" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

fail() { [ -n "${GITHUB_ACTIONS:-}" ] && echo "::error::$*"; echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }

# ---- checksum -------------------------------------------------------------------------------------------------
if [ -n "$SUMS" ]; then
  ( cd "$(dirname "$DMG")" && shasum -a 256 -c "$SUMS" ) >/dev/null 2>&1 || fail "SHA-256 of $(basename "$DMG") does not match $SUMS"
  grep -q "  $(basename "$DMG")\$" "$SUMS" || fail "$SUMS has no entry for $(basename "$DMG")"
  ok "checksum matches $(basename "$SUMS")"
fi

# ---- DMG layout -----------------------------------------------------------------------------------------------
hdiutil attach -readonly -nobrowse -noverify -noautoopen -mountpoint "$mnt" "$DMG" >/dev/null
[ -d "$mnt/$NAME.app" ] || fail "$NAME.app is missing from the DMG"
[ -L "$mnt/Applications" ] && [ "$(readlink "$mnt/Applications")" = "/Applications" ] || fail "DMG has no Applications shortcut"
visible="$(ls "$mnt" | sort | tr '\n' ' ')"
[ "$visible" = "Applications $NAME.app " ] || fail "Unexpected visible items in the DMG: $visible"
ok "DMG shows $NAME.app and an Applications shortcut"

ditto "$mnt/$NAME.app" "$work/app/$NAME.app"
app="$work/app/$NAME.app"
plist="$app/Contents/Info.plist"
pb() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist"; }

# ---- bundle metadata ------------------------------------------------------------------------------------------
[ "$(pb CFBundleShortVersionString)" = "$VERSION" ] || fail "Bundle version is $(pb CFBundleShortVersionString), expected $VERSION"
[ "$(pb CFBundleIdentifier)" = "$ID" ] || fail "Unexpected bundle identifier $(pb CFBundleIdentifier)"
[ "$(lipo -archs "$app/Contents/MacOS/$NAME")" = "arm64" ] || fail "Executable is not arm64-only"
[ "$(pb LSMinimumSystemVersion)" = "13.0" ] || fail "Minimum macOS is $(pb LSMinimumSystemVersion), expected 13.0"
[ -f "$app/Contents/Resources/$(pb CFBundleIconFile)" ] || fail "App icon missing"
[ -f "$app/Contents/Resources/mslides.icns" ] || fail "Document icon missing"
types="$(plutil -p "$plist")"
grep -q "\"$EXT\"" <<<"$types" || fail ".$EXT document type missing"
grep -q "${ID%.app}.presentation" <<<"$types" || fail "${ID%.app}.presentation UTI missing"
grep -q 'public.data' <<<"$types" || fail "UTI does not conform to public.data"
ok "bundle: version $VERSION, $ID, arm64, macOS 13+, icons, .$EXT association"

# ---- code signature: must be a VALID, sealed ad-hoc signature (and honestly nothing more) ------------------------
codesign --verify --deep --strict --verbose=2 "$app" >"$work/verify.log" 2>&1 || { cat "$work/verify.log" >&2; fail "codesign --verify --deep --strict failed: the app bundle signature is invalid"; }
info="$(codesign -dvv "$app" 2>&1)"
echo "$info" | grep -q "^Identifier=$ID\$" || fail "Signature identifier is not $ID (a stale Electron signature?)"
echo "$info" | grep -q '^Signature=adhoc$' || fail "Signature is not ad-hoc"
echo "$info" | grep -q '^TeamIdentifier=not set$' || fail "Unexpected Team Identifier (this build must not pretend to be Developer-ID signed)"
echo "$info" | grep -q '^Sealed Resources version=' || fail "Bundle resources are not sealed by the signature"
echo "$info" | grep -q '^Info.plist entries=' || fail "Info.plist is not bound by the signature"
echo "$info" | grep -q '^Authority=' && fail "Unexpected signing authority: this build must be ad-hoc only"
echo "$info" | grep -q 'flags=.*runtime' && fail "Hardened runtime is on; ad-hoc builds need it off (library validation rejects Electron's frameworks)"
engine="$app/Contents/Helpers/$NAME Engine.app"
[ -d "$engine" ] || fail "The engine app is missing: $engine"
bad=0
while IFS= read -r nested; do
  codesign --verify --strict "$nested" >/dev/null 2>&1 || { echo "invalid signature: $nested" >&2; bad=1; }
done < <(find "$app/Contents/Frameworks" "$engine" "$engine/Contents/Frameworks" -maxdepth 1 \( -name '*.app' -o -name '*.framework' \))
[ "$bad" = 0 ] || fail "A nested helper or framework has an invalid signature"
ok "code signature: valid ad-hoc, identifier $ID, resources sealed, nested helpers valid, no hardened runtime"

# ---- the engine app and the command mslides ------------------------------------------------------------------------
# It must never be taken for the editor: another identifier, no file types, not in the Dock.
eb() { /usr/libexec/PlistBuddy -c "Print :$1" "$engine/Contents/Info.plist" 2>/dev/null; }
[ "$(eb CFBundleIdentifier)" = "$ID.engine" ] || fail "Engine identifier is $(eb CFBundleIdentifier), expected $ID.engine"
[ "$(eb CFBundleShortVersionString)" = "$VERSION" ] || fail "Engine version is $(eb CFBundleShortVersionString)"
[ "$(eb LSUIElement)" = "true" ] || fail "The engine would show up in the Dock (LSUIElement)"
[ "$(eb LSMinimumSystemVersion)" = "13.0" ] || fail "Engine minimum macOS is $(eb LSMinimumSystemVersion)"
for key in CFBundleDocumentTypes UTExportedTypeDeclarations UTImportedTypeDeclarations CFBundleURLTypes; do
  eb "$key" >/dev/null && fail "The engine declares $key: macOS could open files with it instead of the editor"
done
[ "$(lipo -archs "$engine/Contents/MacOS/$NAME Engine")" = "arm64" ] || fail "Engine executable is not arm64-only"
einfo="$(codesign -dvv "$engine" 2>&1)" # not in a pipe with grep -q: that ends early, and with pipefail codesign then counts as failed
grep -q "^Identifier=$ID.engine\$" <<<"$einfo" || fail "The signature of the engine has another identifier"
# Electron is in the bundle once; every link stays inside the bundle.
root="$(cd "$app" && pwd -P)"
while IFS= read -r link; do
  target="$(/usr/bin/readlink -f "$link" || true)"
  case "$target" in "$root"/*) ;; *) fail "A link leads out of the bundle or nowhere: $link -> $(readlink "$link")" ;; esac
done < <(find "$app" -type l)
[ "$(find "$app" -type f -name 'Electron Framework' | wc -l | tr -d ' ')" = 1 ] || fail "Electron is not in the bundle exactly once"
cli="$app/Contents/Resources/bin/mslides"
[ -x "$cli" ] || fail "The command mslides is missing: $cli"
bare() { env -i HOME="$HOME" TMPDIR="$work" PATH=/usr/bin:/bin "$@"; }
printf '{"ops":[{"op":"addSlide","layout":"title","areas":{"title":"Check $x^2$"}}]}' >"$work/ops.json"
bare "$cli" new "$work/ops.json" --out "$work/check.mslides" --json >"$work/new.json" || { cat "$work/new.json" >&2; fail "mslides new does not work"; }
bare "$cli" render "$work/check.mslides" --out "$work/pictures" --json >"$work/render.json" || { cat "$work/render.json" >&2; fail "mslides render does not work"; }
[ -n "$(ls "$work/pictures")" ] || fail "mslides render made no picture"
codesign --verify --deep --strict "$app" || fail "The command has changed the bundle"
# The signature really protects the engine and the command: one changed byte is noticed.
for f in "Resources/bin/mslides" "Helpers/$NAME Engine.app/Contents/Resources/mslides/mslides.mjs" "Helpers/$NAME Engine.app/Contents/MacOS/$NAME Engine"; do
  cp -p "$app/Contents/$f" "$work/original"; printf x >>"$app/Contents/$f"
  codesign --verify --deep --strict "$app" 2>/dev/null && fail "A changed $f is not noticed by the signature"
  cp -p "$work/original" "$app/Contents/$f"
done
codesign --verify --deep --strict "$app" || fail "The bundle was not restored after the check"
ok "engine: $ID.engine, no file types, not in the Dock, sealed; mslides works without Node.js"

# ---- Gatekeeper assessment of a quarantined copy (what a browser download looks like) ------------------------------
# The copy is only used for this assessment; nothing here removes or bypasses quarantine.
if spctl --status 2>&1 | grep -q 'assessments disabled'; then
  echo "note: Gatekeeper assessments are disabled on this machine; skipping the quarantined-copy assessment"
else
  q="$work/quarantined/$NAME.app"
  ditto "$app" "$q"
  xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" "$q"
  out="$(spctl --assess --type execute --verbose=4 "$q" 2>&1 || true)"
  echo "$out" | grep -q 'rejected' || fail "Expected the normal 'rejected' (not notarized) assessment, got: $out"
  echo "$out" | grep -qiE 'no resources|invalid|sealed resource|damaged|not valid' && fail "Gatekeeper reports a broken signature: $out"
  ok "quarantined copy gets the ordinary not-notarized rejection (Open Anyway path), not a broken-signature error"
fi

# ---- launch smoke test: the app must stay alive with a throwaway profile ------------------------------------------
MATHSLIDES_TEST_HIDDEN=1 "$app/Contents/MacOS/$NAME" --user-data-dir="$work/profile" >"$work/launch.log" 2>&1 &
pid=$!
sleep 8
if ! kill -0 "$pid" 2>/dev/null; then
  cat "$work/launch.log" || true
  fail "MathSlides exited within 8 seconds of launch"
fi
ok "launch: still running after 8 seconds with a throwaway profile"

echo "$info" | grep -E '^(Identifier|Signature|TeamIdentifier|Sealed Resources|CodeDirectory)' | sed 's/^/  /'
echo "  sha256 $(shasum -a 256 "$DMG" | cut -d' ' -f1)"
echo "PASS: $(basename "$DMG") verified"
