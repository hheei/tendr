#!/bin/sh
# Installer contract: never touch the developer's real App Home.
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
export HERDR_APP_HOME="$tmp/home"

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
[ -f "$HERDR_APP_HOME/mods/tendr/features/launcher.js" ]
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

# Updating replaces mod and layout in place with no backups left behind.
printf '\n// refreshed\n' >> "$tmp/repo/mod/main.js"
printf '\n' >> "$tmp/repo/tendr.json"
install
grep -q refreshed "$HERDR_APP_HOME/mods/tendr/main.js"
[ ! -e "$HERDR_APP_HOME/backups" ]
[ ! -e "$layout.bak" ]
[ "$(find "$HERDR_APP_HOME/mods" -maxdepth 1 -name '*.bak*' | wc -l | tr -d ' ')" -eq 0 ]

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
mkdir -p "$tmp/src/tendr-main" "$tmp/pipehome"
cp -R "$tmp/repo/." "$tmp/src/tendr-main/"
tar -czf "$tmp/src.tgz" -C "$tmp/src" tendr-main
HERDR_APP_HOME="$tmp/pipehome" TENDR_ARCHIVE_URL="file://$tmp/src.tgz" \
  sh -s -- --yes < "$tmp/repo/scripts/install.sh" >/dev/null 2>&1
[ -f "$tmp/pipehome/mods/tendr/main.js" ]
[ -f "$tmp/pipehome/layouts/tendr.json" ]

echo "PASS: --yes guard, fresh install, idempotent unchanged, in-place update without backups, --no-layout, HOME fallback, piped one-liner."
