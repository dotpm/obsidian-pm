import type PMPlugin from '#main'
import { formatDateLong, formatDateShort, projectProgress, t, today } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { projectListItems } from '../../ProjectListRenderer'
import { card, dueTasks, pageHeader, projectCard, type PageActions } from './shared'

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return t('shell.goodMorning')
  return hour < 18 ? t('shell.goodAfternoon') : t('shell.goodEvening')
}

export function renderHomePage(parent: HTMLElement, plugin: PMPlugin, actions: PageActions): void {
  const { actions: bar } = pageHeader(parent, t('shell.title'), greeting(), formatDateLong(today().toString()))
  const newProject = bar.createEl('button', { cls: 'pmc-btn', text: `+ ${t('common.project')}` })
  newProject.addEventListener('click', actions.newProject)

  const body = parent.createDiv('pmc-page-body pmc-home')
  const left = body.createDiv('pmc-col')
  const right = body.createDiv('pmc-col')
  const now = today().toString()

  // Attention: overdue and the coming week.
  const due = dueTasks(plugin, 7)
  const overdue = due.filter((task) => task.due < now).length
  const attention = card(
    left,
    `${t('shell.attention')} — ${due.length}${overdue ? ` · ${overdue} ${t('shell.overdue')}` : ''}`,
    undefined,
    overdue > 0 ? 'red' : undefined
  )
  if (due.length === 0) attention.createDiv({ cls: 'pmc-empty', text: t('shell.allClear') })
  for (const task of due.slice(0, 12)) {
    const row = attention.createDiv('pmc-row')
    row.createSpan({ cls: 'pmc-row-time' + (task.due < now ? ' is-late' : ''), text: formatDateShort(task.due) })
    const text = row.createDiv('pmc-row-text')
    text.createDiv({ cls: 'pmc-row-title', text: task.title })
    const project = task.projectPath ? plugin.index.projectRef(task.projectPath) : null
    if (project) text.createDiv({ cls: 'pmc-row-meta', text: project.title })
    row.addEventListener(
      'click',
      safeAsync(() => plugin.router.openTask({ filePath: task.path }))
    )
  }

  // Active projects: unfinished first, then by how late they are.
  const items = projectListItems(plugin)
    .filter((item) => projectProgress(item) !== 'complete')
    .sort((a, b) => b.overdue - a.overdue || (a.latestDue || '9').localeCompare(b.latestDue || '9'))
  const projects = card(right, `${t('shell.activeProjects')} — ${items.length}`, {
    text: t('shell.openProjects'),
    onClick: safeAsync(() => actions.open({ kind: 'vault' }))
  })
  if (items.length === 0) projects.createDiv({ cls: 'pmc-empty', text: t('shell.noProjects') })
  for (const item of items.slice(0, 6)) {
    projectCard(projects, item, (inTab) => actions.open({ kind: 'subtree', path: item.path }, inTab))
  }
}
