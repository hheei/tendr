# Tendr: a thin fork of herdr-app

Tendr is Herdr with small additions. Upstream's fixes must keep merging, so every change here stays small.
Upstream's `AGENTS.md` describes its own project; where the two differ, this file wins.

## Branches

- `master`: upstream's `master`, never changed here.
- `tendr`: the default branch, `master` plus Tendr's commits.
- `upstream` is fetch-only. Never push or open anything there without being asked.

## Rules for changes

- What can be done in `plugins/` is done there; Rust only for what a mod cannot do.
- New code goes in new files. In an upstream file, change only the lines that hook it in.
- Stay out of `src/window.rs`, `src/terminal.rs` and `vendor/gpui-pre*` unless nothing else works: they change most.
- Keep the internal `herdr-*` names (crates, `HERDR_*` variables, the shared layout document).
- Names a person sees come from `src/brand.rs`. Texts inside Herdr's own screens may still say Herdr.
- `HERDR_APP_RELEASE` must never be set: it turns on Herdr's self-update, usage data and feedback. `scripts/tendr-package` checks.

## What is changed

| Where | What |
| --- | --- |
| `src/brand.rs` | name, app id, command (`tendr`), settings folder (`~/.config/tendr`) |
| `src/main.rs`, `mods.rs`, `macos.rs`, `setup.rs`, `window.rs`, `core_bin/cli_link.rs` | use them |
| `assets/tendr/`, `defaults/frame/welcome/herdr.png`, `defaults/icons/claude.svg` | the icon (`scripts/tendr-icons <1024px.png>` redraws every size) and the unified Claude starburst mark |
| `defaults/frame/welcome`, `palette` | the few strings that name the app or its folder |
| `build.rs`, `src/mods/render_tests.rs` | Settings: Herdr's window stays as it is, but for `colors()` in `defaults/frame/settings/main.js`, and is packed as `herdr.js`; `plugins/settings/` extends it (see `window.js`). Herdr's tests of it run on Herdr's own. Herdr's Changes and Spaces are copied into the Tendr mod as `herdr-*.js`, which `plugins/changes.js` and `spaces.js` extend |
| `src/brand.rs`, `settings.rs`, `window.rs`, `window/titlebar.rs` | glass: a root `background` such as `canvas@60` tints the system material behind the window (macOS); the shadow `"rim"` draws a pane's edge inside it (layout nodes clip) |
| `src/mods.rs` (`as_shipped`) | the types the app writes into a mod's folders are no edit of it, also below the top one; else every update leaves a `tendr-edited` |
| `src/terminal.rs` (`paint_grid`, `key_down`, `send_key_event`) | height that does not fill a row stays below the text, not half of it above; unbound empty-byte chords and macOS `Cmd+\``/`Cmd+~` propagate so AppKit cycles windows |
| `vendor/gpui-pre/src/window.rs`, `style.rs` (`rounded_clip`) | what fills a rounded clipping box follows its corners; GPUI clips to rectangles only |
| `vendor/gpui-pre-macos/src/window.rs` (`set_background_appearance`) | that material: `NSVisualEffectView` Sidebar on macOS 26+, in place of the plain window-server blur |
| `defaults/mods/sheet-side/menus.js` | the computer menu at the foot says `Local`, as everything of Tendr's does |
| `defaults/mods/{menu,new-menu,picker,prompt,confirm}`, `sheet-side/menus.js`, `defaults/frame/palette`, `src/window.rs`, `settings.rs`, `mods.rs`, `brand.rs` (`popup`, `popup_colors`, `scrollbar`), `assets/fonts/Geist-SemiBold.ttf`, `scripts/picker.test.ts` | one look for everything that pops up: sizes and colors only; the rename prompt is a line at the top, where the palette opens |
| `src/window/native.rs`, `src/window.rs`, `src/window/movable.rs`, `src/window/titlebar.rs` | real secondary OS windows (`native: true` on `openOverlay` and Settings): `NativeView` hosts mods in independent `WindowKind::Normal` windows with macOS traffic lights and active-window popup routing |
| `src/scene3d.rs`, `src/scene3d/`, `src/main.rs`, `mods.rs`, `window.rs`, `build.rs` | `Scene3D`: balls, rods and lines drawn by the GPU, for mods (see `docs/tendr/architecture.md`) |
| `vendor/gpui-pre`, `gpui-pre-wgpu`, `gpui-pre-apple` (`custom_pass.rs`, lines marked TENDR) | `Window::paint_custom`, which only `src/scene3d/` uses: draws with GPUI's own device |
| `crates/herdr-shell` (`Floats`, `replace_default_with`, `apply_motion` wake) | a mod can pass a `Float32Array` to a component; active `.transition`/`.spring` wakes the cached `ScriptView` via `wake_view_after` so animations advance inside `ShellRoot` |
| `plugins/` | the Tendr mod, one file or folder per feature; `build.rs` installs it as `mods/tendr` |
| `defaults/layouts/tendr.json`, `themes/` | the layout a new home opens with, and the color themes |
| `scripts/tendr-install` | installs a package for this person, with the version before kept and put back on failure |
| `scripts/tendr-package`, `.github/workflows/tendr.yml` | packages and GitHub builds |

## Plugins

- Read `docs/tendr/architecture.md` first, and update it when the structure changes. `docs/tendr/herdr-source-index.md` says where Herdr does what.
- One user, still in development: no compatibility or migration code; delete what is replaced.
- Static imports only. Panels never look at file types (`plugins/preview/` does); menus open through `openPointerPopup`.
- `sh tests/plugins/all.sh [SSH host]` runs every check (Node 22+). Use a macOS host after changing `lib/hosts.js` or `sftp/`.
- To try a change in a running Tendr, copy `plugins/` over its `~/.config/tendr/mods/tendr`: it reloads at once. The next start puts the built-in version back and keeps the edited one as `tendr-edited`.
- `hc` runs terminals and is a separate project (herdr-core); writing into a terminal goes through `hc send`. The old `herdr` terminal program is unrelated.

## Merging an upstream release

```sh
git fetch upstream --tags
git switch tendr && git merge v<version>    # a release tag, not every commit
git submodule update --init
cargo test --locked -p herdr-app -p herdr-shell
sh tests/plugins/all.sh
```

Needs Rust 1.95.0 and Zig 0.16.0. Push `tendr`, wait for the workflow to pass, then tag that commit `tendr-v<version>-<n>`: the tag publishes the packages already built.
