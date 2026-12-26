#!/bin/sh
# Install or update the tendr mod and its static personal layout (tendr.json).
# Checkout: sh scripts/install.sh [--no-layout] [--yes] [--previous]
# Piped:    curl -fsSL .../install.sh | sh -s -- --yes
# The new files are checked first and moved in whole. On any failure or interruption the old ones go
# back. The version that was replaced stays in backups/tendr; --previous installs that one again.
set -eu
no_layout=no
previous=no
assume_yes=no
for arg do
  case "$arg" in
    --no-layout) no_layout=yes ;;
    -y|--yes) assume_yes=yes ;;
    --previous) previous=yes ;;
    -h|--help) echo 'usage: install.sh [--no-layout] [--yes] [--previous]'; exit 0 ;;
    *) echo "install: unknown option: $arg" >&2; exit 2 ;;
  esac
done
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repo_dir=$(dirname "$script_dir")
# Piped one-liner: no checkout around us, so stage the source archive instead.
if [ ! -f "$repo_dir/mod/main.js" ]; then
  stage=$(mktemp -d)
  trap 'rm -rf "$stage"' EXIT HUP INT TERM
  printf '  fetching tendr\n'
  curl -fLsS "${TENDR_ARCHIVE_URL:-https://github.com/hheei/tendr/archive/refs/heads/main.tar.gz}" -o "$stage/src.tgz"
  tar -xzf "$stage/src.tgz" -C "$stage"
  sh "$stage/tendr-main/scripts/install.sh" "$@"
  exit 0
fi
. "$script_dir/tui.sh"
home_dir=$(app_home)
mod=tendr
backup="$home_dir/backups/$mod"
if [ "$previous" = yes ]; then
  repo_dir=$backup
  [ -f "$repo_dir/mod/main.js" ] || { echo "install: no previous version in $backup" >&2; exit 1; }
fi
mod_src="$repo_dir/mod"
mod_dst="$home_dir/mods/$mod"
layout_src="$repo_dir/tendr.json"
layout_dst="$home_dir/layouts/$layout.json"
themes_src="$repo_dir/themes"
themes_dst="$home_dir/themes"

printf '\n  %stendr%s\n\n' "$bold" "$off"

mod_changed=no
if [ -e "$mod_dst" ] && diff -r -q "$mod_src" "$mod_dst" >/dev/null 2>&1; then
  step "mod unchanged ${dim}→ $mod_dst${off}"
else
  mod_changed=yes
fi

layout_changed=no
if [ "$no_layout" = yes ]; then
  warn "layout untouched (--no-layout); wire $mod by hand"
elif [ ! -f "$layout_src" ]; then
  : # the previous version did not replace a layout
elif [ -f "$layout_dst" ] && cmp -s "$layout_src" "$layout_dst"; then
  step "layout unchanged ${dim}→ $layout_dst${off}"
else
  layout_changed=yes
fi

