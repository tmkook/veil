#!/usr/bin/env bash
set -euo pipefail
tag=$GITHUB_REF_NAME
[[ $tag =~ ^v[0-9]+\.[0-9]\.[0-9]$ && $GITHUB_REPOSITORY == tmkook/veil ]]
git config user.name github-actions
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
if git ls-remote --exit-code --heads origin gh-pages; then
  git fetch origin refs/heads/gh-pages
  git worktree add --detach feed FETCH_HEAD
else
  git worktree add --orphan -b gh-pages feed
fi
mkdir -p "feed/tauri/$tag"
if [[ -e feed/tauri/latest.json ]]; then
  previous=$(jq -er .version feed/tauri/latest.json)
  # An existing release can be migrated in place before this job runs.
  if [[ $previous == "${tag#v}" ]] && gh release view "$tag" --json assets --jq '[.assets[].name] | sort | join(" ")' | grep -Fxq "Veil-Windows-x64.exe Veil-macOS-arm64.zip"; then
    echo "$tag already published with both installers and its update feed"
    exit 0
  fi
  [[ $(printf '%s\n' "$previous" "${tag#v}" | sort -V | head -1) == "$previous" ]]
fi
cp dist/Veil.app.tar.gz "feed/tauri/$tag/"
jq -n --arg version "${tag#v}" --arg date "$(date -u +%FT%TZ)" \
  --arg mac "$(cat dist/Veil.app.tar.gz.sig)" --arg win "$(cat dist/Veil-Windows-x64.exe.sig)" \
  --arg macurl "https://raw.githubusercontent.com/$GITHUB_REPOSITORY/gh-pages/tauri/$tag/Veil.app.tar.gz" \
  --arg winurl "https://github.com/$GITHUB_REPOSITORY/releases/download/$tag/Veil-Windows-x64.exe" \
  '{version:$version,pub_date:$date,platforms:{"darwin-aarch64":{signature:$mac,url:$macurl},"windows-x86_64":{signature:$win,url:$winurl}}}' >feed/tauri/latest.json
git -C feed add tauri
git -C feed commit -m "Veil updater $tag"
gh release create "$tag" --verify-tag --generate-notes dist/Veil-macOS-arm64.zip dist/Veil-Windows-x64.exe
git -C feed push origin HEAD:refs/heads/gh-pages
