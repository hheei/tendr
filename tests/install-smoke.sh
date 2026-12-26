#!/bin/sh
# Installer contract: never touch the developer's real App Home.
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
export HERDR_APP_HOME="$tmp/home" TENDR_SETTLE=0.05
# A stand-in for the app: "check" and "status" answer what the files say.
mkdir "$tmp/bin"
cat >"$tmp/bin/herdr-app" <<'APP'
#!/bin/sh
case $1 in
  check) ! grep -q BROKEN "$2/main.js" ;;
  status) [ -e "$HERDR_APP_HOME/window" ] || exit 1
    if grep -q FAILS_LIVE "$HERDR_APP_HOME/mods/tendr/main.js" 2>/dev/null; then e='["tendr: boom"]'; else e='[]'; fi
    printf '{\n  "errors": %s\n}\n' "$e" ;;
esac
APP
chmod +x "$tmp/bin/herdr-app"
PATH="$tmp/bin:$PATH"

mkdir -p "$tmp/repo/scripts"
cp "$repo/scripts/install.sh" "$tmp/repo/scripts/install.sh"
cp "$repo/scripts/tui.sh" "$tmp/repo/scripts/tui.sh"
cp "$repo/tendr.json" "$tmp/repo/tendr.json"
cp -R "$repo/mod" "$tmp/repo/mod"
cp -R "$repo/themes" "$tmp/repo/themes"

install() { sh "$tmp/repo/scripts/install.sh" --yes "$@" >/dev/null; }
layout="$HERDR_APP_HOME/layouts/tendr.json"
theme="$HERDR_APP_HOME/themes/tendr-abyss.json"

# Without a terminal and without --yes it reports and writes nothing.
out=$(sh "$tmp/repo/scripts/install.sh" 2>&1 || true)
case "$out" in *"re-run with --yes"*) ;; *) echo "FAIL: no-terminal run did not ask for --yes"; exit 1 ;; esac
[ ! -e "$HERDR_APP_HOME/mods/tendr" ]

# Fresh install copies mod and static layout.
install
[ -f "$HERDR_APP_HOME/mods/tendr/main.js" ]
[ -f "$HERDR_APP_HOME/mods/tendr/lib/launcher.js" ]
[ -f "$layout" ]
cmp -s "$tmp/repo/tendr.json" "$layout"
[ -f "$theme" ]
cmp -s "$tmp/repo/themes/tendr-abyss.json" "$theme"
[ -f "$HERDR_APP_HOME/themes/abyssal-trench.json" ]
cmp -s "$tmp/repo/themes/abyssal-trench.json" "$HERDR_APP_HOME/themes/abyssal-trench.json"

# Re-running is idempotent: reports unchanged, creates no backups.
out=$(sh "$tmp/repo/scripts/install.sh" 2>&1)
case "$out" in *"mod unchanged"*) ;; *) echo "FAIL: second run did not report mod unchanged"; exit 1 ;; esac
case "$out" in *"layout unchanged"*) ;; *) echo "FAIL: second run did not report layout unchanged"; exit 1 ;; esac
case "$out" in *"themes unchanged"*) ;; *) echo "FAIL: second run did not report themes unchanged"; exit 1 ;; esac
[ ! -e "$HERDR_APP_HOME/backups/tendr" ]
[ ! -e "$layout.bak" ]

