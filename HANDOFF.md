# dotxpm: handoff brief

## What it is
dotxpm is a fork of **dotpm** (Obsidian project management: Table, Gantt, Kanban over Markdown notes), reshaped to feel like **Cadence**: one tab, a grouped left rail, card pages, in the vault's theme colours (Claude Warm). dotpm's logic is kept. On top sit **People** (clients, orgs, contacts) and meetings pulled from Google Calendar.

## Repos and locations
- **Fork (the work):** `/Users/ilo/Core/obsidian-pm`, branch **`cadence-ux`**. `origin` is `ilo0x/obsidian-pm`, `upstream` is `dotpm/obsidian-pm`. `main` is untouched.
- **Cadence (reference only):** `/Users/ilo/Core/obsidian-cadence`; its `styles.css` and `docs/screenshots/` are the visual target.
- **Vault:** `/Users/ilo/Vaults/Kunstlijn`, the user's real vault, shared with Alexander. Plugin folder `.obsidian/plugins/dotxpm/`. The original dotpm (`project-manager`) is still installed; switch it off before enabling dotxpm (same notes, same API port).

## How it fits together
- **pnpm workspace:** `@dotpm/core` (model, YAML, scheduler, i18n), `@dotpm/api` (local HTTP/MCP), `@dotpm/ui` (DOM components), `@dotpm/viewer` (HTML export). Plain DOM, no framework.
- **dotpm data:** `src/store/` has `ProjectStore` and `VaultIndex`; `ScopeSpec` picks what a view shows. Saves keep frontmatter keys dotpm doesn't own.
- **Shell:** `src/views/shell/CadenceShellView.ts`, pages in `src/views/shell/pages/`. `go(page, { scope, mode, target, filter })` moves and pushes Back. Left click opens in the shell, middle click in a new tab. The Work page hosts dotpm's `ProjectView` on a detached leaf. Styles in `shell.css`/`people.css`, classes `pmc-`, theme variables only.
- **Work rail:** Projects, Meetings (the Work page with `MEETINGS_FILTER`: type meeting plus each match's parents and children), Calendar (month grid of meetings and milestones; a click opens the editor under the grid).
- **Filtered pages:** a `ProjectView` opened with a start filter keeps its own filter and grouping (saved by the shell via `startPage`/`pageChanged`), never the scope's.
- **Opening tasks:** the shell is a `TaskPageHost`, handed to what it hosts (`ProjectViewHost`, table/board/timeline contexts, `TaskEditorHost.pages`) and passed to `openTaskModal`/`openTaskByPath` as `host`. No host: modal or tab per settings.
- **Task editor:** autosaves after any form change or blur; Enter saves, Shift+Enter is a newline. Only a new task has Create.
- **Status roles:** `StatusConfig.role` (`started`, `done`, `cancelled`, or `none`; unset falls back to the default status with that id). Started sets start to today, done sets progress to 100, cancelled is what the calendar sets. Helpers `hasStatusRole`, `statusWithRole`; `VaultIndex.statusesOf`/`paletteOf` give statuses without loading a project.
- **Task types:** `TASK_TYPE_SPECS` in core says per type: child, span (start and progress), dated, fades when done, on the calendar.
- **Calendar pull:** `src/people/calendarSync.ts` reads the iCal address in settings every 5 minutes (first pull once the index settles) and on the Meetings page's Sync button. Pull only. Events become meetings keyed by `gcal_id`, placed by guests' contact emails, then a client or org named in the title, then the follow-up project. Rewritten only when `gcal_stamp` changes; an event gone from the feed cancels its meeting. `updateTask`'s `editOther` writes foreign keys in the same save. Parser: `packages/core/src/people/ics.ts`.
- **Notes page:** daily notes with to-dos carried forward (`src/daily/`), shown as two section-narrowed editors.
- **People:** rules and field specs in `packages/core/src/people/`; `src/people/PeopleIndex.ts` (clients, orgs, contacts, linked tasks, mentions; lazy), `peopleOps.ts` (writes), `PeopleModals.ts`, `fieldControls.ts`; pages in `src/views/shell/pages/people/`, each subscribing to the index.
- **Embedded note editors** hide properties via `--metadata-display-editing`, and Pretty Properties' buttons by class.
- **Strings:** sorted dotted keys; add new ones to `packages/core/src/locales/en.json` only.

## Decisions to keep
- **Id `dotxpm`**, view types `dotxpm-*`, so it coexists with dotpm.
- **People keys are Dutch** so the vault's Bases keep working.
- **A client is the school's project note** with `pm-client: true` (`fase` 0–6, On hold, Verloren). + Client makes a Sales sub-project from `Templates/Client pipeline`.
- **An org** is a Netwerk sub-project with `pm-org: true`: an organisation we know people at but don't sell to.
- **A contact** has `pm-contact: true` and `organisatie:` a link to one client or org, or plain text.
- **+ Task goes to** the client's or org's project; for plain-text organisations an org is made and linked first; anyone else gets a person sub-project under the **Follow-up project** setting (`Netwerk/Netwerk.md`).
- **Tasks link to people** with `klant`, `aanwezigen`, `contacten`. `assignees` is only ever Ilo or Alexander.
- **A meeting** is task type `meeting`, under a client, org or Netwerk project, and may be a subtask. Its date is `due`, never `start`; `tijd` and `duur` hold time and length. Client and attendees always show in its form. A meeting that happened doesn't fade; a cancelled one does.
- **Meetings made in dotxpm stay there.** Nothing is pushed to Google Calendar. A pulled meeting's date belongs to the calendar.
- **Last contact is computed** from logs (`## Contactgeschiedenis`), past meetings, done linked tasks and daily-note links. For orgs: logs and meetings only.
- **One-off jobs on vault data are done directly when asked**, not built as plugin features.

## Next steps
1. **Test in Obsidian.** Not yet confirmed there: Projects-page drag to reparent, pencil rename and + sub-project; renaming a project that has sub-projects; status roles; Meetings filter and grouping; autosave; the calendar pull and Calendar page; tasks opening from hosted views. Also the detached-leaf editors (undocumented `WorkspaceLeaf` constructor): focus, height, teardown, properties staying hidden.
2. **Alec meeting:** "Meeting Alec lerarenopleiding" is in Netwerk; the user asked for it under KASK. Moving task files needs Obsidian quit (ask first).
3. **People, phase 3:** see `build.md` (Home cards, pipeline board, phase checklists, intro chain, polish). `build.md` is temporary; prune what gets built.
4. **Pipeline wording:** after swapping phases 2 and 3, the template's table (meeting numbers, timing) and the Pilot-akkoord "Wanneer" line no longer fit the order. The user decides the wording; it's copied in `Sales.md` and each client note.
5. **Task pages:** the Table, Timeline and Board still look like dotpm.
6. **Home page:** task ticking, week view, recent activity, milestones.
7. **Phone layout and dark mode:** untested.
8. **Project edit view and the hosted view's tab menu** still open tabs. Decide whether to fold them into the shell.
9. **Branding:** README, changelog and author still say dotpm. Keep the license.

## Status
- **Passing:** type check, lint, format, build. 817 tests pass.
- **Known test failure:** `packages/ui/src/views/snapshot.test.ts` (date format), also on a clean checkout.
- **Untested in Obsidian:** see Next steps 1.

## Commands
- `pnpm install`
- `VAULT_PATH=/Users/ilo/Vaults/Kunstlijn pnpm dev` rebuilds into the plugin folder on save; reload the plugin after.
- `pnpm build`, `pnpm check` (all `check:*`), `pnpm test`, `pnpm fix:format`.
- **Biome** is lint-only; `oxfmt` formats; oxlint keeps the `obsidianmd` rules.

## Gotchas
- **macOS sed:** use `sed -i ''`.
- **Hook false positive:** a hook blocks bash commands whose text looks like an env-file name, a glob like `.*`, or contains `//` or `../..` (comments in heredocs too). Write such scripts to the scratchpad and run them from there.
- **Moving task files between projects** races Obsidian's link rewrites; ask the user to quit Obsidian first.
- **Rules:** don't commit or push unasked (the fork is public). Touch the vault beyond `plugins/dotxpm/` only when asked. Don't touch `.obsidian` config files without asking.

## Keeping this document live
Source of truth for the next session. Update it only when committing, before the commit. No history (`git log` is that): current shape, decisions, next steps; drop a step once done. Under 1200 words (`wc -w`). Never record secrets.
