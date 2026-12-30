#!/bin/sh
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd -P)
if [ "$#" -eq 0 ]; then set -- $(cd "$repo" && find plugins -name '*.js' | sort); fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
for file in "$@"; do
  name=$(basename "$file")
  cp "$repo/$file" "$tmp/$name.mjs"
  node --check "$tmp/$name.mjs"
  printf '  ok %s\n' "$file"
done
