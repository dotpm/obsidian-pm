import { setIcon } from 'obsidian'
import type PMPlugin from '#main'
import { formatDateShort, projectProgress, t, today, type ProjectListItem } from '@dotpm/core'
import type { ScopeSpec, TaskRef } from '#store'
import { bindOpen, safeAsync } from '@dotpm/ui'

export interface PageActions {
  /** A scope's task page. `inTab` is a middle click: a new Obsidian tab. */
  open: (spec: ScopeSpec, inTab?: boolean) => Promise<void>
  /** A project's overview page. */
  openOverview: (path: string, inTab?: boolean) => Promise<void>
  newProject: () => void
  /** A task's page in the shell, or its own tab on a middle click. */
  openTask: (path: string, inTab?: boolean) => void
}

/** The Back button of a page header. */
export function backButton(parent: HTMLElement, onClick: () => void): void {
  const back = parent.createEl('button', { cls: 'pmc-back' })
  setIcon(back.createSpan('pmc-back-icon'), 'arrow-left')
  back.createSpan({ text: t('shell.back') })
  back.addEventListener('click', onClick)
}

export function pageHeader(
  parent: HTMLElement,
  eyebrow: string,
  title: string,
  subtitle?: string,
  onBack?: () => void
): { actions: HTMLElement; text: HTMLElement; title: HTMLElement } {
  const header = parent.createDiv('pmc-page-header')
  const text = header.createDiv('pmc-page-text')
  if (onBack) backButton(text, onBack)
  text.createDiv({ cls: 'pmc-eyebrow', text: eyebrow })
  const titleEl = text.createDiv({ cls: 'pmc-title', text: title })
  if (subtitle) text.createDiv({ cls: 'pmc-subtitle', text: subtitle })
  return { actions: header.createDiv('pmc-page-actions'), text, title: titleEl }
}

/** A link on the right of a card's header. One that goes somewhere gets an arrow; an action, such as "+ Contact", does not. */
export interface CardLink {
  text: string
  onClick: () => void
  action?: boolean
}

/** A titled card, the unit Home is built from. Plain unless a tone marks a problem or a warning. */
export function card(
  parent: HTMLElement,
  label: string,
  link?: CardLink | CardLink[],
  tone?: 'red' | 'amber'
): HTMLElement {
  const el = parent.createDiv('pmc-card' + (tone ? ` pmc-tone-${tone}` : ''))
  const head = el.createDiv('pmc-card-head')
  head.createSpan({ cls: 'pmc-card-label', text: label })
  const links = link ? [link].flat() : []
  if (links.length) {
    const right = head.createDiv('pmc-card-links')
    for (const item of links) {
      const a = right.createEl('a', { cls: 'pmc-card-link', text: item.action ? item.text : `${item.text} →` })
      a.addEventListener('click', item.onClick)
    }
  }
  return el.createDiv('pmc-card-body')
}

export function progressBar(parent: HTMLElement, done: number, total: number, overdue: number): void {
  const pct = total ? Math.round((done / total) * 100) : 0
  const bar = parent.createDiv('pmc-progress')
  const fill = bar.createDiv({
    cls: 'pmc-progress-fill' + (pct === 100 ? ' is-done' : overdue > 0 ? ' is-late' : '')
  })
  fill.style.width = `${pct}%`
}

export function projectCard(
  parent: HTMLElement,
  item: ProjectListItem,
  onOpen: (inTab: boolean) => Promise<void>
): HTMLElement {
  const el = parent.createDiv('pmc-project-card')
  bindOpen(el, safeAsync(onOpen))
  const top = el.createDiv('pmc-project-top')
  top.createSpan({ cls: 'pmc-project-title', text: item.title })
  const pct = item.total ? Math.round((item.done / item.total) * 100) : 0
  top.createSpan({ cls: 'pmc-project-pct' + (pct === 100 ? ' is-done' : ''), text: `${pct}%` })
  progressBar(el, item.done, item.total, item.overdue)
  const meta = el.createDiv('pmc-project-meta')
  meta.createSpan({ text: `${item.done}/${item.total} ${t('shell.tasks')}` })
  if (item.overdue > 0) meta.createSpan({ cls: 'pmc-late', text: `${item.overdue} ${t('shell.overdue')}` })
  if (item.latestDue) meta.createSpan({ text: `${t('shell.due')} ${formatDateShort(item.latestDue)}` })
  return el
}

export function progressLabel(item: ProjectListItem): 'active' | 'done' | 'new' {
  const progress = projectProgress(item)
  return progress === 'complete' ? 'done' : progress === 'in-progress' ? 'active' : 'new'
}

/** Open tasks due by `days` from now, overdue first. Archived and complete tasks stay out. */
export function dueTasks(plugin: PMPlugin, days: number): TaskRef[] {
  const { index } = plugin
  const limit = today().add({ days }).toString()
  const complete = new Map<string, Set<string>>()
  const done = (task: TaskRef): boolean => {
    const path = task.projectPath
    if (!path) return false
    let statuses = complete.get(path)
    if (!statuses) {
      const ref = index.projectRef(path)
      statuses = ref ? index.completeStatuses(ref) : new Set()
      complete.set(path, statuses)
    }
    return statuses.has(task.status)
  }
  return index
    .allTaskRefs()
    .filter((task) => task.due && task.due <= limit && !task.archived && !done(task))
    .sort((a, b) => a.due.localeCompare(b.due))
}
