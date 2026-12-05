import { setIcon } from 'obsidian'
import type PMPlugin from '#main'
import { formatDateShort, parseLog, t, today } from '@dotpm/core'
import type { LinkedTask, Mention } from '../../../../people/PeopleIndex'
import { card } from '../shared'
import type { PeopleActions } from './common'

const SHOWN = 8

interface Row {
  date: string
  late?: boolean
  icon: string
  title: string
  meta: string
  open: () => void
}

function rows(parent: HTMLElement, items: Row[]): void {
  for (const item of items) {
    const row = parent.createDiv('pmc-row')
    row.createSpan({
      cls: `pmc-row-time${item.late ? ' is-late' : ''}`,
      text: item.date ? formatDateShort(item.date) : '—'
    })
    setIcon(row.createSpan('pmc-row-icon'), item.icon)
    const text = row.createDiv('pmc-row-text')
    text.createDiv({ cls: 'pmc-row-title', text: item.title })
    if (item.meta) text.createDiv({ cls: 'pmc-row-meta', text: item.meta })
    row.addEventListener('click', item.open)
  }
}

/** Open tasks and meetings still to come, soonest first; undated ones last. */
export function renderUpcoming(
  parent: HTMLElement,
  plugin: PMPlugin,
  actions: PeopleActions,
  tasks: LinkedTask[]
): void {
  const now = today().toString()
  const open = tasks.filter((task) => task.upcoming)
  const late = open.some((task) => task.date && task.date < now)
  const body = card(parent, `${t('people.upcoming')} — ${open.length}`, undefined, late ? 'red' : undefined)
  if (!open.length) {
    body.createDiv({ cls: 'pmc-empty', text: t('people.nothingPlanned') })
    return
  }
  rows(
    body,
    open.slice(0, SHOWN).map((task) => ({
      date: task.date,
      late: !!task.date && task.date < now,
      icon: task.meeting ? 'calendar-days' : 'square-check-big',
      title: task.title,
      meta: (task.projectPath && plugin.index.projectRef(task.projectPath)?.title) || '',
      open: () => actions.openTask(task.path)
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
  alive: () => boolean
): void {
  const list = card(parent, t('people.activity')).createDiv()
  list.createDiv({ cls: 'pmc-empty', text: t('people.loading') })
  const now = today().toString()

  const items: Row[] = []
  for (const task of source.tasks) {
    const open = (): void => actions.openTask(task.path)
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
    rows(list, items.slice(0, 15))
  })()
}
