import { ButtonComponent, Menu, Component, ItemView, MarkdownRenderer, WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { addTabPageItems, refreshTabTitle } from '#ui/tab'
import {
  type Project,
  type ResolvedProjectConfig,
  type Task,
  collectAllTags,
  flattenTasks,
  totalLoggedHours,
  Temporal,
  formatDateLong,
  parsePlainDate,
  today,
  dateUrgency,
  dedupePeople,
  isTerminalStatus,
  t,
  tn
} from '@dotpm/core'
import { personKeyer, type ProjectRef } from '#store'
import {
  bindOpen,
  safeAsync,
  Avatar,
  Chip,
  EmptyState,
  ProgressBar,
  renderPropRow,
  renderDueChip,
  renderMetricStrip,
  type MetricStat,
  renderMilestoneTimeline,
  type MilestonePoint,
  renderTagChip,
  renderTimeChip,
  renderGlyph
} from '@dotpm/ui'
import { linkedRefs } from './linkedRefs'

export const PM_PROJECT_OVERVIEW_VIEW_TYPE = 'dotxpm-project-overview'

export interface ProjectOverviewState {
  filePath?: string
  [key: string]: unknown
}

const MAX_TAGS = 8

interface Rollup {
  total: number
  done: number
  overdue: number
  logged: number
  estimate: number
  latestDue: string
}

/** Where the overview's links lead. The tab view and the workspace shell each answer differently. */
export interface OverviewNav {
  /** A project's overview: breadcrumbs and the parent link. `inTab` is a middle click: a new Obsidian tab. */
  overview: (path: string, inTab: boolean) => Promise<void>
  /** A sub-project row. */
  openChild: (path: string, inTab: boolean) => Promise<void>
  tasks: (path: string, inTab: boolean) => Promise<void>
  edit: (path: string) => Promise<void>
  note: (path: string) => Promise<void>
}

/** The overview page of one project, drawn into any element. The tab view and the shell both host it. */
export class ProjectOverviewPanel {
  project: Project | null = null
  private description = new Component()
  private container: HTMLElement
  /** Parent and sub-projects as last drawn, so an unrelated index change doesn't repaint. */
  private treeSignature = ''
  private unsubscribe: (() => void)[] = []

  constructor(
    private plugin: PMPlugin,
    parent: HTMLElement,
    private nav: OverviewNav,
    private onTitleChange?: () => void
  ) {
    this.container = parent.createDiv('pm-overview')
    this.unsubscribe.push(
      this.plugin.store.onProjectChanged((path) => {
        if (path !== this.project?.filePath) return
        this.onTitleChange?.()
        this.render()
      }),
      this.plugin.index.onNoteColorChange(() => this.render()),
      this.plugin.index.onChange(() => {
        if (this.project && this.treeSignature !== this.signTree(this.project)) this.render()
      })
    )
  }

  destroy(): void {
    for (const stop of this.unsubscribe) stop()
    this.unsubscribe = []
    this.description.unload()
    this.container.remove()
  }

  async load(path: string | undefined): Promise<void> {
    this.project = path ? await this.plugin.store.loadProjectByPath(path) : null
    this.onTitleChange?.()
    if (!this.project) {
      this.renderMissing()
      return
    }
    this.render()
  }

  private renderMissing(): void {
    this.container.empty()
    new EmptyState(this.container).setIcon('📋').setTitle(t('project.missingTitle')).setBody(t('project.missingBody'))
  }

  render(): void {
    const project = this.project
    if (!project) return
    this.container.empty()
    this.treeSignature = this.signTree(project)

    const config = this.plugin.store.configFor(project)
    const tasks = flattenTasks(project.tasks)
      .map((entry) => entry.task)
      .filter((task) => !task.archived)
    const rollup = summarize(tasks, config)

    this.renderBreadcrumbs(project)
    this.renderArchivedBanner(project)
    this.renderHeader(project, rollup)
    const grid = this.container.createDiv('pm-overview-grid')
    const main = grid.createDiv('pm-overview-main')
    const side = grid.createDiv('pm-overview-side')

    this.renderMetrics(main, project, rollup)
    this.renderDescription(main, project)
    this.renderMilestones(main, tasks, config)
    this.renderSubProjects(main, project)
    this.renderProperties(side, project, tasks, rollup)
  }

  private signTree(project: Project): string {
    const parent = this.plugin.index.parentOf(project.filePath)?.path ?? ''
    const archived = this.plugin.index.isArchived(project.filePath) ? 'archived' : ''
    return `${parent}|${archived}|${this.children(project)
      .map((child) => child.path)
      .join(',')}`
  }

  /** An archived project shows its sub-projects, which are archived with it; a live one shows the live ones. */
  private children(project: Project): ProjectRef[] {
    const archived = this.plugin.index.isArchived(project.filePath)
    return this.plugin.index.childRefs(project.filePath, archived || this.plugin.settings.showArchivedProjects)
  }

  private renderArchivedBanner(project: Project): void {
    if (!this.plugin.index.isArchived(project.filePath)) return
    const banner = this.container.createDiv('pm-overview-banner')
    const ancestor = this.plugin.index.ancestorRefs(project.filePath).find((ref) => ref.archived)
    banner.createSpan({
      text:
        project.archived || !ancestor
          ? t('overview.archivedBanner')
          : t('overview.archivedWithBanner', { title: ancestor.title })
    })
    if (project.archived) {
      new ButtonComponent(banner)
        .setButtonText(t('common.unarchive'))
        .onClick(safeAsync(() => this.plugin.setProjectArchived(project.filePath, false)))
    }
  }

  private renderHeader(project: Project, rollup: Rollup): void {
    const header = this.container.createDiv('pm-overview-header')
    const tile = header.createDiv({ cls: 'pm-overview-icon' })
    tile.style.setProperty('--pm-overview-tint', project.color)
    renderGlyph(tile, { icon: project.icon, color: project.color })

    const identity = header.createDiv('pm-overview-identity')
    identity.createDiv({ cls: 'pm-overview-title', text: project.title })
    const children = this.children(project).length
    const bits = [tn('overview.tasksDone', rollup.total, { done: rollup.done })]
    if (children) bits.push(tn('overview.subProjects', children))
    if (project.teamMembers.length) bits.push(tn('overview.members', project.teamMembers.length))
    identity.createDiv({ cls: 'pm-overview-subline', text: bits.join(' · ') })

    if (!this.plugin.index.isArchived(project.filePath)) {
      new ButtonComponent(header)
        .setButtonText(t('common.archive'))
        .setTooltip(t('overview.archiveTooltip'))
        .onClick(safeAsync(() => this.plugin.setProjectArchived(project.filePath, true)))
    }
    new ButtonComponent(header)
      .setButtonText(t('project.edit'))
      .onClick(safeAsync(() => this.nav.edit(project.filePath)))
    new ButtonComponent(header)
      .setButtonText(t('project.openAsNote'))
      .onClick(safeAsync(() => this.nav.note(project.filePath)))
    const tasks = new ButtonComponent(header).setButtonText(t('project.openTasks')).setCta()
    bindOpen(
      tasks.buttonEl,
      safeAsync((inTab: boolean) => this.nav.tasks(project.filePath, inTab))
    )
  }

  private section(parent: HTMLElement, title: string, note = ''): HTMLElement {
    const section = parent.createDiv('pm-overview-section')
    const head = section.createDiv('pm-overview-section-head')
    head.createSpan({ cls: 'pm-section-label', text: title })
    if (note) head.createSpan({ cls: 'pm-overview-note', text: note })
    return section
  }

  private renderBreadcrumbs(project: Project): void {
    const chain: ProjectRef[] = []
    for (let ref = this.plugin.index.parentOf(project.filePath); ref; ref = this.plugin.index.parentOf(ref.path)) {
      chain.unshift(ref)
    }
    if (chain.length === 0) return
    const bar = this.container.createDiv('pm-overview-crumbs')
    for (const crumb of chain) {
      const link = bar.createSpan({ cls: 'pm-overview-crumb', text: crumb.title })
      bindOpen(
        link,
        safeAsync((inTab: boolean) => this.nav.overview(crumb.path, inTab))
      )
      bar.createSpan({ cls: 'pm-overview-crumb-sep', text: '/' })
    }
    bar.createSpan({ text: project.title })
  }

  private renderMetrics(parent: HTMLElement, project: Project, rollup: Rollup): void {
    const percent = rollup.total ? (rollup.done / rollup.total) * 100 : 0
    const stats: MetricStat[] = [
      {
        label: t('overview.progress'),
        value: `${Math.round(percent)}%`,
        sub: tn('overview.ofTasks', rollup.total),
        extra: (el) => {
          new ProgressBar(el).setSize('sm').setValue(percent).setColor(project.color)
        }
      },
      {
        label: t('overview.tasks'),
        value: t('overview.doneOfTotal', { done: rollup.done, total: rollup.total }),
        sub: t('overview.done')
      },
      {
        label: t('overview.overdue'),
        value: String(rollup.overdue),
        sub: t('overview.pastDue'),
        alert: rollup.overdue > 0
      },
      {
        label: t('overview.time'),
        value: rollup.logged || rollup.estimate ? '' : '—',
        sub: t('overview.loggedEstimate'),
        extra: (el) => {
          renderTimeChip(el, rollup.logged, rollup.estimate)
        }
      }
    ]
    renderMetricStrip(parent, stats)
  }

  private renderDescription(parent: HTMLElement, project: Project): void {
    const section = this.section(parent, t('common.description'))
    const body = section.createDiv('pm-overview-description')
    void this.hydrateDescription(project, body)
  }

  private async hydrateDescription(project: Project, host: HTMLElement): Promise<void> {
    await this.plugin.store.loadProjectBody(project)
    if (!host.isConnected) return
    host.empty()
    if (!project.description.trim()) {
      host.createDiv({ cls: 'pm-overview-muted', text: t('overview.noDescription') })
      return
    }
    this.description.unload()
    this.description = new Component()
    this.description.load()
    await MarkdownRenderer.render(this.plugin.app, project.description, host, project.filePath, this.description)
  }

  private renderMilestones(parent: HTMLElement, tasks: Task[], config: ResolvedProjectConfig): void {
    const dated: { task: Task; date: Temporal.PlainDate }[] = []
    for (const task of tasks) {
      if (task.type !== 'milestone') continue
      const date = parsePlainDate(task.due)
      if (date) dated.push({ task, date })
    }
    dated.sort((a, b) => Temporal.PlainDate.compare(a.date, b.date))

    const done = dated.filter((entry) => isTerminalStatus(entry.task.status, config.statuses)).length
    const note = dated.length ? t('overview.milestonesDone', { done, total: dated.length }) : ''
    const section = this.section(parent, t('overview.milestones'), note)
    if (dated.length === 0) {
      section.createDiv({ cls: 'pm-overview-muted', text: t('overview.noMilestones') })
      return
    }

    const now = today()
    const first = dated[0].date
    const last = dated[dated.length - 1].date
    const lo = Temporal.PlainDate.compare(now, first) < 0 ? now : first
    const hi = Temporal.PlainDate.compare(now, last) > 0 ? now : last
    const span = Math.max(lo.until(hi, { largestUnit: 'day' }).days, 1)
    const pad = Math.max(Math.round(span * 0.06), 1)
    const start = lo.subtract({ days: pad })
    const total = span + pad * 2
    const posOf = (date: Temporal.PlainDate): number =>
      Math.round((start.until(date, { largestUnit: 'day' }).days / total) * 1000) / 10

    let nextTaken = false
    const points: MilestonePoint[] = dated.map((entry) => {
      let state: MilestonePoint['state'] = 'plan'
      if (isTerminalStatus(entry.task.status, config.statuses)) {
        state = 'done'
      } else if (!nextTaken) {
        state = 'next'
        nextTaken = true
      }
      return { name: entry.task.title, dateLabel: formatDateLong(entry.task.due), pos: posOf(entry.date), state }
    })
    renderMilestoneTimeline(section, points, posOf(now))
  }

  private renderSubProjects(parent: HTMLElement, project: Project): void {
    const children = this.children(project)
    if (children.length === 0) return
    const section = this.section(parent, t('overview.subProjectsHeading'))
    for (const child of children) {
      const { total, done } = this.plugin.index.rollupCounts(child)
      const row = section.createDiv('pm-overview-child')
      renderGlyph(row.createSpan({ cls: 'pm-overview-child-icon' }), { icon: child.icon, color: child.color })
      row.createSpan({ cls: 'pm-overview-child-title', text: child.title })
      if (this.plugin.index.isArchived(child.path)) {
        new Chip(row).setLabel(t('common.archived')).setVariant('outline').setSize('sm')
      }
      new ProgressBar(row)
        .setSize('sm')
        .setValue(total ? (done / total) * 100 : 0)
        .setColor(child.color)
        .setShowLabel(true)
      row.createSpan({ cls: 'pm-overview-child-count', text: `${done}/${total}` })
      bindOpen(
        row,
        safeAsync((inTab: boolean) => this.nav.openChild(child.path, inTab))
      )
    }
  }

  private renderProperties(parent: HTMLElement, project: Project, tasks: Task[], rollup: Rollup): void {
    const section = this.section(parent, t('overview.properties'))
    const list = section.createDiv('pm-overview-props')
    const prop = (label: string, empty: boolean, emptyText: string, fill: (value: HTMLElement) => void): void => {
      renderPropRow(list, label, () => {
        const value = createDiv('pm-prop-value')
        if (empty) value.createSpan({ cls: 'pm-overview-muted', text: emptyText })
        else fill(value)
        return value
      })
    }

    const people = (value: HTMLElement, values: string[]): void => {
      for (const person of linkedRefs(this.plugin.app, values, project.filePath)) {
        const holder = value.createSpan({ cls: 'pm-overview-member' })
        const avatar = new Avatar(holder).setColor(person.color).setName(person.name).setSize('sm')
        if (person.unresolved) avatar.setUnresolved(true)
        if (person.onClick) avatar.onClick(person.onClick)
        holder.createSpan({ text: person.name })
      }
    }

    prop(t('project.members'), project.teamMembers.length === 0, t('overview.noMembers'), (value) => {
      people(value, project.teamMembers)
    })

    const tags = collectAllTags(project.tasks)
    prop(t('taskForm.tags'), tags.length === 0, t('overview.noTags'), (value) => {
      for (const tag of tags.slice(0, MAX_TAGS)) renderTagChip(value, tag, this.plugin.settings.showTagColors)
      if (tags.length > MAX_TAGS) {
        value.createSpan({ cls: 'pm-overview-muted', text: `+${tags.length - MAX_TAGS}` })
      }
    })

    prop(t('overview.latestDue'), !rollup.latestDue, t('overview.noDates'), (value) => {
      renderDueChip(value, formatDateLong(rollup.latestDue), dateUrgency(rollup.latestDue, rollup.overdue > 0))
    })

    prop(t('overview.time'), !rollup.logged && !rollup.estimate, t('overview.noEstimate'), (value) => {
      renderTimeChip(value, rollup.logged, rollup.estimate)
    })

    const parentRef = this.plugin.index.parentOf(project.filePath)
    prop(t('project.parent'), !parentRef, t('common.noParent'), (value) => {
      if (!parentRef) return
      const link = value.createSpan({ cls: 'pm-overview-crumb', text: parentRef.title })
      bindOpen(
        link,
        safeAsync((inTab: boolean) => this.nav.overview(parentRef.path, inTab))
      )
    })

    const assignees = dedupePeople(
      tasks.flatMap((task) => task.assignees).filter(Boolean),
      personKeyer(this.plugin.app)
    )
    prop(t('taskForm.assignees'), assignees.length === 0, t('overview.nobodyAssigned'), (value) => {
      people(value, assignees)
    })

    const customFields = this.plugin.store.configFor(project).customFields
    if (customFields.length === 0) return
    const fields = this.section(parent, t('settings.customFields.name'))
    const fieldList = fields.createDiv('pm-overview-props')
    for (const field of customFields) {
      renderPropRow(fieldList, field.name, () => {
        const value = createDiv('pm-prop-value')
        value.createSpan({ cls: 'pm-overview-muted', text: field.type })
        return value
      })
    }
  }
}

/** The overview as an Obsidian tab. */
export class ProjectOverviewView extends ItemView {
  plugin: PMPlugin
  private state: ProjectOverviewState = {}
  private panel: ProjectOverviewPanel | null = null

  constructor(leaf: WorkspaceLeaf, plugin: PMPlugin) {
    super(leaf)
    this.plugin = plugin
    this.navigation = false
  }

  getViewType(): string {
    return PM_PROJECT_OVERVIEW_VIEW_TYPE
  }
  getDisplayText(): string {
    return this.panel?.project?.title ?? t('common.project')
  }
  getIcon(): string {
    return 'gauge'
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    const project = this.panel?.project
    if (!project) return
    addTabPageItems(menu, this.plugin, this.leaf, project.filePath, ['tasks', 'edit', 'note'])
  }

  async setState(state: ProjectOverviewState, result: unknown): Promise<void> {
    const changed = state.filePath !== this.state.filePath
    this.state = state
    if (changed || !this.panel?.project) await this.panel?.load(state.filePath)
    await super.setState(state, result as import('obsidian').ViewStateResult)
  }

  getState(): ProjectOverviewState {
    return this.state
  }

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    this.contentEl.empty()
    this.contentEl.addClass('pm-root')
    const { router } = this.plugin
    this.panel = new ProjectOverviewPanel(
      this.plugin,
      this.contentEl,
      {
        overview: (path) => router.openProjectOverview(path),
        openChild: (path) => router.openProjectLink(path),
        tasks: (path, inTab) => router.openScope({ kind: 'project', path }, inTab ? undefined : this.leaf),
        edit: (path) => router.openProjectEdit(path, this.leaf),
        note: (path) => this.plugin.openAsMarkdown(path, this.leaf)
      },
      () => refreshTabTitle(this.leaf)
    )
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    this.panel?.destroy()
    this.panel = null
    this.contentEl.empty()
    return Promise.resolve()
  }
}

function summarize(tasks: Task[], config: ResolvedProjectConfig): Rollup {
  const now = today()
  const rollup: Rollup = { total: 0, done: 0, overdue: 0, logged: 0, estimate: 0, latestDue: '' }
  for (const task of tasks) {
    rollup.total++
    rollup.logged += totalLoggedHours(task)
    rollup.estimate += task.timeEstimate ?? 0
    const complete = isTerminalStatus(task.status, config.statuses)
    if (complete) rollup.done++
    const due = parsePlainDate(task.due)
    if (!due) continue
    if (task.due > rollup.latestDue) rollup.latestDue = task.due
    if (!complete && Temporal.PlainDate.compare(due, now) < 0) rollup.overdue++
  }
  rollup.logged = Math.round(rollup.logged * 10) / 10
  rollup.estimate = Math.round(rollup.estimate * 10) / 10
  return rollup
}