# Every failure and interruption leaves exactly what was there, on a first install and on an update.
state() { (cd "$1" 2>/dev/null && find . -type f -exec cksum {} + | sort); }
fails() { # what, home, env...
  what=$1 home=$2; shift 2
  was=$(state "$home")
  if env HERDR_APP_HOME="$home" "$@" sh "$tmp/repo/scripts/install.sh" --yes >"$tmp/out" 2>&1; then echo "FAIL: $what did not fail"; exit 1; fi
  grep -q "restored and checked" "$tmp/out" || { echo "FAIL: $what did not restore"; cat "$tmp/out"; exit 1; }
  [ "$(state "$home")" = "$was" ] || { echo "FAIL: $what changed something"; exit 1; }
}
interrupted() { # home
  was=$(state "$1"); : >"$1/window"
  HERDR_APP_HOME="$1" TENDR_SETTLE=2 sh "$tmp/repo/scripts/install.sh" --yes >"$tmp/out" 2>&1 & pid=$!
  i=0; while [ ! -e "$1/.tendr-install/new/themes/abyssal-trench.json.moved" ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i + 1)); done
  kill -TERM $pid; wait $pid && { echo "FAIL: interrupted install reported success"; exit 1; }
  rm "$1/window"
  grep -q "restored and checked" "$tmp/out" || { echo "FAIL: interruption did not restore"; cat "$tmp/out"; exit 1; }
  [ "$(state "$1")" = "$was" ] || { echo "FAIL: interruption changed something"; exit 1; }
}
cp "$tmp/repo/mod/main.js" "$tmp/main.js"
mkdir "$tmp/empty"
printf '\n// refreshed\n' >> "$tmp/repo/mod/main.js"
printf '\n' >> "$tmp/repo/tendr.json"
printf '\n' >> "$tmp/repo/themes/abyssal-trench.json"
for home in "$tmp/empty" "$HERDR_APP_HOME"; do
  fails "late failure" "$home" TENDR_FAIL=1
  interrupted "$home"
  cp "$tmp/repo/mod/main.js" "$tmp/good.js"
  echo '// BROKEN' >>"$tmp/repo/mod/main.js"
  fails "failed check" "$home" A=1
  cp "$tmp/good.js" "$tmp/repo/mod/main.js"; echo '// FAILS_LIVE' >>"$tmp/repo/mod/main.js"
  : >"$home/window"; fails "error in the window" "$home" A=1; rm "$home/window"
  cp "$tmp/good.js" "$tmp/repo/mod/main.js"
done

# Updating replaces mod and layout and keeps the previous version, which can be installed again.
: >"$HERDR_APP_HOME/window"
install
grep -q refreshed "$HERDR_APP_HOME/mods/tendr/main.js"
cmp -s "$tmp/repo/tendr.json" "$layout"
cmp -s "$tmp/main.js" "$HERDR_APP_HOME/backups/tendr/mod/main.js"
[ ! -e "$HERDR_APP_HOME/.tendr-install" ]
install --previous
cmp -s "$tmp/main.js" "$HERDR_APP_HOME/mods/tendr/main.js"
cmp -s "$repo/tendr.json" "$layout"
grep -q refreshed "$HERDR_APP_HOME/backups/tendr/mod/main.js"
install --previous
grep -q refreshed "$HERDR_APP_HOME/mods/tendr/main.js"

# --no-layout writes mod files and leaves layouts alone.
HERDR_APP_HOME="$tmp/bare" sh "$tmp/repo/scripts/install.sh" --no-layout --yes >/dev/null
[ -f "$tmp/bare/mods/tendr/main.js" ]
[ ! -e "$tmp/bare/layouts" ]

# Help & unknown options.
sh "$tmp/repo/scripts/install.sh" --help >/dev/null
sh "$tmp/repo/scripts/install.sh" --nope 2>/dev/null && exit 1 || true

# HOME fallback finds ~/.config/herdr-app.
unset HERDR_APP_HOME XDG_CONFIG_HOME
mkdir -p "$tmp/newhome"
HOME="$tmp/newhome" sh "$tmp/repo/scripts/install.sh" --yes >/dev/null
[ -f "$tmp/newhome/.config/herdr-app/mods/tendr/main.js" ]
[ -f "$tmp/newhome/.config/herdr-app/layouts/tendr.json" ]

# Piped one-liner stages the archive it was given.
mkdir -p "$tmp/src/herdr-mods-main" "$tmp/pipehome"
cp -R "$tmp/repo/." "$tmp/src/herdr-mods-main/"
tar -czf "$tmp/src.tgz" -C "$tmp/src" herdr-mods-main
HERDR_APP_HOME="$tmp/pipehome" TENDR_ARCHIVE_URL="file://$tmp/src.tgz" \
  sh -s -- --yes < "$tmp/repo/scripts/install.sh" >/dev/null 2>&1
[ -f "$tmp/pipehome/mods/tendr/main.js" ]
[ -f "$tmp/pipehome/layouts/tendr.json" ]

echo "PASS: --yes guard, fresh install, idempotent unchanged, restore after failure or interruption, update and --previous, --no-layout, HOME fallback, piped one-liner."
