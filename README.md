# Tendr

A single custom Mod (`mod/`) and static personal layout (`tendr.json`) for [Herdr App](https://github.com/herdrdev/herdr-app). Community project; not an official Herdr release.

## Features

- **Sidebar**: machines and spaces you can reorder by dragging, and the agents below them.
- **Tab bar** with buttons for **Files**, **Changes**, **SFTP** and, where the `skillshare` CLI is installed, **Skills**.
- **Pane header**: Herdr's own, with a button that opens the pane's folder in your editor.
- **Previews** in Files and SFTP: text and code, pictures (GIFs move; large ones on another computer are made smaller there first, if it has `ffmpeg`), and the first frame of videos (needs `ffmpeg` on the computer that has the video). On macOS also HEIC, AVIF, PSD and the first page of PDFs.
- **Atomic structures** in Files and SFTP: XYZ, POSCAR/CONTCAR, CIF, PDB, cube and more, to turn (drag), move (Shift or right drag) and zoom (wheel or pinch), up to 5000 atoms. They open as text; click **Text** above the preview to switch to **3D**, or have them open in 3D in Tendr Settings. Double-click an atom to turn around it, and beside the atoms to stop that. Light and colors are those of OVITO. Right-click, or the menu in the top left, chooses between ball and stick and OVITO's plain spheres. The menu in the top left has the views from each side. Trajectories have a slider. These files open in OVITO by default, which fetches those on another computer itself over SSH; right-click offers your chosen editor too.
- **Files**: the active space's folder with Git marks, and a preview of the file you click.
- **SFTP**: one or two hosts side by side over SSH, with drag and drop, upload from the desktop, and a preview you can edit and save with Cmd/Ctrl+S.
  - **Copies** go through one `tar` stream over SSH, straight from host to host when the source can log in to the destination itself, otherwise through this computer without storing anything there. `tar` is needed on both sides. Files are written under their final names; symlinks, modes and times are kept.
  - The bar shows progress and has **Cancel**. Copying the same items again continues a stopped copy, also in the middle of files from 32 MiB. Files with other contents are never overwritten without asking (**Replace** / **Keep those**), and every copy is compared with its source at the end. A copy keeps running when the panel is closed, and the next panel shows it again.
  - Not supported: file names with line breaks or that are not UTF-8. Sockets, pipes and devices are left out.
- **Chat**: a chat view of the agent in the active pane. Needs [moshi-hook](mod/features/chat/backend.js) on `127.0.0.1:24543`.
- **Skills**: manage [Skillshare](#skillshare) on each machine.
- **Themes**: 42 of them, installed with the layout.

**Tendr Settings → Panes → Open in** chooses the app for every "Open in" button: VS Code, Zed, or Finder / File Manager. Files with atoms open in OVITO first.

**Changes** and the terminals are Herdr's own.

## Quick install

Install [Herdr App](https://github.com/herdrdev/herdr-app#install) first. Run **on the computer hosting the Herdr App GUI**. **No clone or Python required.**

~~~sh
curl -fsSL https://raw.githubusercontent.com/hheei/herdr-mods/main/scripts/install.sh | sh -s -- --yes
~~~

From a local checkout:

~~~sh
sh scripts/install.sh
~~~

Add `--no-layout` to install `mod/` without touching `tendr.json`. The new version is checked first, and any failure or interruption puts the old one back. The version that was replaced stays in `~/.config/herdr-app/backups/tendr/`; `sh scripts/install.sh --previous` installs it again.

Switch Herdr App to the `tendr` layout:

~~~sh
herdr-app do layout.switch '{"name":"tendr"}'
~~~

### Skillshare

Skillshare opens as a floating window (`860 × 580`, styled to match SFTP) from the top-right **Skills** button. Each machine you manage only needs the `skillshare` CLI.

**Skills** follows the active space and machine, supports both native `.skillshare/config.yaml` projects and global `projects:` targets (with a dedicated **Projects** tab, `All / Project / Global` scope switcher, and read-only T3 Code project auto-detection with one-click local registration), and hides hosts without `skillshare` installed in **Machines**.

## Development

~~~text
tendr.json    the layout: which view goes where
mod/          the Mod: main.js (routes), features/ (panels), preview/ (showing a file), lib/ (shared), vendor/ (third-party), icons/
themes/       color themes
scripts/      installer, host type sync
tests/        sh tests/all.sh runs everything
docs/         architecture.md, ui-anatomy.md, herdr-source-index.md
types/        what Herdr offers to Mods, generated
~~~

[docs/architecture.md](docs/architecture.md) explains the code and how to add a panel or a previewer for a file type.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE) · [Attribution](NOTICE)
