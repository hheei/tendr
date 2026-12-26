# Tendr

A single custom Mod (`mod/`) and static personal layout (`tendr.json`) for [Herdr App](https://github.com/herdrdev/herdr-app). Community project; not an official Herdr release.

## Architecture

- **Single Mod, separated features**: `mod/main.js` statically routes by `props.view` (`tabs`, `pane`, `launcher-menu`, `sftp`, `sftp-host-menu`) to independent feature modules under `mod/features/`. No dynamic loading, no `layout.json` declarations, and no layout patching.
- **Native mods stay native**: `workspace-status`, `files`, `changes`, `spaces`, `agents`, and `workspace-chrome` remain Herdr's shipped mods in `tendr.json`.

### Features

- **Pane Header** (`features/pane.js` + `features/launcher.js`): Herdr's `pane` header cloned with a hover project launcher icon to the left of the pane controls (left click opens that pane's `cwd` in VS Code, Zed, or Finder / File Manager; right click changes the default).
- **Tab Bar** (`features/tabs.js`) places **Sftp** and the optional **Skills** button beside Files and Changes.
- **SFTP Panel** (`features/sftp.js` + `features/sftp-ops.js`): Dual-host SFTP/SCP browser (Host B collapsed by default so Host A doubles as a Files browser; expandable for Host A ↔ Host B drag-and-drop via `scp -3`, OS drag-in upload, clickable path input, and `~/.ssh/config` host switcher).

## Quick install

Install [Herdr App](https://github.com/herdrdev/herdr-app#install) first. Run **on the computer hosting the Herdr App GUI**. **No clone or Python required.**

~~~sh
curl -fsSL https://raw.githubusercontent.com/hheei/tendr/main/scripts/install.sh | sh -s -- --yes
~~~

From a local checkout:

~~~sh
sh scripts/install.sh
~~~

Add `--no-layout` to install `mod/` without touching `tendr.json`. Existing `tendr` files are replaced in place without creating backups.

Switch Herdr App to the `tendr` layout:

~~~sh
herdr-app do layout.switch '{"name":"tendr"}'
~~~

### Skillshare

Skillshare UI is bundled directly inside Tendr (`mod/features/skillshare/`) and opens as a floating window (`860 × 580`, styled to match SFTP) from the top-right **Skills** button. Each machine you manage only needs the `skillshare` CLI.

**Skills** follows the active space and machine, supports both native `.skillshare/config.yaml` projects and global `projects:` targets (with a dedicated **Projects** tab, `All / Project / Global` scope switcher, and read-only T3 Code project auto-detection with one-click local registration), and hides hosts without `skillshare` installed in **Machines**.

## Repository layout

~~~text
mod/                  single Mod (main.js, mod.json, features/, icons/)
tendr.json            static personal layout
scripts/              sh installer (local or piped) and type sync helpers
tests/                developer checks
docs/                 UI anatomy & Herdr source index references
.github/workflows/    CI
~~~

## Development checks

~~~sh
sh tests/syntax-check.sh
node tests/tendr.test.cjs
sh tests/install-smoke.sh
tsc -p jsconfig.json
~~~

If Herdr App is installed, also validate with:

~~~sh
herdr-app check "$HOME/.config/herdr-app/mods/tendr"
~~~

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE) · [Attribution](NOTICE)
