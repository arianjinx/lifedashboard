#!/usr/bin/env bash
# Builds the Mac app into target/mac.
#   scripts/mac.sh            bundle it, signed ad hoc with the hardened runtime, as the gate does
#   scripts/mac.sh install    sign it with a Developer ID, replace the copy in /Applications and open it
#   scripts/mac.sh rig        bundle the test build, which talks only to a server on this Mac
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH" MACOSX_DEPLOYMENT_TARGET=15.0

mode=${1:-build}
entry=ship name='Life Dashboard' id=com.example.lifedashboard identity=- runtime=(--options runtime)
case "$mode" in
  build) ;;
  install)
    identity=$(security find-identity -v -p codesigning | awk '/Developer ID Application:/ { print $2; exit }')
    [ -n "$identity" ] || { echo 'mac: no Developer ID Application identity in the keychain' >&2; exit 1; }
    ;;
  rig)
    entry=rig name='Life Dashboard Rig' id=com.example.lifedashboard.rig runtime=()
    # A Developer ID keeps the test sign-in readable across rebuilds; ad hoc, each build asks for the password.
    identity=$(security find-identity -v -p codesigning | awk '/Developer ID Application:/ { print $2; exit }')
    identity=${identity:--}
    ;;
  *) echo "mac: unknown mode $mode; use build, install or rig" >&2; exit 2 ;;
esac

out=target/mac
app="$out/$name.app"
rm -rf "$app" "$out/icon.iconset"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/fonts" "$out/icon.iconset"

blood pkg fetch >/dev/null
blood build "$entry.main" -o "$app/Contents/MacOS/lifedashboard"
cp packages/screen/fonts/{icons,title,text,strong,code}.ttf "$app/Contents/Resources/fonts/"

for size in 16 32 128 256 512; do
  sips -z "$size" "$size" apps/app/icon/mac-1024.png --out "$out/icon.iconset/icon_${size}x$size.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) apps/app/icon/mac-1024.png --out "$out/icon.iconset/icon_${size}x$size@2x.png" >/dev/null
done
iconutil -c icns "$out/icon.iconset" -o "$app/Contents/Resources/AppIcon.icns"

plist="$app/Contents/Info.plist"
plutil -create xml1 "$plist"
for pair in CFBundleExecutable=lifedashboard "CFBundleIdentifier=$id" "CFBundleName=$name" "CFBundleDisplayName=$name" \
  CFBundlePackageType=APPL CFBundleIconFile=AppIcon CFBundleShortVersionString=0.1.0 CFBundleVersion=1 \
  "LSMinimumSystemVersion=$MACOSX_DEPLOYMENT_TARGET" LSApplicationCategoryType=public.app-category.productivity; do
  plutil -insert "${pair%%=*}" -string "${pair#*=}" "$plist"
done
plutil -insert NSHighResolutionCapable -bool true "$plist"

codesign --force --sign "$identity" ${runtime[@]+"${runtime[@]}"} "$app"
codesign --verify --deep --strict "$app"
echo "mac: built $app"

[ "$mode" = install ] || exit 0
target="/Applications/$name.app"
pkill -f "^$target/Contents/MacOS/lifedashboard" || true
rm -rf "$target.new"
ditto "$app" "$target.new"
rm -rf "$target"
mv "$target.new" "$target"
open "$target"
echo "mac: installed and opened $target"
