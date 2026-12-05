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
- **Data and state:** `src/store/` has `ProjectStore` and `VaultIndex`. `ProjectScope` plus `ScopeSpec` choose what a view shows: project, subtree, folder, picked or vault. Notes carry `pm-project: true` or `pm-task: true`, unchanged.
- **Strings:** i18n is flat dotted keys in `packages/core/src/locales/en.json`. Other locales fall back to English per key, so add new keys to `en.json` only, in sorted order.

## What's built so far
- **Rename to dotxpm:** manifest `id` and `name` are `dotxpm`. View types are renamed `pm-*` → `dotxpm-*` so it can coexist with dotpm.
- **New shell, `src/views/shell/`:**
  - `CadenceShellView.ts` is a single-tab `ItemView` with a left rail (Home, Notes, Projects, All tasks, Timeline, Board, plus one entry per root project) and a content pane. Pages: Home, Notes, Projects, Work (task pages) and Overview.
  - **Left click opens in the shell, middle click opens a new Obsidian tab** (`bindOpen` in `packages/ui/src/dom.ts`). Edit and Open as note still open tabs.
  - **Work page:** the shell draws a Back button, "PROJECT" and the title, and below it hosts dotpm's own `ProjectView` (full bar: breadcrumb, mode, saved views, search, filter, sort, group, fields, zoom, Add task), built directly on a detached leaf (`detachedLeaf.ts`). The `ProjectViewHost` hook (`goTo`, `openOverview`, `startMode`, `modeChanged`) keeps its links in the shell. The old lean `WorkHost` is gone. CSS hides the hosted view's Obsidian tab bar.
  - **Overview page:** `ProjectOverviewPanel` (extracted from `ProjectOverviewView`, host-agnostic via `OverviewNav`) is drawn in the shell. The tab view wraps the same panel.
  - **Back:** an in-memory stack (`go()` pushes, `goBack()` pops), lost on reload, then Back goes to Projects. Each scope reopens in the view it was last left in (localStorage key `dotxpm-view-mode:<scope>`).
  - **Projects page** (Work → Projects): dotpm's nested project list with its full toolbar, mounted from `src/views/ProjectListPanel.ts`, which I extracted from `DashboardView`; both share one implementation. Hovering a row shows an Overview button left of the progress bar (`onOpenOverview` on `ProjectRow`).
  - Styling is in `src/styles/shell.css`, imported from `src/styles/index.css`. Classes are prefixed `pmc-`. It uses only Obsidian theme variables and the interface font, with the theme accent as the one colour; cards are plain, and only warnings take red or orange.
- **Notes page** (nav button under Home): the daily-note skill's `carry_todos.py` ported to plain code, no AI. Logic is in `packages/core/src/daily/carryTodos.ts` and `src/daily/DailyNotes.ts`. Opening the page writes a note for each day after the newest, carrying the open to-dos forward (a gap over 31 days asks first). Under a date picker the day's note shows as two cards, Alexander (`## Notes Lex`) left and Ilo (`## Notes Ilo`) right, each an embedded live-preview editor on a detached leaf, narrowed to its section by `src/views/shell/sectionWindow.ts` (a CodeMirror extension). `## Notes Claude` is not shown. Settings: `dailyNotesFolder`, `dailyNoteTemplate`.
- **Registration:** `src/main.ts` registers the view, a ribbon icon, the "Open workspace" command and the section-window extension.

## Where it's running
- **Vault:** `/Users/ilo/Vaults/Kunstlijn`, the user's real vault.
- **Plugin folder:** `.obsidian/plugins/dotxpm/` holds `main.js`, `styles.css` and `manifest.json`, plus a copy of dotpm's `data.json` (settings carried over).
- **dotpm:** the original `project-manager` plugin is still installed there. Switch it off before enabling dotxpm, since both use the same notes and API port. `community-plugins.json` has not been edited.

## Status
- **Passing:** type check, lint, format and submission lint all pass, and the build succeeds.
- **Known test failure:** `packages/ui/src/views/snapshot.test.ts` (date format). It fails on a clean checkout too.
- **Untested visually:** never opened in Obsidian: the shell, the hosted project view, the Overview, Projects and Notes pages.

## Known gaps and next steps
1. **Look of the task pages:** the bar, rows and cards in the Table, Timeline and Board are still dotpm's (kept on purpose for the functionality).
2. **Home page:** it needs task ticking and more cards, such as a week view, recent activity and milestones.
3. **Phone layout and dark mode** are untested.
4. **Project edit view and the hosted view's tab menu** (Edit, Open as note) still use tabs. Decide whether to fold them into the shell.
5. **Seams the last review left alone:** one nav interface instead of `ProjectViewHost` plus `OverviewNav`; mode memory in the saved per-scope filters instead of localStorage; mounting only the hosted view's content area instead of hiding its tab bar by CSS.
6. **Branding:** the README, changelog and author still say dotpm. Keep the license.
7. **Detached leaves:** the Notes editors and the hosted project view rely on an undocumented `WorkspaceLeaf` constructor. Check focus, height, teardown on page change, and that the two note editors stay in sync.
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
- **Update it when you commit,** not on every edit (the user's rule). Do it before the commit.
- **Move items, don't pile them up.** When a next step is done, delete it from "Known gaps and next steps" and describe it under "What's built so far".
- **Keep Status honest.** Update the check results, the failing tests and whether the UI has been tested in Obsidian. If you didn't run something, say so.
- **Record decisions and their reasons.**
- **Stay under 1200 words.** This is a hard limit. Check with `wc -w HANDOFF.md`. If an edit pushes it over, cut something else in the same turn.
- **Never record secrets,** like the API token.
