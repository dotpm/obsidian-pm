# dotxpm: handoff brief

## What it is
dotxpm is my fork of **dotpm**, an Obsidian project-management plugin. It gives tasks Table, Gantt timeline and Kanban views over plain Markdown notes. dotpm's UX is one tab per view, with breadcrumb headers. I want it to feel like **Cadence**, another Obsidian plugin: a single tab with a grouped left rail and card-based pages, but in the vault's theme colours, not Cadence's green (the user runs the Claude Warm theme and the green clashed). The approach is a reskin with dotpm's logic kept; custom functionality comes later.

## Repos and locations
- **Fork (the work):** `/Users/ilo/Core/obsidian-pm`
  - Remotes: `origin` is `ilo0x/obsidian-pm` and `upstream` is `dotpm/obsidian-pm`.
  - Work is on branch **`cadence-ux`**, which is uncommitted. `main` is untouched.
- **Cadence (reference only):** `/Users/ilo/Core/obsidian-cadence` is a fork of `wesswart77/obsidian-cadence`.
  - No source, only a bundled `main.js`. Use its `styles.css` and `docs/screenshots/` as the visual target. Don't build on its code.

## Architecture of dotpm
- **pnpm workspace:** `@dotpm/core` (model, YAML, scheduler, i18n), `@dotpm/api` (local HTTP/MCP server), `@dotpm/ui` (DOM components), `@dotpm/viewer` (HTML export).
- **UI:** plain DOM with no framework. `src/views/` holds the Obsidian views. Table, Gantt and Kanban are `SubView` classes that render into any container element.
- **Data and state:** `src/store/` has `ProjectStore` (read/write) and `VaultIndex` (frontmatter index). `ProjectScope` plus `ScopeSpec` choose what a view shows: project, subtree, folder, picked or vault.
- **Data format:** notes carry `pm-project: true` or `pm-task: true` in frontmatter. These are unchanged so existing notes work.
- **Strings:** i18n is flat dotted keys in `packages/core/src/locales/en.json`. Other locales fall back to English per key, so add new keys to `en.json` only, in sorted order.

## What's built so far
- **Rename to dotxpm:** manifest `id` and `name` are `dotxpm`. The build output directory is `.obsidian/plugins/dotxpm`. All view types are renamed `pm-*` → `dotxpm-*` so it can coexist with dotpm.
- **New shell, `src/views/shell/`:**
  - `CadenceShellView.ts` is a single-tab `ItemView` with a left rail (Home, Projects, All tasks, Timeline, Board, plus one entry per root project) and a content pane. Pages are Home, Projects and Work.
  - `WorkHost.ts` is a lean host that mounts `TableView`, `GanttView` or `KanbanView` into a container for a given scope.
  - `pages/HomePage.ts`, `ProjectsPage.ts` and `shared.ts` hold the page and card helpers.
  - **Projects page** (Work → Projects): dotpm's nested project list with its full toolbar, mounted from `src/views/ProjectListPanel.ts`, which I extracted from `DashboardView`. `DashboardView` now wraps the same panel, so both share one implementation and saved state. A click opens the project's work page in the shell.
  - Styling is in `src/styles/shell.css`, imported from `src/styles/index.css`. Classes are prefixed `pmc-`. It uses only Obsidian theme variables and the interface font, with the theme accent as the one colour; cards are plain, and only warnings take red or orange.
- **Notes page** (nav button under Home): the daily-note skill's `carry_todos.py` ported to plain code, no AI. The logic is in `packages/core/src/daily/carryTodos.ts`, and `src/daily/DailyNotes.ts` reads and writes the vault. Opening the page writes a note for each day after the newest one, up to today, each carrying the open to-dos from the day before. A gap over 31 days shows a button instead. The page is one column: the date picker (prev, date input, next, then a Today button when off today) sits under the "Notes" title, and below it the day's note as two cards, Ilo (`## Notes Ilo`) and Alexander (`## Notes Lex`), each an embedded live-preview editor (a detached `WorkspaceLeaf`) on the one note, narrowed to its section by `src/views/shell/sectionWindow.ts` (a CodeMirror extension that hides the rest and blocks edits outside it). Cards show no date, since the date bar has it; `## Notes Claude` is not shown. Settings: `dailyNotesFolder` and `dailyNoteTemplate`. It has unit tests.
- **Registration:** `src/main.ts` registers the view, a ribbon icon, the command "Open workspace" and the section-window editor extension.

## Where it's running
- **Vault:** `/Users/ilo/Vaults/Kunstlijn`, the user's real vault.
- **Plugin folder:** `.obsidian/plugins/dotxpm/` holds `main.js`, `styles.css` and `manifest.json`, plus a copy of dotpm's `data.json` (settings carried over).
- **dotpm:** the original `project-manager` plugin is still installed there. Switch it off before enabling dotxpm, since both use the same notes and API port. `community-plugins.json` has not been edited.

## Status
- **Passing:** type check, lint, format and submission lint all pass, and the build succeeds.
- **Known test failure:** one test fails (`packages/ui/src/views/snapshot.test.ts`, a date-format assertion). It fails on a clean checkout too.
- **Untested visually:** never opened in Obsidian, including the Projects and Notes pages.

## Known gaps and next steps
1. **No toolbar in the work page.** It lacks filter, sort, group, search, saved views, field and column pickers, and timeline zoom. It reads the saved state per scope but cannot change it. Port it from `ProjectView`. This is the biggest piece.
2. **Cadence-style rows and cards** for the Table, Timeline and Board still look like dotpm.
3. **Home page:** it needs task ticking and more cards, such as a week view, recent activity and milestones.
4. **Phone layout and dark mode** are untested.
5. **Project overview and edit views** still open as separate tabs. Decide whether to fold them into the shell. So does the Projects list's right-click menu.
6. **Branding:** the README, changelog and author still say dotpm. Keep the license credit.
7. **Notes page:** the embedded editor uses an undocumented `WorkspaceLeaf` constructor and is untested in Obsidian, so check focus, height, that the leaf detaches on page change, and that the two editors on one file stay in sync. Moving loose items between subsections is by hand.
8. **More custom features:** ask what comes next.

## Commands
- `pnpm install`
- `VAULT_PATH=/Users/ilo/Vaults/Kunstlijn pnpm dev` rebuilds on save into the plugin folder. After a change, reload the plugin in Obsidian.
- `pnpm build`, `pnpm check:types`, `pnpm check:code` (oxlint), `pnpm check` (all `check:*` scripts), `pnpm test` and `pnpm fix:format`.
- **Biome** is lint-only; `oxfmt` formats and oxlint keeps the `obsidianmd` rules.

## Gotchas
- **macOS sed:** use `sed -i ''`.
- **Hook false positive:** a hook blocks bash commands whose text looks like an env-file name or glob. Avoid such text.
- **Rules:** don't commit or push unasked (the fork is public). Don't touch the vault beyond `plugins/dotxpm/`.

## Keeping this document live
This file is the source of truth for the next session.
- **Update it in the same turn as the change,** before you report back.
- **Move items, don't pile them up.** When a next step is done, delete it from "Known gaps and next steps" and describe it under "What's built so far".
- **Keep Status honest.** Update the check results, the failing tests and whether the UI has been tested in Obsidian. If you didn't run something, say so.
- **Record decisions and their reasons,** such as why a view id was renamed, so nobody re-litigates them.
- **Stay under 1200 words.** This is a hard limit. Check with `wc -w HANDOFF.md` after every edit. If an edit pushes it over, cut something else in the same turn.
- **Never record secrets,** such as the API token from `data.json`.
