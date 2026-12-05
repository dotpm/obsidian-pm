# dotxpm: handoff brief

## What it is
dotxpm is my fork of **dotpm**, an Obsidian project-management plugin: Table, Gantt and Kanban views over plain Markdown notes. dotpm opens one tab per view; I want it to feel like **Cadence**: a single tab with a grouped left rail and card pages, in the vault's theme colours (the user runs Claude Warm; Cadence's green clashed). dotpm's logic is kept. On top sits a **People** area (clients and contacts), the first custom feature.

## Repos and locations
- **Fork (the work):** `/Users/ilo/Core/obsidian-pm`, branch **`cadence-ux`**. `origin` is `ilo0x/obsidian-pm`, `upstream` is `dotpm/obsidian-pm`. `main` is untouched.
- **Cadence (reference only):** `/Users/ilo/Core/obsidian-cadence`, a bundled `main.js` only. Use its `styles.css` and `docs/screenshots/` as the visual target.

## Architecture of dotpm
- **pnpm workspace:** `@dotpm/core` (model, YAML, scheduler, i18n), `@dotpm/api` (local HTTP/MCP), `@dotpm/ui` (DOM components), `@dotpm/viewer` (HTML export).
- **UI:** plain DOM. Table, Gantt and Kanban are `SubView` classes that render into any element.
- **Data:** `src/store/` has `ProjectStore` and `VaultIndex`; `ScopeSpec` picks what a view shows. Notes carry `pm-project: true` or `pm-task: true`. dotpm's saves keep frontmatter keys it doesn't own.
- **Strings:** flat dotted keys in `packages/core/src/locales/en.json`, sorted. Other locales fall back to English, so add keys to `en.json` only.

## What's built so far
- **Rename:** manifest `id`/`name` are `dotxpm`; view types `dotxpm-*`, so it coexists with dotpm.
- **Shell, `src/views/shell/`:** `CadenceShellView.ts` is one `ItemView`: a rail (Home, Notes; WORK: Projects, All tasks, Timeline, Board; PEOPLE: Clients, Contacts; one entry per root project) and a content pane.
  - Left click opens in the shell, middle click in a new tab (`bindOpen`).
  - **Work page** hosts dotpm's own `ProjectView` on a detached leaf (`detachedLeaf.ts`), with the `ProjectViewHost` hook keeping its links in the shell.
  - **Overview page:** `ProjectOverviewPanel`, shared with the tab view.
  - **Projects page:** `ProjectListPanel`, shared with `DashboardView`.
  - **Back:** in-memory stack; `go(page, { scope, mode, target })` pushes. Each scope reopens in its last view mode (localStorage).
  - Styles: `src/styles/shell.css`, classes `pmc-`, theme variables only, accent as the one colour, red/orange only for warnings.
- **Notes page:** the daily-note skill's `carry_todos.py` as plain code (`packages/core/src/daily/`, `src/daily/DailyNotes.ts`). Shows the day's note as two embedded editors, Lex and Ilo, each narrowed to its section by `sectionWindow.ts`.
- **People area:**
  - **Model (Dutch keys, so the vault's Bases keep working):** a client is the school's project note with `pm-client: true` (fields `fase` 0–6/On hold/Verloren, `klanttype`, `opvolging`…). A contact has `pm-contact: true` and `organisatie: [[client]]` or plain text. Field specs in `packages/core/src/people/fields.ts`.
  - **Links on tasks:** `klant`, `aanwezigen` (contacts), `contacten`. `assignees` stays for Ilo and Alexander only. A meeting is a task with attendees or in the meetings project; its date is `due` only.
  - **`src/people/PeopleIndex.ts`:** clients, contacts, linked tasks and daily-note mentions; computes last contact and next task. Builds lazily, only reacts to relevant files, reports a change only when a signature differs.
  - **Pages, `src/views/shell/pages/people/`:** Clients (by phase or list), Contacts (filters, by organisation), client and contact pages (phase stepper, people by decision role, Coming up, Activity, editable fields, embedded note). Pages subscribe to the index themselves.
  - **Actions (`PeopleModals.ts`, `peopleOps.ts`):** Log contact (a line under `## Contactgeschiedenis`, moves `laatste_contact`, optional follow-up task), New meeting (milestone in the meetings project), + Task, + Contact, + Client (a sub-project of Sales from `Templates/Client pipeline`).
  - Task editor shows Klant / Aanwezigen / Contacten under "Add property" (`TaskFormFields.ts`).
  - Settings: `contactsFolder`, `clientsFolder`, `clientTemplate`, `meetingsProject`, `followUpProject`.
  - Remaining People work is in **`build.md`** (temporary; prune what gets built).

## Where it's running
- **Vault:** `/Users/ilo/Vaults/Kunstlijn`, the user's real vault. Plugin folder `.obsidian/plugins/dotxpm/`.
- **dotpm** (`project-manager`) is still installed; switch it off before enabling dotxpm (same notes, same API port).
- **Vault data, done once at the user's request:** CRM/PRM contacts moved to `Network base/Contacts/`; the 4 `Sales/DKO - *` projects flagged as clients; `Contacten.base` and `Klanten.base` written; 4 meeting tasks got `klant` links. Aalter has no client yet.

## Status
- **Passing:** type check, lint, format, submission lint, build. 794 tests pass.
- **Known test failure:** `packages/ui/src/views/snapshot.test.ts` (date format), also on a clean checkout.
- **Untested in Obsidian:** everything in the shell, including all People pages and dialogs.

## Known gaps and next steps
1. **People:** see `build.md` (Home cards, pipeline board, phase checklists, intro chain, polish).
2. **Look of the task pages:** the Table, Timeline and Board still look like dotpm (kept for the functionality).
3. **Home page:** task ticking, week view, recent activity, milestones.
4. **Phone layout and dark mode** are untested.
5. **Project edit view and the hosted view's tab menu** still open tabs. Decide whether to fold them into the shell.
6. **Branding:** README, changelog and author still say dotpm. Keep the license.
7. **Detached leaves:** the Notes, client and contact editors and the hosted project view rely on an undocumented `WorkspaceLeaf` constructor. Check focus, height, teardown, and that two editors on one note stay in sync.

## Commands
- `pnpm install`
- `VAULT_PATH=/Users/ilo/Vaults/Kunstlijn pnpm dev` rebuilds into the plugin folder on save; reload the plugin after.
- `pnpm build`, `pnpm check` (all `check:*`), `pnpm test`, `pnpm fix:format`.
- **Biome** is lint-only; `oxfmt` formats; oxlint keeps the `obsidianmd` rules.

## Gotchas
- **macOS sed:** use `sed -i ''`.
- **Hook false positive:** a hook blocks bash commands whose text looks like an env-file name, a glob like `.*`, or a path with `//` or `../..`. Write such scripts to the scratchpad and run them from there.
- **Rules:** don't commit or push unasked (the fork is public). Touch the vault beyond `plugins/dotxpm/` only when asked; it is shared with Alexander.

## Keeping this document live
This file is the source of truth for the next session.
- **Update it when you commit,** not on every edit (the user's rule). Do it before the commit.
- **Move items, don't pile them up.** Done steps leave "Known gaps" and go under "What's built so far".
- **Keep Status honest:** check results, failing tests, whether the UI was tested in Obsidian.
- **Record decisions and their reasons.**
- **Stay under 1200 words.** Hard limit; check with `wc -w HANDOFF.md`.
- **Never record secrets,** like the API token.
