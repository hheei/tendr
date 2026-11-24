# Shared shell UI and paths for the installer.
esc=$(printf '\033')
interactive=no
if [ -t 1 ] && (: </dev/tty) 2>/dev/null; then interactive=yes; fi
if [ -t 1 ]; then
  bold=$esc'[1m' dim=$esc'[2m' good=$esc'[32m' hot=$esc'[33m' bad=$esc'[31m' off=$esc'[0m'
else
  bold= dim= good= hot= bad= off=
fi
layout=tendr
app_home() { printf '%s\n' "${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"; }
step() { printf '  %s✓%s %s\n' "$good" "$off" "$*"; }
warn() { printf '  %s!%s %s\n' "$hot" "$off" "$*" >&2; }
# No terminal means nobody can answer: report instead of guessing yes, so a piped or
# CI run never writes anything the caller did not ask for with --yes.
confirm() {
  [ "${assume_yes:-no}" = yes ] && return 0
  [ "$interactive" = yes ] || return 1
  printf '  %s?%s %s [Y/n] ' "$hot" "$off" "$1"
  answer=''
  read -r answer </dev/tty || return 0
  case "$answer" in [Nn]*) return 1 ;; *) return 0 ;; esac
}
