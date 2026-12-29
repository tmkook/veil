#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
repo=${GRU_GITHUB_REPO:-${GITHUB_REPOSITORY:-tmkook/veil}}
[[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ && "$repo" != */. && "$repo" != */.. ]] || { echo 'Set GRU_GITHUB_REPO to owner/repository' >&2; exit 1; }
base="https://github.com/$repo/releases"
export GRU_UPDATE_FEED="https://raw.githubusercontent.com/$repo/gh-pages/appcast.xml"
version=$(bun -e 'console.log(require("./package.json").version)')
export GRU_BUILD_NUMBER=${GRU_BUILD_NUMBER:-$(date -u +%s)}
tag=${GRU_RELEASE_TAG:-v$version-$GRU_BUILD_NUMBER}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || { echo "Invalid release tag: $tag"; exit 1; }
out="dist/$tag"
[[ ! -e "$out" ]] || { echo "Release already exists: $out"; exit 1; }
mkdir -p dist
stage=$(mktemp -d "$PWD/dist/.release.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
source macos/sparkle.sh
tools="$stage/sparkle/bin"
if [[ -n "${GRU_SIGNING_KEY_FILE:-}" ]]; then
  : "${GRU_UPDATE_PUBLIC_KEY:?Set the matching Sparkle public key}"
  key=(--ed-key-file "$GRU_SIGNING_KEY_FILE")
else
  key=(--account local.veil.desktop)
  "$tools/generate_keys" "${key[@]}" >/dev/null
  GRU_UPDATE_PUBLIC_KEY=$("$tools/generate_keys" "${key[@]}" -p)
fi
export GRU_UPDATE_PUBLIC_KEY
bash macos/build.sh
dir="$stage/assets"
mkdir "$dir"
archive="Veil-$tag-arm64.zip"
cp dist/Veil-arm64.zip "$dir/$archive"
if [[ -n "${GRU_RELEASE_NOTES:-}" ]]; then cp "$GRU_RELEASE_NOTES" "$dir/${archive%.zip}.html"; fi
"$tools/generate_appcast" "${key[@]}" --maximum-deltas 0 --download-url-prefix "$base/download/$tag/" "$dir"
"$tools/sign_update" "${key[@]}" --verify "$dir/appcast.xml"
grep -Fq "$base/download/$tag/$archive" "$dir/appcast.xml"
signature=$(xmllint --xpath 'string(//enclosure/@*[local-name()="edSignature"])' "$dir/appcast.xml")
[[ -n "$signature" ]] || { echo "Missing archive signature"; exit 1; }
"$tools/sign_update" "${key[@]}" --verify "$dir/$archive" "$signature"
mv "$dir" "$out"
echo "Local macOS signing test in $out. Use the Release workflow for publication."
