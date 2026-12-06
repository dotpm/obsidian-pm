import { type Component, debounce, type Scope, setIcon } from 'obsidian'
import type PMPlugin from '#main'
import {
  asText,
  hasStatusRole,
  isTerminalStatus,
  type StatusRule,
  t,
  TASK_TYPE_SPECS,
  Temporal,
  today
} from '@dotpm/core'
import { bindOpen, safeAsync } from '@dotpm/ui'
import type { TaskEditor } from '#modals/TaskEditor'
import { mountTaskEditor } from '../taskEditorPage'
import { openTaskModal } from '#ui/ModalFactory'
import { pageHeader } from './shared'

export interface CalendarContext {
  /** Owns the index subscription, and is unloaded when the shell moves on. */
  component: Component
  alive: () => boolean
  /** A task's page; `inTab` is a middle click. */
  openTask: (path: string, inTab: boolean) => void
  /** Where the editor under the grid registers its keys. */
  scope: Scope
}

interface Entry {
  path: string
  title: string
  date: string
  time: string
  milestone: boolean
  color: string
  project: string
  done: boolean
  cancelled: boolean
}

/** The month shown last, so coming back to the calendar lands where you were. */
const MONTH_KEY = 'dotxpm-calendar-month'

/**
 * A month as a grid of weeks, Monday first, with the meetings and milestones on their days.
 * Tasks are left out: this is for what happens when, not for what is due.
 */
export function renderCalendarPage(parent: HTMLElement, plugin: PMPlugin, ctx: CalendarContext): void {
  const { app } = plugin
  const now = today().toString()
  const saved: unknown = app.loadLocalStorage(MONTH_KEY)
  let month = typeof saved === 'string' && /^\d{4}-\d{2}$/.test(saved) ? saved : now.slice(0, 7)

  const { actions, title } = pageHeader(parent, t('shell.work'), '')
  const nav = (label: string, icon: string | null, step: number | null): void => {
    const button = actions.createEl('button', { cls: 'pmc-btn', attr: { 'aria-label': label } })
    if (icon) setIcon(button, icon)
    else button.setText(label)
    button.addEventListener('click', () => {
      month = step === null ? now.slice(0, 7) : shiftMonth(month, step)
      app.saveLocalStorage(MONTH_KEY, month)
      draw()
    })
  }
  // A new meeting or milestone: pick its project, then fill it in, dated today to start with.
  const add = (label: string, type: 'meeting' | 'milestone'): void => {
    actions.createEl('button', { cls: 'pmc-btn', text: `+ ${label}` }).addEventListener('click', () => {
      plugin.pickProject((project) => {
        openTaskModal(plugin, project, { defaults: { type, due: today().toString() }, onSave: () => {} })
      }, false)
    })
  }
  add(t('people.meeting.add'), 'meeting')
  add(t('calendar.milestone'), 'milestone')
  nav(t('calendar.previous'), 'chevron-left', -1)
  nav(t('calendar.today'), null, null)
  nav(t('calendar.next'), 'chevron-right', 1)

  const body = parent.createDiv('pmc-page-body')
  const grid = body.createDiv('pmc-cal')
  const detail = body.createDiv('pmc-cal-detail pm-te-view pm-te-surface')
  detail.hidden = true
  let selected: string | null = null
  let editor: TaskEditor | null = null

  /** Closes the editor under the grid. Leaving it saves it, as closing a task does anywhere. */
  const closeDetail = (): void => {
    const open = editor
    editor = null
    open?.handleClose()
    detail.empty()
    detail.hidden = true
    selected = null
    markSelected()
  }
  ctx.component.register(() => editor?.handleClose())

  const markSelected = (): void => {
    for (const el of Array.from(grid.querySelectorAll<HTMLElement>('.pmc-cal-entry'))) {
      el.toggleClass('is-selected', el.dataset.path === selected)
    }
  }

  /** Shows the entry's task under the grid, in the editor every task page uses. */
  const select = safeAsync(async (path: string) => {
    if (selected === path) return
    closeDetail()
    selected = path
    markSelected()
    detail.hidden = false
    const still = (): boolean => selected === path && ctx.alive()
    const host = {
      close: closeDetail,
      scope: ctx.scope,
      pages: { openTaskPage: (p: string) => ctx.openTask(p, false) }
    }
    editor = await mountTaskEditor(plugin, path, detail, host, still)
    if (still()) detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  })

  const draw = (): void => {
    const first = Temporal.PlainYearMonth.from(month).toPlainDate({ day: 1 })
    title.setText(first.toLocaleString(undefined, { month: 'long', year: 'numeric' }))
    // From the Monday on or before the 1st to the Sunday on or after the month's last day.
    const start = first.subtract({ days: first.dayOfWeek - 1 })
    const last = first.with({ day: first.daysInMonth })
    const end = last.add({ days: 7 - last.dayOfWeek })
    const byDay = entriesByDay(plugin, start.toString(), end.toString())

    grid.empty()
    for (let i = 0; i < 7; i++) {
      grid.createDiv({
        cls: 'pmc-cal-weekday',
        text: start.add({ days: i }).toLocaleString(undefined, { weekday: 'short' })
      })
    }
    for (let day = start; Temporal.PlainDate.compare(day, end) <= 0; day = day.add({ days: 1 })) {
      const date = day.toString()
      const cell = grid.createDiv('pmc-cal-day')
      cell.toggleClass('is-other-month', day.month !== first.month)
      cell.toggleClass('is-today', date === now)
      cell.createDiv({ cls: 'pmc-cal-date', text: String(day.day) })
      for (const entry of byDay.get(date) ?? []) renderEntry(cell, entry, ctx, select)
    }
    markSelected()
  }

  draw()
  // A pull or a save can change many notes at once; one redraw covers them.
  const redraw = debounce(() => ctx.alive() && draw(), 150, true)
  ctx.component.register(plugin.index.onChange(redraw))
}

