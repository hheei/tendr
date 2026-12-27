# Tendr: a thin fork of herdr-app

Tendr is Herdr with small additions. Upstream's fixes must keep merging, so every change here stays small.
Upstream's `AGENTS.md` describes its own project; where the two differ, this file wins.

## Branches

- `master`: upstream's `master`, never changed here.
- `tendr`: the default branch, `master` plus Tendr's commits.
- `upstream` is fetch-only. Never push or open anything there without being asked.

## Rules for changes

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
| `assets/tendr/`, `defaults/frame/welcome/herdr.png` | the icon; `scripts/tendr-icons [1024px.png]` redraws every size |
| `defaults/frame/welcome`, `palette` | the few strings that name the app or its folder |
| `scripts/tendr-package`, `.github/workflows/tendr.yml` | packages and GitHub builds |

## Merging an upstream release

```sh
git fetch upstream --tags
git switch tendr && git merge v<version>    # a release tag, not every commit
git submodule update --init
cargo test --locked -p herdr-app -p herdr-shell
```

Needs Rust 1.95.0 and Zig 0.16.0. Push `tendr`, wait for the workflow, then tag `tendr-v<version>-<n>` to publish.
