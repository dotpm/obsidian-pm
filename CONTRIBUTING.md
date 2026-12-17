# Contributing

Bug reports, feature requests and pull requests are welcome. Report bugs and request features in [issues](https://github.com/dotpm/obsidian-pm/issues). For anything larger than a fix, open an issue first so the approach can be agreed on before the work is done.

## Setup

You need Node 24 and pnpm 11.

```sh
pnpm install
VAULT_PATH="/path/to/test/vault" pnpm dev
```

`pnpm dev` rebuilds `main.js` and `styles.css` into `$VAULT_PATH/.obsidian/plugins/project-manager/` on every change. Copy `manifest.json` there once. Use a throwaway vault, not your own notes. With the [Hot Reload](https://github.com/pjeby/hot-reload) plugin installed, Obsidian reloads the plugin when `main.js` changes.

## Layout

- `src/` is the plugin: views, modals, settings and everything that reads or writes the vault.
- `packages/core` is the domain: types, dates, filtering, scheduling and the YAML pipeline.
- `packages/ui` holds the primitives and composites the views are built from.
- `packages/api` is the local HTTP and MCP API.
- `packages/viewer` is the page an exported view opens in.

Nothing under `packages/` may import `obsidian`. The linter enforces this.

## Pull requests

Before you open one:

- Run `pnpm check` (lint, format, types and Obsidian's submission linter) and `pnpm test`. `pnpm fix` fixes most lint and format errors.
- Add tests next to the code as `*.test.ts`.
- Add a line under `## [Unreleased]` in `CHANGELOG.md` if users will notice the change. Match the style of the entries already there.
- Keep one change per pull request.

For UI changes:

- Style with Obsidian's CSS variables. No hardcoded colors and no inline styles.
- Update the component's section in the styleguide gallery (`src/views/styleguide/StyleguideView.ts`, command "Open styleguide gallery" in dev builds).
- Add new interface strings to `packages/core/src/locales/en.json`. Other languages can be filled in later.

Write commit messages in lowercase imperative mood, like `fix due date sorting in the table`. Don't commit `main.js` or `styles.css`; the release workflow builds them.

## License

By contributing you agree that your work is released under the project's [license](LICENSE).
