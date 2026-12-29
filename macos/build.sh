#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || { echo "Requires Apple Silicon"; exit 1; }
mkdir -p dist
stage=$(mktemp -d "$PWD/dist/.package.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
app="$stage/Veil.app"
contents="$app/Contents"
resources="$contents/Resources"
studio="$resources/studio"
mkdir -p "$contents/MacOS" "$contents/Helpers" "$studio/node_modules" "$stage/Studio.iconset"
source macos/sparkle.sh
frameworks="$contents/Frameworks"
mkdir -p "$frameworks"
ditto "$stage/sparkle/Sparkle.xcframework/macos-arm64_x86_64/Sparkle.framework" "$frameworks/Sparkle.framework"
build=${GRU_BUILD_NUMBER:-$(date -u +%s)}
[[ $build =~ ^[1-9][0-9]*$ ]] || { echo "Invalid GRU_BUILD_NUMBER"; exit 1; }
bun_path=$(bun -e 'console.log(process.execPath)')
version=$(bun -e 'console.log(require("./package.json").version)')
minos=$(vtool -show-build "$bun_path" | awk '/minos/{print $2;exit}')
: "${minos:?Unknown Bun deployment target}"
cp "$bun_path" "$contents/Helpers/bun"
bun tools/pack.ts "$studio" "$stage/sparkle/LICENSE" "$sparkleVersion"
cat >"$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Veil</string>
<key>CFBundleIdentifier</key><string>local.veil.desktop</string>
<key>CFBundleDisplayName</key><string>Veil</string>
<key>CFBundleName</key><string>Veil</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$build</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleIconFile</key><string>Studio.icns</string>
<key>LSMinimumSystemVersion</key><string>$minos</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
plist="$contents/Info.plist"
accelerators=$(bun -e 'import {downloadAccelerators} from "./src/shared/downloads"; console.log(JSON.stringify(downloadAccelerators))')
plutil -insert VeilDownloadAccelerators -json "$accelerators" "$plist"
if [[ -z "${GRU_UPDATE_FEED:-}${GRU_UPDATE_PUBLIC_KEY:-}" ]]; then
  export GRU_UPDATE_FEED="https://raw.githubusercontent.com/tmkook/veil/gh-pages/appcast.xml"
  export GRU_UPDATE_PUBLIC_KEY=$(cat tools/update.pub)
fi
if [[ -n "${GRU_UPDATE_FEED:-}${GRU_UPDATE_PUBLIC_KEY:-}" ]]; then
  bun -e 'const u=new URL(process.env.GRU_UPDATE_FEED), k=process.env.GRU_UPDATE_PUBLIC_KEY||""; if(u.protocol!=="https:"||u.username||u.password||u.hash||!k||Buffer.from(k,"base64").length!==32||Buffer.from(k,"base64").toString("base64")!==k)throw Error("Expected HTTPS feed and Sparkle public key")'
  plutil -insert SUFeedURL -string "$GRU_UPDATE_FEED" "$plist"
  plutil -insert SUPublicEDKey -string "$GRU_UPDATE_PUBLIC_KEY" "$plist"
  plutil -insert SURequireFeedBundleIdentifier -bool true "$plist"
  plutil -insert SURequireSignedFeed -bool true "$plist"
  plutil -insert SUVerifyUpdateBeforeExtraction -bool true "$plist"
  plutil -insert SUEnableAutomaticChecks -bool false "$plist"
  plutil -insert SUAllowsAutomaticUpdates -bool false "$plist"
  plutil -insert SUSendProfileInfo -bool false "$plist"
fi
plutil -lint "$plist"
export CLANG_MODULE_CACHE_PATH="${TMPDIR:-/tmp}/studio-swift-modules"
swift macos/icon.swift "$stage/Studio.iconset" macos/AppIcon.png
iconutil -c icns "$stage/Studio.iconset" -o "$resources/Studio.icns"
swiftc -O -swift-version 5 -target "arm64-apple-macosx$minos" -F "$frameworks" -framework Sparkle -Xlinker -rpath -Xlinker '@executable_path/../Frameworks' macos/main.swift macos/Updates.swift -o "$contents/MacOS/Veil"
if [[ -n "${GRU_CODESIGN_IDENTITY:-}" ]]; then
  sign=(codesign --force --timestamp --options runtime --sign "$GRU_CODESIGN_IDENTITY")
  "${sign[@]}" --entitlements macos/bun.entitlements "$contents/Helpers/bun"
  "${sign[@]}" "$app"
else
  codesign --force --sign - "$contents/Helpers/bun"
  codesign --force --sign - "$app"
fi
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$stage/Veil-arm64.zip"
if [[ -n "${GRU_NOTARY_PROFILE:-}" ]]; then
  xcrun notarytool submit "$stage/Veil-arm64.zip" --keychain-profile "$GRU_NOTARY_PROFILE" --wait
  xcrun stapler staple "$app"
  ditto -c -k --keepParent "$app" "$stage/stapled.zip"
  mv "$stage/stapled.zip" "$stage/Veil-arm64.zip"
fi
if [[ -e "dist/Veil.app" ]]; then mv "dist/Veil.app" "$stage/previous.app"; fi
mv "$app" dist/
mv "$stage/Veil-arm64.zip" dist/
echo "Built dist/Veil.app and dist/Veil-arm64.zip (macOS $minos+)"
