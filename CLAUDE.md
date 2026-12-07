# dotxpm: instructions for Claude Code

dotxpm is Ilo's fork of dotpm. Read `HANDOFF.md` for the architecture, decisions and commands before changing code.

## Branches and PRs

- The working branch is **`cadence-ux`**. Only Ilo pushes to `main` or `cadence-ux`.
- Everyone else (Alexander) works on their own branch (`alex/<topic>`) and opens a PR into `cadence-ux` on `ilo0x/obsidian-pm`. Always pass `--repo ilo0x/obsidian-pm --base cadence-ux` to `gh pr create`; otherwise gh can pick the `upstream` repo (dotpm).
- Before a commit: `pnpm check` and `pnpm test` pass (the known snapshot date failure in `HANDOFF.md` is allowed).

## Pre-push hook

`.githooks/pre-push` runs `/simplify` headless over `origin/cadence-ux...HEAD`. If `/simplify` edits files, the push stops: review the edits, commit them, and push again. Turn it on per clone with `git config core.hooksPath .githooks`. `SKIP_SIMPLIFY=1 git push` skips the simplify pass. Pushes run longer than the default Bash timeout, so give `git push` a 10-minute timeout.

## Vault

The plugin is installed in the Kunstlijn vault (`.obsidian/plugins/dotxpm/`) per machine, via the vault's `dotxpm-pull` skill or `VAULT_PATH=<vault> pnpm build`. The build files are not committed to the vault.
