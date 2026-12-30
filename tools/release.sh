#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' src-tauri/Cargo.toml)
[[ $version =~ ^([0-9]+)\.([0-9])\.([0-9])$ ]]
next=$((10#${BASH_REMATCH[1]}*100 + 10#${BASH_REMATCH[2]}*10 + 10#${BASH_REMATCH[3]} + 1))
tag="v$((next/100)).$((next/10%10)).$((next%10))"
echo "$version → $tag"
if [[ ${1:-} == --dry-run ]]; then exit 0; fi
[[ $# == 0 && $(git branch --show-current) == main && -z $(git status --porcelain) ]]
git fetch origin main --tags
git merge-base --is-ancestor origin/main HEAD
if git show-ref --quiet --verify "refs/tags/$tag"; then exit 1; fi
sed -i.bak "s/^version = \"$version\"/version = \"${tag#v}\"/" src-tauri/Cargo.toml
unlink src-tauri/Cargo.toml.bak
cargo build -p veil
cargo test --locked --workspace
git add src-tauri/Cargo.toml Cargo.lock
git commit -m "Release $tag"
git tag -a "$tag" -m "Veil $tag"
git push --atomic origin main "refs/tags/$tag"
