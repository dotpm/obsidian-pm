import { setIcon } from 'obsidian'
import type PMPlugin from '#main'
import { formatDateShort, parseLog, t, today } from '@dotpm/core'
import { bindOpen, makeInlineEdit, renderStatusBadge, safeAsync } from '@dotpm/ui'
import type { LinkedTask, Mention } from '../../../../people/PeopleIndex'
import { loadTask } from '#store'
import { card, type CardLink } from '../shared'
import type { PeopleActions } from './common'

const SHOWN = 8

interface Row {
  date: string
  late?: boolean
  icon: string
  title: string
  meta: string
  /** `inTab` is a middle click. */
  open: (inTab: boolean) => void
  /** A task whose status and due date can be changed right in the row. */
  task?: LinkedTask
}

/** What a click on a row leaves alone: the parts edited in place. */
const IN_PLACE = '.pmc-row-status, .pmc-row-time.is-editable, .pm-inline-edit'

function rows(parent: HTMLElement, plugin: PMPlugin, items: Row[]): void {
  for (const item of items) {
    const row = parent.createDiv('pmc-row')
    const at = item.task?.time ? ` ${item.task.time}` : ''
    const time = row.createSpan({
      cls: `pmc-row-time${item.late ? ' is-late' : ''}`,
      text: item.date ? formatDateShort(item.date) + at : '—'
    })
    setIcon(row.createSpan('pmc-row-icon'), item.icon)
    const text = row.createDiv('pmc-row-text')
    text.createDiv({ cls: 'pmc-row-title', text: item.title })
    if (item.meta) text.createDiv({ cls: 'pmc-row-meta', text: item.meta })
    if (item.task) editable(row, time, plugin, item.task)
    bindOpen(row, item.open, IN_PLACE)
  }
}

/**
 * The date, a meeting's or a task's due date, becomes an input on a click, and the status
 * shows as a badge that changes it. Saved through the store, so its rules apply, and the
 * card redraws when the index sees the change.
 */
function editable(row: HTMLElement, time: HTMLElement, plugin: PMPlugin, task: LinkedTask): void {
  const update = async (patch: { status?: string; due?: string }): Promise<void> => {
    const found = await loadTask(plugin, task.path)
    if (found) await plugin.store.updateTask(found.project, found.task.id, patch)
  }
  // A pulled meeting's date belongs to the calendar.
  if (task.pulled) {
    time.setAttr('title', t('people.fromCalendar'))
  } else {
    time.addClass('is-editable')
    time.addEventListener('click', () =>
      makeInlineEdit({
        container: row,
        display: time,
        inputType: 'date',
        value: task.due,
        onSave: (due) => update({ due })
      })
    )
  }
  // The badge draws from the index; the task itself is loaded only when it changes.
  const project = task.projectPath ? plugin.index.projectRef(task.projectPath) : null
  if (!project) return
  const slot = row.createDiv('pmc-row-status')
  renderStatusBadge(slot, task, plugin.index.paletteOf(project), (status) => safeAsync(() => update({ status }))())
}

/**
 * Open tasks and meetings still to come, soonest first; undated ones last. The header has
 * "+ Task", which runs `addTask`, and a link to the tasks of `project` when it is one.
 */
export function renderUpcoming(
  parent: HTMLElement,
  plugin: PMPlugin,
  actions: PeopleActions,
  tasks: LinkedTask[],
  project: string | null,
  addTask: () => void
): void {
  const now = today().toString()
  const open = tasks.filter((task) => task.upcoming)
  const late = open.some((task) => task.date && task.date < now)
  const links: CardLink[] = [{ text: `+ ${t('people.task.button')}`, onClick: addTask, action: true }]
  if (project && plugin.index.projectRef(project)) {
    links.push({ text: t('people.tasks'), onClick: () => actions.openTasks(project) })
  }
  const body = card(parent, `${t('people.upcoming')} — ${open.length}`, links, late ? 'red' : undefined)
  if (!open.length) {
    body.createDiv({ cls: 'pmc-empty', text: t('people.nothingPlanned') })
    return
  }
  rows(
    body,
    plugin,
    open.slice(0, SHOWN).map((task) => ({
      date: task.date,
      late: !!task.date && task.date < now,
      icon: task.meeting ? 'calendar-days' : 'square-check-big',
      title: task.title,
      meta: (task.projectPath && plugin.index.projectRef(task.projectPath)?.title) || '',
      open: (inTab) => actions.openTask(task.path, inTab),
      task
    }))
  )
}

/** What already happened, newest first: logged touches, past meetings, tasks done, daily notes naming them. */
export function renderActivity(
  parent: HTMLElement,
  plugin: PMPlugin,
  actions: PeopleActions,
  source: {
    /** Notes whose contact log counts, each with whose log it is when that is not obvious. */
    logs: { path: string; label?: string }[]
    tasks: LinkedTask[]
    mentions: Mention[]
  },
  alive: () => boolean,
  /** The client's or org's project, whose meetings the header links to. */
  project: string | null,
  /** "+ Meeting" in the header, when the page offers it. */
  addMeeting?: () => void
): void {
  const links: CardLink[] = []
  if (addMeeting) links.push({ text: `+ ${t('people.meeting.add')}`, onClick: addMeeting, action: true })
  if (project && plugin.index.projectRef(project)) {
    links.push({ text: t('people.meetings'), onClick: () => actions.openMeetings(project) })
  }
  const list = card(parent, t('people.activity'), links).createDiv()
  list.createDiv({ cls: 'pmc-empty', text: t('people.loading') })
  const now = today().toString()

  const items: Row[] = []
  for (const task of source.tasks) {
    const open = (inTab: boolean): void => actions.openTask(task.path, inTab)
    if (task.happened) {
      items.push({ date: task.date, icon: 'calendar-days', title: task.title, meta: t('people.kind.meeting'), open })
    } else if (!task.meeting && task.done && task.completed) {
      items.push({
        date: task.completed,
        icon: 'circle-check-big',
        title: task.title,
        meta: t('people.kind.done'),
        open
      })
    }
  }
  for (const mention of source.mentions) {
    if (mention.date > now) continue
    items.push({
      date: mention.date,
      icon: 'notebook-pen',
      title: t('people.kind.mentioned'),
      meta: '',
      open: () => actions.openNote(mention.path)
    })
  }

  void (async () => {
    const logs = await Promise.all(
      source.logs.map(async (log) => {
        const file = plugin.app.vault.getFileByPath(log.path)
        return { log, entries: file ? parseLog(await plugin.app.vault.cachedRead(file)) : [] }
      })
    )
    for (const { log, entries } of logs) {
      for (const entry of entries) {
        items.push({
          date: entry.date,
          icon: 'message-circle',
          title: entry.summary,
          meta: [log.label, entry.channel, entry.who].filter(Boolean).join(' · '),
          open: () => actions.openNote(log.path)
        })
      }
    }
    if (!alive()) return
    list.empty()
    if (!items.length) {
      list.createDiv({ cls: 'pmc-empty', text: t('people.noActivity') })
      return
    }
    items.sort((a, b) => b.date.localeCompare(a.date))
    rows(list, plugin, items.slice(0, 15))
  })()
}
