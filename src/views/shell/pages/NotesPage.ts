import { type App, type Component, type MarkdownView, Notice, type TFile, WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { addDays, daysBetween, formatDateLong, t, tn, today } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { DailyNotes, type DailyPlan, type DailyWrite, MAX_AUTO_SYNC_DAYS } from '../../../daily/DailyNotes'
import type { EditorView } from '@codemirror/view'
import { findSection, setSectionHeading } from '../sectionWindow'
import { card, pageHeader } from './shared'

export interface NotesPageContext {
  /** The day shown. */
  iso: string
  /** Owns the listeners and rendered children of this draw. The shell unloads it on the next page. */
  component: Component
  /** False once the shell has moved on, so a slow write does not draw into a dead page. */
  alive: () => boolean
  setDate: (iso: string) => void
}

// The constructor is not in the public typings. A leaf that is never added to the
// workspace is the usual way to embed an editor.
const DetachedLeaf = WorkspaceLeaf as unknown as new (app: App) => WorkspaceLeaf

/**
 * The daily note, without the AI. It shows the note for the chosen day and keeps the
 * notes up to date: opening the page writes a note for every day since the newest one,
 * each carrying the open to-dos from the day before. The rules are the vault's
 * daily-note skill, run as plain code.
 */
export function renderNotesPage(parent: HTMLElement, plugin: PMPlugin, ctx: NotesPageContext): void {
  const notes = new DailyNotes(plugin)
  const todayIso = today().toString()
  const { text } = pageHeader(parent, t('shell.title'), t('shell.notes'))
  renderDateControls(text, ctx, todayIso)

  const body = parent.createDiv('pmc-page-body pmc-notes')
  const banner = body.createDiv('pmc-notes-banner')
  const slot = body.createDiv('pmc-notes-note')

  const drawDay = async (): Promise<void> => {
    if (!ctx.alive()) return
    slot.empty()
    const file = notes.file(ctx.iso)
    if (file) await renderNote(slot, plugin, ctx, file)
    else renderMissing(slot, notes, ctx, await notes.plan(ctx.iso))
  }

  const report = (written: DailyWrite[]): void => {
    banner.empty()
    if (!written.length) return
    renderSynced(banner, written)
    new Notice(tn('notes.synced', written.length))
  }

  // Catch up first, so the note shown is today's, carried from the day before.
  const catchUp = async (): Promise<void> => {
    let written: DailyWrite[] = []
    try {
      written = await notes.sync(todayIso)
    } catch {
      new Notice(t('notes.failed'))
    }
    if (!ctx.alive()) return
    report(written)
    await drawDay()
  }

  const missing = notes.missing(todayIso)
  if (missing.length > MAX_AUTO_SYNC_DAYS) {
    // A long gap is offered, not written unasked.
    const box = card(banner, t('notes.catchUp'), undefined, 'amber')
    box.createDiv({ cls: 'pmc-note-hint', text: t('notes.syncLong', { count: missing.length }) })
    const go = box.createEl('button', {
      cls: 'pmc-btn pmc-btn-primary',
      text: t('notes.syncAll', { count: missing.length })
    })
    go.addEventListener(
      'click',
      safeAsync(() => {
        go.disabled = true
        return catchUp()
      })
    )
  }
  safeAsync(missing.length > 0 && missing.length <= MAX_AUTO_SYNC_DAYS ? catchUp : drawDay)()
}

function renderDateControls(parent: HTMLElement, ctx: NotesPageContext, todayIso: string): void {
  const bar = parent.createDiv('pmc-date-bar')
  const step = (label: string, text: string, days: number): void => {
    const button = bar.createEl('button', { cls: 'pmc-btn pmc-btn-icon', text, attr: { 'aria-label': label } })
    button.addEventListener('click', () => ctx.setDate(addDays(ctx.iso, days)))
  }
  step(t('notes.prev'), '‹', -1)
  const input = bar.createEl('input', { type: 'date', cls: 'pmc-date', attr: { 'aria-label': t('notes.date') } })
  input.value = ctx.iso
  input.addEventListener('change', () => {
    if (input.value) ctx.setDate(input.value)
  })
  step(t('notes.next'), '›', 1)
  if (ctx.iso !== todayIso) {
    const back = bar.createEl('button', { cls: 'pmc-btn', text: t('notes.today') })
    back.addEventListener('click', () => ctx.setDate(todayIso))
  }
}

/** What an automatic catch-up wrote, a line per day. */
function renderSynced(parent: HTMLElement, written: DailyWrite[]): void {
  const body = card(parent, tn('notes.synced', written.length))
  for (const note of written) {
    const row = body.createDiv('pmc-row')
    row.createSpan({ cls: 'pmc-row-time', text: note.iso.slice(5) })
    const text = row.createDiv('pmc-row-text')
    text.createDiv({ cls: 'pmc-row-title', text: formatDateLong(note.iso) })
    for (const line of note.report.filter((l) => !l.startsWith('    '))) {
      text.createDiv({ cls: 'pmc-row-meta', text: line })
    }
  }
}

/** Whose notes sit under which heading of the daily note. The note is shared, each person has a section. */
const PEOPLE = [
  { heading: 'Notes Ilo', label: 'Ilo' },
  { heading: 'Notes Lex', label: 'Alexander' }
] as const

/**
 * The note itself, as one card per person. Each card is Obsidian's own live-preview editor
 * on the same file, narrowed to that person's section, so it formats as you type and a save
 * from either card writes the whole note. The date is not repeated here; the date bar has it.
 */
async function renderNote(parent: HTMLElement, plugin: PMPlugin, ctx: NotesPageContext, file: TFile): Promise<void> {
  const { app } = plugin
  const text = await app.vault.cachedRead(file)
  const grid = parent.createDiv('pmc-note-cards')

  // Draw every card first so none pops in late, then load the editors side by side.
  const editors: { heading: string; host: HTMLElement; leaf: WorkspaceLeaf }[] = []
  for (const person of PEOPLE) {
    const body = card(grid, person.label, {
      text: t('notes.openNote'),
      onClick: safeAsync(() => plugin.openAsMarkdown(file.path))
    })
    if (!findSection(text, person.heading)) {
      body.createDiv({ cls: 'pmc-empty', text: t('notes.noSection', { heading: person.heading }) })
      continue
    }
    const leaf = new DetachedLeaf(app)
    ctx.component.register(() => leaf.detach())
    editors.push({ heading: person.heading, host: body.createDiv('pmc-note-editor-host'), leaf })
  }
  await Promise.all(
    editors.map(({ leaf }) => leaf.openFile(file, { state: { mode: 'source', source: false }, active: false }))
  )
  if (!ctx.alive()) return
  for (const { heading, host, leaf } of editors) {
    host.appendChild(leaf.view.containerEl)
    // `cm` is the editor's CodeMirror view. Obsidian does not type it.
    const editor = (leaf.view as MarkdownView).editor as unknown as { cm?: EditorView } | undefined
    editor?.cm?.dispatch({ effects: setSectionHeading.of(heading) })
  }
}

/** A day with no note: what creating it would do, and the button that does it. */
function renderMissing(parent: HTMLElement, notes: DailyNotes, ctx: NotesPageContext, plan: DailyPlan): void {
  const body = card(parent, formatDateLong(plan.iso), undefined, plan.problem ? 'red' : undefined)
  body.createDiv({ cls: 'pmc-note-path', text: `${t('notes.willCreate')} ${plan.path}` })

  if (plan.problem || !plan.source || !plan.result) {
    body.createDiv({
      cls: 'pmc-empty',
      text: plan.problem === 'no-template' ? t('notes.noTemplate') : t('notes.noSource')
    })
    return
  }
  const back = daysBetween(plan.source.iso, plan.iso)
  if (back > 0) {
    body.createDiv({
      cls: 'pmc-note-from',
      text: `${t('notes.cameFrom')} ${plan.source.iso} (${back} ${back === 1 ? t('notes.dayBack') : t('notes.daysBack')})`
    })
  }
  const list = body.createDiv('pmc-report')
  for (const line of plan.result.report) {
    list.createDiv({ cls: 'pmc-report-line' + (line.startsWith('    ') ? ' is-item' : ''), text: line.trim() })
  }
  if (plan.result.unsorted.length) {
    body.createDiv({
      cls: 'pmc-note-hint',
      text: `${t('notes.unsorted')} ${plan.result.unsorted[0].subsection}. ${t('notes.moveThem')}`
    })
  }
  const create = body.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: t('notes.create') })
  create.addEventListener(
    'click',
    safeAsync(async () => {
      create.disabled = true
      try {
        const { file } = await notes.apply(plan.iso)
        new Notice(t('notes.created', { path: file.path }))
      } catch {
        new Notice(t('notes.failed'))
      }
      ctx.setDate(plan.iso)
    })
  )
}
