#!/bin/sh
# Every check, side by side, as CI runs them:  sh tests/plugins/all.sh [HOST]
# HOST is an SSH host for the real SFTP copies (see sftp-transfer.test.mjs).
set -u
cd "$(dirname -- "$0")/../.." || exit 1
host=${1-}
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
trap 'exit 1' HUP INT TERM

syntax() {
  sh tests/plugins/syntax-check.sh &&
    node -e 'for (const p of ["plugins/mod.json", "defaults/layouts/tendr.json"]) JSON.parse(require("fs").readFileSync(p))'
}
# Corners, text sizes and input boxes come from plugins/lib/ui.js. Settings is built from Herdr's own set.
look() {
  ! grep -rnE '\.rounded(_[tblr]+)?\([0-9]|text_size\([0-9]|[^a-zA-Z]Input\.new\(' plugins --include='*.js' |
    grep -vE '^plugins/(lib/ui\.js|settings/|vendor/)'
}
# The version is pinned: others report different errors.
types() { npx -y -p typescript@5 tsc -p jsconfig.json; }
panel() { node tests/plugins/tendr.test.cjs; }
skillshare() { node --test tests/plugins/skillshare/*.test.mjs; }
transfer() { node tests/plugins/sftp-transfer.test.mjs ${host:+"$host"}; }
structure() { node tests/plugins/structure.test.mjs; }
media() { node tests/plugins/preview-media.test.mjs ${host:+"$host"}; }

all="syntax look types panel skillshare transfer structure media"
for name in $all; do
  { "$name" >"$logs/$name" 2>&1; echo $? >"$logs/$name.code"; } &
done
wait
failed=0
for name in $all; do
  if [ "$(cat "$logs/$name.code" 2>/dev/null)" = 0 ]; then
    echo "ok   $name"
  else
    failed=1
    echo "FAIL $name"
    sed 's/^/     /' "$logs/$name"
  fi
done
exit "$failed"