themes_changed=no
themes_count=0
if [ -d "$themes_src" ]; then
  for tf in "$themes_src"/*.json; do
    [ -f "$tf" ] || continue
    themes_count=$((themes_count + 1))
    tname=$(basename "$tf")
    if [ ! -f "$themes_dst/$tname" ] || ! cmp -s "$tf" "$themes_dst/$tname"; then
      themes_changed=yes
    fi
  done
  if [ "$themes_count" -gt 0 ] && [ "$themes_changed" = no ]; then
    step "themes unchanged ($themes_count) ${dim}→ $themes_dst${off}"
  fi
fi

changes=0
[ "$mod_changed" = yes ] && changes=$((changes + 1))
[ "$layout_changed" = yes ] && changes=$((changes + 1))
[ "$themes_changed" = yes ] && changes=$((changes + 1))
if [ "$changes" -eq 0 ]; then
  exit 0
fi

if ! confirm "apply $changes change(s)"; then
  if [ "$interactive" = yes ]; then
    warn "nothing changed; ${changes} pending"
  else
    warn "nothing changed: ${changes} pending and no terminal to ask, re-run with --yes"
  fi
  exit 1
fi

herdr=$(command -v herdr-app || echo "$HOME/.local/bin/herdr-app")
[ -x "$herdr" ] || herdr=
# What the open window complains about. Fails when there is no window.
app_errors() { [ -n "$herdr" ] && "$herdr" status 2>/dev/null | sed -n '/"errors"/,$p' | grep .; }
# The app reloads a mod when its files change, and keeps the old one running when the new one fails.
settle() {
  [ -n "$had_window" ] || return 0
  for _ in 1 2 3 4 5; do
    sleep "${TENDR_SETTLE:-1}"
    now=$(app_errors) || now=
    [ "$now" = "$errors" ] || case "$now" in *'"errors": []'*) ;; *) printf '%s\n' "$now" >&2; return 1 ;; esac
  done
}
sums() { (cd "$home_dir" && { find "mods/$mod" "layouts/$layout.json" "themes" -type f ! -name '*.d.ts' ! -name jsconfig.json -exec cksum {} + 2>/dev/null || :; } | sort); }

mkdir -p "$home_dir"
work="$home_dir/.tendr-install"
mkdir "$work" 2>/dev/null || { echo "install: $work is left from another run; look at it first" >&2; exit 1; }
had_window=yes; errors=$(app_errors) || had_window=
before=$(sums)
mkdir -p "$work/new/themes" "$work/old/themes"

# Puts back whatever has been moved so far: old files return, and what was not there goes away.
back() {
  trap - EXIT; trap '' INT TERM HUP
  set +e
  warn "failed; going back to the version before"
  if [ -e "$work/mod.moved" ]; then
    rm -rf "$mod_dst"
    [ ! -e "$work/old/mod" ] || mv "$work/old/mod" "$mod_dst"
    [ ! -e "$mod_dst/main.js" ] || touch "$mod_dst/main.js"
  fi
  if [ -e "$work/layout.moved" ]; then
    rm -f "$layout_dst"
    [ ! -e "$work/old/tendr.json" ] || mv "$work/old/tendr.json" "$layout_dst"
  fi
  for tf in "$work/new/themes"/*.moved; do
    [ -e "$tf" ] || continue
    tname=$(basename "$tf" .moved)
    rm -f "$themes_dst/$tname"
    [ ! -e "$work/old/themes/$tname" ] || mv "$work/old/themes/$tname" "$themes_dst/$tname"
  done
  if [ "$(sums)" = "$before" ] && settle; then
    rm -rf "$work"
    warn "restored and checked"
  else
    warn "NOT restored: the old files are in $work/old"
  fi
  exit 1
}
trap back EXIT; trap 'exit 1' INT TERM HUP

if [ "$mod_changed" = yes ]; then
  cp -R "$mod_src" "$work/new/mod"
  if [ -n "$herdr" ]; then
    "$herdr" check "$work/new/mod" >"$work/check" 2>&1 || { cat "$work/check" >&2; exit 1; }
  fi
  mkdir -p "$home_dir/mods"
  verb=installed
  : >"$work/mod.moved"
  if [ -e "$mod_dst" ]; then verb=updated; mv "$mod_dst" "$work/old/mod"; fi
  mv "$work/new/mod" "$mod_dst"
  touch "$mod_dst/main.js" # so that the app sees a saved file
fi

if [ "$layout_changed" = yes ]; then
  mkdir -p "$home_dir/layouts"
  layout_verb=installed
  : >"$work/layout.moved"
  if [ -f "$layout_dst" ]; then layout_verb=updated; cp -p "$layout_dst" "$work/old/tendr.json"; fi
  cp "$layout_src" "$work/new/tendr.json"
  mv "$work/new/tendr.json" "$layout_dst"
fi

if [ "$themes_changed" = yes ]; then
  mkdir -p "$themes_dst"
  updated_themes=0
  for tf in "$themes_src"/*.json; do
    [ -f "$tf" ] || continue
    tname=$(basename "$tf")
    if [ ! -f "$themes_dst/$tname" ] || ! cmp -s "$tf" "$themes_dst/$tname"; then
      [ ! -f "$themes_dst/$tname" ] || cp -p "$themes_dst/$tname" "$work/old/themes/$tname"
      cp "$tf" "$work/new/themes/$tname"
      : >"$work/new/themes/$tname.moved"
      mv "$work/new/themes/$tname" "$themes_dst/$tname"
      updated_themes=$((updated_themes + 1))
    fi
  done
fi

settle || exit 1
[ -z "${TENDR_FAIL:-}" ] || { echo "failing on purpose" >&2; exit 1; }

trap '' INT TERM HUP
trap - EXIT
# Only a replaced mod is a previous version worth keeping; a change of just a theme keeps the older one.
if [ -e "$work/old/mod" ]; then
  mkdir -p "$home_dir/backups"
  rm -rf "$backup"
  mv "$work/old" "$backup"
fi
rm -rf "$work"

[ "$mod_changed" = no ] || step "mod $verb ${dim}→ $mod_dst${off}"
if [ "$layout_changed" = yes ]; then
  step "layout $layout $layout_verb ${dim}→ $layout_dst${off}"
  printf '  %s→%s switch Herdr App to layout %s%s%s\n' "$dim" "$off" "$bold" "$layout" "$off"
fi
[ "$themes_changed" = no ] || step "themes synced ($updated_themes updated / $themes_count total) ${dim}→ $themes_dst${off}"
[ ! -e "$backup" ] || step "previous version ${dim}→ $backup (sh scripts/install.sh --previous)${off}"
