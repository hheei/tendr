# What Tendr adds

Everything here is in [`plugins/`](../../plugins), built into the app and shown by the `tendr` layout.

## Features

- **Sidebar**: machines and spaces you can reorder by dragging, and the agents below them.
- **Tab bar** with buttons for **Files**, **Changes**, **SFTP** and, where the `skillshare` CLI is installed, **Skills**.
- **Pane header**: Herdr's own, with a button that opens the pane's folder in your editor.
- **Previews** in Files and SFTP: text and code, pictures (GIFs move; large ones on another computer are made smaller there first, if it has `ffmpeg`), and the first frame of videos (needs `ffmpeg` on the computer that has the video). On macOS also HEIC, AVIF, PSD and the first page of PDFs.
- **Atomic structures** in Files and SFTP: XYZ, POSCAR/CONTCAR, CIF, PDB, cube and more, to turn (drag), move (Shift or right drag) and zoom (wheel or pinch), up to 5000 atoms. They open as text; click **Text** above the preview to switch to **3D**. Double-click an atom to turn around it, and beside the atoms to stop that. Light and colors are those of OVITO. Right-click the **3D** button to choose between OVITO's plain spheres and ball and stick. The menu in the top left has the views from each side. Trajectories have a slider. These files open in OVITO by default, which fetches those on another computer itself over SSH; right-click offers your chosen editor too.
- **Files**: the active space's folder with Git marks, and a preview of the file you click.
- **SFTP**: one or two hosts side by side over SSH, with drag and drop, upload from the desktop, and a preview you can edit and save with Cmd/Ctrl+S.
  - **Copies** go through one `tar` stream over SSH, straight from host to host when the source can log in to the destination itself, otherwise through this computer without storing anything there. `tar` is needed on both sides. Files are written under their final names; symlinks, modes and times are kept.
  - The bar shows progress and has **Cancel**. Copying the same items again continues a stopped copy, also in the middle of files from 32 MiB. Files with other contents are never overwritten without asking (**Replace** / **Keep those**), and every copy is compared with its source at the end. A copy keeps running when the panel is closed, and the next panel shows it again.
  - Not supported: file names with line breaks or that are not UTF-8. Sockets, pipes and devices are left out.
- **Chat**: a chat view of the agent in the active pane. Needs [moshi-hook](../../plugins/chat/backend.js) on `127.0.0.1:24543`.
- **Skills**: manage [Skillshare](#skillshare) on each machine.
- **Themes**: 42 of them.

**Tendr Settings → Panes → Open in** chooses the app for every "Open in" button: VS Code, Zed, or Finder / File Manager. Files with atoms open in OVITO first.

**Changes** and the terminals are Herdr's own.

## Skillshare

Skillshare opens as a floating window (`860 × 580`, styled to match SFTP) from the top-right **Skills** button. Each machine you manage only needs the `skillshare` CLI.

**Skills** follows the active space and machine, supports both native `.skillshare/config.yaml` projects and global `projects:` targets (with a dedicated **Projects** tab, `All / Project / Global` scope switcher, and read-only T3 Code project auto-detection with one-click local registration), and hides hosts without `skillshare` installed in **Machines**.

[How the code is laid out](architecture.md) · [Attribution](../../plugins/NOTICE)
