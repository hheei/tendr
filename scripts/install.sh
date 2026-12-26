#!/bin/sh
# Install or update the tendr mod and its static personal layout (tendr.json).
# Checkout: sh scripts/install.sh [--no-layout] [--yes]
# Piped:    curl -fsSL .../install.sh | sh -s -- --yes
set -eu
no_layout=no
assume_yes=no
for arg do
  case "$arg" in
    --no-layout) no_layout=yes ;;
    -y|--yes) assume_yes=yes ;;
    -h|--help) echo 'usage: install.sh [--no-layout] [--yes]'; exit 0 ;;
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

if [ "$mod_changed" = yes ]; then
  mkdir -p "$home_dir/mods"
  if [ -e "$mod_dst" ]; then
    verb=updated
    rm -rf "$mod_dst"
  else
    verb=installed
  fi
  cp -R "$mod_src" "$mod_dst"
  step "mod $verb ${dim}→ $mod_dst${off}"
fi

if [ "$layout_changed" = yes ]; then
  mkdir -p "$home_dir/layouts"
  if [ -f "$layout_dst" ]; then
    verb="updated ${dim}→ $layout_dst${off}"
  else
    verb="installed ${dim}→ $layout_dst${off}"
  fi
  cp "$layout_src" "$layout_dst"
  step "layout $layout $verb"
  printf '  %s→%s switch Herdr App to layout %s%s%s  %s·  herdr-app check "%s"\n\n' \
    "$dim" "$off" "$bold" "$layout" "$off" "$dim" "$mod_dst"
fi

if [ "$themes_changed" = yes ]; then
  mkdir -p "$themes_dst"
  updated_themes=0
  for tf in "$themes_src"/*.json; do
    [ -f "$tf" ] || continue
    tname=$(basename "$tf")
    if [ ! -f "$themes_dst/$tname" ] || ! cmp -s "$tf" "$themes_dst/$tname"; then
      cp "$tf" "$themes_dst/$tname"
      updated_themes=$((updated_themes + 1))
    fi
  done
  step "themes synced ($updated_themes updated / $themes_count total) ${dim}→ $themes_dst${off}"
fi
