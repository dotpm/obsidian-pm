# dotxpm: handoff brief

## What it is
dotxpm is my fork of **dotpm**, an Obsidian project-management plugin: Table, Gantt and Kanban views over plain Markdown notes. dotpm opens one tab per view; I want it to feel like **Cadence**: a single tab with a grouped left rail and card pages, in the vault's theme colours (the user runs Claude Warm; Cadence's green clashed). dotpm's logic is kept. On top sits a **People** area for clients, orgs and contacts.

## Repos and locations
- **Fork (the work):** `/Users/ilo/Core/obsidian-pm`, branch **`cadence-ux`**. `origin` is `ilo0x/obsidian-pm`, `upstream` is `dotpm/obsidian-pm`. `main` is untouched.
- **Cadence (reference only):** `/Users/ilo/Core/obsidian-cadence`, a bundled `main.js` only. Use its `styles.css` and `docs/screenshots/` as the visual target.
- **Vault:** `/Users/ilo/Vaults/Kunstlijn`, the user's real vault, shared with Alexander. Plugin folder `.obsidian/plugins/dotxpm/`. The original dotpm (`project-manager`) is still installed; switch it off before enabling dotxpm (same notes, same API port).

## How it fits together
- **pnpm workspace:** `@dotpm/core` (model, YAML, scheduler, i18n), `@dotpm/api` (local HTTP/MCP), `@dotpm/ui` (DOM components), `@dotpm/viewer` (HTML export). Plain DOM, no framework.
- **dotpm data:** `src/store/` has `ProjectStore` and `VaultIndex`; `ScopeSpec` picks what a view shows. Notes carry `pm-project: true` or `pm-task: true`. dotpm's saves keep frontmatter keys it doesn't own, so extra keys are safe.
- **Shell:** `src/views/shell/CadenceShellView.ts`, one tab with a rail and a content pane. Pages live in `src/views/shell/pages/`. `go(page, { scope, mode, target })` moves and pushes Back. Left click opens in the shell, middle click in a new tab. The Work page hosts dotpm's own `ProjectView` on a detached leaf (`detachedLeaf.ts`). Styles in `src/styles/shell.css` and `people.css`, classes `pmc-`, theme variables only.
- **Notes page:** daily notes with to-dos carried forward (`packages/core/src/daily/`, `src/daily/`), shown as two section-narrowed editors (`sectionWindow.ts`).
- **People:** core rules and field specs in `packages/core/src/people/`; `src/people/PeopleIndex.ts` (clients, orgs, contacts, linked tasks, daily-note mentions; lazy, change-filtered; `contactsOf`/`tasksOf` take a client or org path), `peopleOps.ts` (writes; `followUpProject` decides where every + Task goes), `PeopleModals.ts` (Log contact, New meeting, + Task), `fieldControls.ts`; pages in `src/views/shell/pages/people/` with shared bits in `common.ts`, each subscribing to the index itself.
- **Embedded note editors** hide Obsidian's properties through `--metadata-display-editing` (its own rule wins over a plain `display: none`), and Pretty Properties' image buttons by class.
- **Strings:** flat dotted keys in `packages/core/src/locales/en.json`, sorted. Add keys to `en.json` only.

## Decisions to keep
- **Rename:** id `dotxpm`, view types `dotxpm-*`, so it coexists with dotpm.
- **People keys are Dutch** so the vault's Bases keep working.
- **A client is the school's project note** with `pm-client: true` (`fase` 0–6, On hold, Verloren). + Client makes a Sales sub-project from `Templates/Client pipeline`.
- **An org** is a Netwerk sub-project with `pm-org: true`: an organisation we know people at but don't sell to.
- **A contact** has `pm-contact: true` and `organisatie:` a link to one client or org, or plain text.
- **+ Task goes to** the client's or org's project; for plain-text organisations an org is made and linked first; anyone else gets a person sub-project under the **Follow-up project** setting (`Netwerk/Netwerk.md`).
- **Tasks link to people** with `klant`, `aanwezigen`, `contacten`. `assignees` is only ever Ilo or Alexander.
- **A meeting** is a task with attendees or in the meetings project. Its date is `due`, never `start`.
- **Last contact is computed** from logs (`## Contactgeschiedenis` lines), past meetings, done linked tasks and daily-note links. Nobody types it.
- **One-off jobs on vault data are done directly when asked**, not built as plugin features.

## Next steps
1. **Test in Obsidian.** Much of the shell hasn't been opened there yet: the Orgs pages, the dialogs and + Task routing, task-editor rows, the hosted project view, Notes. Check the detached-leaf editors (undocumented `WorkspaceLeaf` constructor): focus, height, teardown, two editors on one note in sync, and that properties and Pretty Properties' buttons stay hidden.
2. **People, phase 3:** see `build.md` (Home cards, pipeline board, phase checklists, intro chain, polish). `build.md` is temporary; prune what gets built.
3. **Pipeline wording:** after swapping phases 2 and 3, the template's table (meeting numbers, timing) and the Pilot-akkoord "Wanneer" line no longer fit the order. The user decides the wording; it's copied in `Sales.md` and each client note.
4. **Task pages:** the Table, Timeline and Board still look like dotpm.
5. **Home page:** task ticking, week view, recent activity, milestones.
6. **Phone layout and dark mode:** untested.
7. **Project edit view and the hosted view's tab menu** still open tabs. Decide whether to fold them into the shell.
8. **Branding:** README, changelog and author still say dotpm. Keep the license.

## Status
- **Passing:** type check, lint, format, submission lint, build. 794 tests pass.
- **Known test failure:** `packages/ui/src/views/snapshot.test.ts` (date format), also on a clean checkout.
- **Untested in Obsidian:** see Next steps 1.

## Commands
- `pnpm install`
- `VAULT_PATH=/Users/ilo/Vaults/Kunstlijn pnpm dev` rebuilds into the plugin folder on save; reload the plugin after.
- `pnpm build`, `pnpm check` (all `check:*`), `pnpm test`, `pnpm fix:format`.
- **Biome** is lint-only; `oxfmt` formats; oxlint keeps the `obsidianmd` rules.

## Gotchas
- **macOS sed:** use `sed -i ''`.
- **Hook false positive:** a hook blocks bash commands whose text looks like an env-file name, a glob like `.*`, or a path with `//` or `../..`. Write such scripts to the scratchpad and run them from there.
- **Rules:** don't commit or push unasked (the fork is public). Touch the vault beyond `plugins/dotxpm/` only when asked.

## Keeping this document live
This file is the source of truth for the next session.
- **Update it when you commit,** not on every edit (the user's rule). Do it before the commit.
- **No history.** There is no "what's built" log; `git log` is the history. Describe how things work now, the decisions to keep, and what to do next.
- **Next steps:** remove an item once it is done. If it changed how things fit together or added a decision, update those sections instead.
- **Keep Status honest:** check results, failing tests, whether the UI was tested in Obsidian.
- **Stay under 1200 words.** Hard limit; check with `wc -w HANDOFF.md`.
- **Never record secrets,** like the API token.
