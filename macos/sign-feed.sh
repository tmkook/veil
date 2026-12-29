#!/bin/bash
# Sign only the exact ZIP tested by the release job. Never place a private key in an artifact.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${VEIL_UPDATE_KEY:?Missing VEIL_UPDATE_KEY}" "${RELEASE_TAG:?Missing RELEASE_TAG}"
[[ "$RELEASE_TAG" == "v$(bun -p 'require("./package.json").version')" ]]
stage=$(mktemp -d "$PWD/dist/.feed.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
source macos/sparkle.sh
tools="$stage/sparkle/bin"
archive="Veil-$RELEASE_TAG-arm64.zip"
prefix="https://github.com/tmkook/veil/releases/download/$RELEASE_TAG/"
mkdir "$stage/feed"
cp "release-assets/$archive" "$stage/feed/"
sign() {
  local tool=$1
  shift
  printf '%s' "$VEIL_UPDATE_KEY" | "$tools/$tool" --ed-key-file - "$@"
}
sign generate_appcast --maximum-deltas 0 --download-url-prefix "$prefix" "$stage/feed"
xml="$stage/feed/appcast.xml"
sign sign_update --verify "$xml"
attr() { xmllint --xpath "string(//enclosure/@*[local-name()='$1'])" "$xml"; }
[[ "$(attr url)" == "$prefix$archive" ]]
[[ "$(xmllint --xpath 'string(//*[local-name()="bundleIdentifier"])' "$xml")" == local.veil.desktop ]]
[[ "$(xmllint --xpath 'string(//*[local-name()="shortVersionString"])' "$xml")" == "${RELEASE_TAG#v}" ]]
sign sign_update --verify "$stage/feed/$archive" "$(attr edSignature)"
cp "$xml" release-assets/appcast.xml
