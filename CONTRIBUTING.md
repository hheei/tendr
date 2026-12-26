# Contributing

Read [docs/architecture.md](docs/architecture.md) first: what goes where, and how to add a panel or a previewer. [AGENTS.md](AGENTS.md) has the rules of the repository.

## Checks

Needs Node 22 or later. Node is for tests and types only, never for installing.

~~~sh
sh tests/all.sh          # everything CI runs, side by side
sh tests/all.sh HOST     # with real SFTP copies to, from and on an SSH host
~~~

Each check is also a script of its own in `tests/`. If you changed `mod/lib/hosts.js` or `mod/features/sftp/`, run it with a macOS host: its `tar` and shell differ.

If Herdr App is installed, also run `herdr-app check ~/.config/herdr-app/mods/tendr`, and try UI changes in the App itself.

## Types

Files start with `// @ts-check`, which catches a host API that does not exist or an option that would be ignored without a word. Herdr generates the types:

- `types/herdr.d.ts` is committed, so a Herdr update shows as a diff.
- `types/gpui-kit.d.ts` (800 KB) is not. `sh scripts/sync-host-types.sh` copies both from an installed App after an update; CI uses stand-ins from `scripts/host-types-stub.sh`.

## Pull requests

Describe the motivation, platform and Herdr version, with test output, and screenshots for UI changes. Never commit secrets, private SSH configs or live app state. By contributing, you agree to release changes under Apache-2.0.
