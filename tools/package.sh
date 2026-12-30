#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
bundle=target/release/bundle
config=()
if [[ -n ${VEIL_TAURI_PUBLIC_KEY:-} ]]; then
  : "${TAURI_SIGNING_PRIVATE_KEY:?Missing signing key}"
  [[ $VEIL_TAURI_PUBLIC_KEY == "$(cat tools/updater.pub)" ]] || { echo "Incorrect Veil signing identity" >&2; exit 1; }
  [[ $VEIL_TAURI_PUBLIC_KEY =~ ^[a-zA-Z0-9+/=]+$ ]]
  config=(--config "{\"plugins\":{\"updater\":{\"pubkey\":\"$VEIL_TAURI_PUBLIC_KEY\"}},\"bundle\":{\"createUpdaterArtifacts\":true}}")
fi
copy_update() {
  if [[ -n ${VEIL_TAURI_PUBLIC_KEY:-} ]]; then
    cargo run --release --locked --example verify_update -- "$1"
    cp "$1.sig" "dist/$2.sig"
  fi
}
case "$(uname -s)" in
  Darwin)
    [[ $(uname -m) == arm64 ]]
    export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
    cargo tauri build --ci --bundles app "${config[@]}" -- --locked
    app=$bundle/macos/Veil.app
    codesign --verify --deep --strict "$app"
    test -s "$app/Contents/Resources/licenses/ThirdParty.txt"
    ditto -c -k --keepParent --norsrc --noextattr "$app" dist/Veil-macOS-arm64.zip
    unzip -tq dist/Veil-macOS-arm64.zip
    if [[ -n ${VEIL_TAURI_PUBLIC_KEY:-} ]]; then
      copy_update "$app.tar.gz" Veil.app.tar.gz
      cp "$app.tar.gz" dist/
    fi
    ;;
  MINGW*|MSYS*)
    cargo tauri build --ci --bundles nsis "${config[@]}" -- --locked
    exe=("$bundle"/nsis/*-setup.exe)
    [[ ${#exe[@]} == 1 ]]
    cp "${exe[0]}" dist/Veil-Windows-x64.exe
    copy_update "${exe[0]}" Veil-Windows-x64.exe
    ;;
  *) echo "Requires Apple Silicon macOS or Windows x64 Git Bash" >&2; exit 1 ;;
esac
