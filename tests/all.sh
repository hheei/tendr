#!/bin/sh
# Every check, side by side, as CI runs them:  sh tests/all.sh [HOST]
# HOST is an SSH host for the real SFTP copies (see tests/sftp-transfer.test.mjs).
set -u
cd "$(dirname -- "$0")/.." || exit 1
host=${1-}
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
trap 'exit 1' HUP INT TERM

syntax() {
  sh tests/syntax-check.sh &&
    for f in tests/*.cjs; do node --check "$f" || return 1; done &&
    for f in scripts/*.sh tests/*.sh; do sh -n "$f" || return 1; done &&
    node -e 'for (const p of ["mod/mod.json", "tendr.json"]) JSON.parse(require("fs").readFileSync(p))'
}
# The version is pinned: others report different errors.
types() { npx -y -p typescript@5 tsc -p jsconfig.json; }
panel() { node tests/tendr.test.cjs; }
skillshare() { node --test tests/skillshare/*.test.mjs; }
transfer() { node tests/sftp-transfer.test.mjs ${host:+"$host"}; }
structure() { node tests/structure.test.mjs; }
media() { node tests/preview-media.test.mjs ${host:+"$host"}; }
install() { sh tests/install-smoke.sh; }

all="syntax types panel skillshare transfer structure media install"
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