function shiftMonth(month: string, step: number): string {
  return Temporal.PlainYearMonth.from(month).add({ months: step }).toString()
}

/** Meetings on their date and milestones on theirs, between `from` and `to`, each day in time order. */
function entriesByDay(plugin: PMPlugin, from: string, to: string): Map<string, Entry[]> {
  const { vault, metadataCache } = plugin.app
  const { index } = plugin
  const byDay = new Map<string, Entry[]>()
  const rulesByProject = new Map<string, StatusRule[]>()
  for (const ref of index.allTaskRefs()) {
    const { type } = ref
    if (ref.archived || !TASK_TYPE_SPECS[type].onCalendar) continue
    const date = ref.due || (type === 'milestone' ? ref.start : '')
    if (!date || date < from || date > to) continue
    // Only a meeting on screen has its note read, for its time.
    const file = type === 'meeting' ? vault.getFileByPath(ref.path) : null
    const fm = file ? metadataCache.getFileCache(file)?.frontmatter : undefined
    const project = ref.projectPath ? index.projectRef(ref.projectPath) : null
    let rules = ref.projectPath ? rulesByProject.get(ref.projectPath) : undefined
    if (project && !rules) {
      rules = index.statusesOf(project)
      rulesByProject.set(project.path, rules)
    }
    const statuses = rules ?? plugin.settings.statuses
    const entry: Entry = {
      path: ref.path,
      title: ref.title,
      date,
      time: type === 'meeting' ? asText(fm?.tijd) : '',
      milestone: type === 'milestone',
      color: project?.color ?? '',
      project: project?.title ?? '',
      done: isTerminalStatus(ref.status, statuses),
      cancelled: hasStatusRole(ref.status, statuses, 'cancelled')
    }
    const list = byDay.get(date)
    if (list) list.push(entry)
    else byDay.set(date, [entry])
  }
  // Milestones and untimed meetings first, then by time, then by title.
  for (const list of byDay.values()) {
    list.sort((a, b) => (a.time || '').localeCompare(b.time || '') || a.title.localeCompare(b.title))
  }
  return byDay
}

/** One meeting or milestone in its day. A click shows it under the grid; a middle click opens a tab. */
function renderEntry(cell: HTMLElement, entry: Entry, ctx: CalendarContext, select: (path: string) => void): void {
  const el = cell.createDiv(`pmc-cal-entry${entry.cancelled ? ' is-cancelled' : ''}`)
  el.dataset.path = entry.path
  if (entry.color) el.style.setProperty('--pmc-cal-color', entry.color)
  el.setAttr('aria-label', entry.project ? `${entry.title} · ${entry.project}` : entry.title)
  setIcon(el.createSpan('pmc-cal-icon'), entry.milestone ? 'diamond' : entry.done ? 'circle-check' : 'calendar-days')
  if (entry.time) el.createSpan({ cls: 'pmc-cal-time', text: entry.time })
  el.createSpan({ cls: 'pmc-cal-title', text: entry.title })
  bindOpen(el, (inTab) => (inTab ? ctx.openTask(entry.path, true) : select(entry.path)))
}
