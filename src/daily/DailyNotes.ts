import { normalizePath, type TFile } from 'obsidian'
import type PMPlugin from '#main'
import { type CarryResult, carryTodos, dailyNotePath, latestDailyBefore, missingDailyDates } from '@dotpm/core'

export interface DailyPlan {
  iso: string
  path: string
  /** The note's text when it exists, which the preview merges into. */
  existing: string | null
  source: { iso: string; path: string } | null
  /** What carrying would write. Null when it cannot run, with the reason in `problem`. */
  result: CarryResult | null
  problem: 'no-source' | 'no-template' | null
  /** Whether writing would change the note. */
  changes: boolean
}

export interface DailyWrite {
  iso: string
  file: TFile
  created: boolean
  report: string[]
}

/** A longer gap than this is offered as a button, not written without asking. */
export const MAX_AUTO_SYNC_DAYS = 31

/** One sync at a time, so a page drawn twice in a row does not write each note twice. */
let running: Promise<DailyWrite[]> | null = null

/**
 * Daily notes with the open to-dos carried over from the latest earlier note. The rules
 * live in `carryTodos`; this reads the vault, shows what they would do, and writes it.
 */
export class DailyNotes {
  constructor(private plugin: PMPlugin) {}

  private get vault() {
    return this.plugin.app.vault
  }

  get folder(): string {
    return normalizePath(this.plugin.settings.dailyNotesFolder.trim() || 'Daily Notes')
  }

  private get templatePath(): string {
    return normalizePath(this.plugin.settings.dailyNoteTemplate.trim())
  }

  private paths(): string[] {
    return this.vault.getMarkdownFiles().map((file) => file.path)
  }

  pathFor(iso: string): string {
    return dailyNotePath(this.folder, iso)
  }

  file(iso: string): TFile | null {
    return this.vault.getFileByPath(this.pathFor(iso))
  }

  /** The newest daily notes first. */
  recent(limit: number): { iso: string; path: string }[] {
    const prefix = `${this.folder}/`
    return this.paths()
      .filter((path) => path.startsWith(prefix) && path.endsWith('.md'))
      .map((path) => ({ path, iso: path.slice(path.lastIndexOf('/') + 1, -3) }))
      .filter((note) => /^\d{4}-\d{2}-\d{2}$/.test(note.iso))
      .sort((a, b) => b.iso.localeCompare(a.iso))
      .slice(0, limit)
  }

  /** The days after the newest note, up to `until`, that have no note. Nothing without a first note. */
  missing(until: string): string[] {
    const latest = this.recent(1)[0]
    return latest ? missingDailyDates(latest.iso, until) : []
  }

  /** What carrying the to-dos into the note for `iso` would do. Writes nothing. */
  async plan(iso: string): Promise<DailyPlan> {
    const path = this.pathFor(iso)
    const file = this.vault.getFileByPath(path)
    const existing = file ? await this.vault.read(file) : null
    const source = latestDailyBefore(this.folder, this.paths(), iso)
    const base = { iso, path, existing, source, result: null, changes: false }
    if (!source) return { ...base, problem: 'no-source' }
    const templateFile = this.vault.getFileByPath(this.templatePath)
    // An existing note can still be filled in without its template, as the skill does.
    if (!templateFile && existing === null) return { ...base, problem: 'no-template' }
    const template = templateFile ? await this.vault.read(templateFile) : ''
    const sourceFile = this.vault.getFileByPath(source.path)
    const previous = sourceFile ? await this.vault.read(sourceFile) : ''
    const result = carryTodos({ existing, template, previous }, source.iso)
    return { ...base, result, problem: null, changes: existing === null || result.text !== existing }
  }

  /** Creates the note, or carries the to-dos into the one that exists. */
  async apply(iso: string): Promise<DailyWrite> {
    const plan = await this.plan(iso)
    if (!plan.result || !plan.source) throw new Error(plan.problem ?? 'cannot carry')
    const existing = this.vault.getFileByPath(plan.path)
    if (existing) {
      // Read again inside the write, so what someone typed since the preview is merged, not lost.
      const { source } = plan
      const sourceFile = this.vault.getFileByPath(source.path)
      const templateFile = this.vault.getFileByPath(this.templatePath)
      const [template, previous] = await Promise.all([
        templateFile ? this.vault.read(templateFile) : Promise.resolve(''),
        sourceFile ? this.vault.read(sourceFile) : Promise.resolve('')
      ])
      let report: string[] = plan.result.report
      await this.vault.process(existing, (data) => {
        const result = carryTodos({ existing: data, template, previous }, source.iso)
        report = result.report
        return result.text
      })
      return { iso, file: existing, created: false, report }
    }
    await this.ensureFolder(plan.path.slice(0, plan.path.lastIndexOf('/')))
    const file = await this.vault.create(plan.path, plan.result.text)
    return { iso, file, created: true, report: plan.result.report }
  }

  /**
   * Writes a note for every day after the newest one, up to `until`, oldest first, so
   * each carries from the day before it. Never touches a note that has content already
   * beyond merging, and does nothing when no day is missing.
   */
  sync(until: string): Promise<DailyWrite[]> {
    if (running) return running
    const run = async (): Promise<DailyWrite[]> => {
      // Yield first, so `running` is set before the finally below can clear it.
      await Promise.resolve()
      try {
        const written: DailyWrite[] = []
        for (const iso of this.missing(until)) written.push(await this.apply(iso))
        return written
      } finally {
        running = null
      }
    }
    running = run()
    return running
  }

  private async ensureFolder(folder: string): Promise<void> {
    let built = ''
    for (const part of folder.split('/')) {
      built = built ? `${built}/${part}` : part
      if (!this.vault.getFolderByPath(built)) await this.vault.createFolder(built)
    }
  }
}
