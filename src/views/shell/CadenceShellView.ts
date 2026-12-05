import { Component, ItemView, Menu, Scope, setIcon, type ViewStateResult, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { type ViewMode, t, today } from '@dotpm/core'
import { scopeKey, type ScopeSpec } from '#store'
import { safeAsync, showMenuBelow } from '@dotpm/ui'
import { openProjectCreate, openTaskModal } from '#ui/ModalFactory'
import { WorkHost } from './WorkHost'
import { renderHomePage } from './pages/HomePage'
import { renderNotesPage } from './pages/NotesPage'
import { renderProjectsPage } from './pages/ProjectsPage'
import type { ProjectListPanel } from '../ProjectListPanel'

export const PM_SHELL_VIEW_TYPE = 'dotxpm-shell'

export type ShellPage = 'home' | 'notes' | 'projects' | 'work'

export interface ShellState extends Record<string, unknown> {
  page?: ShellPage
  scope?: ScopeSpec
  mode?: ViewMode
  /** The day the Notes page shows, as `YYYY-MM-DD`. Today when absent. */
  date?: string
}

interface NavItem {
  id: string
  label: string
  icon: string
  /** The page and scope this item opens. */
  go: { page: ShellPage; scope?: ScopeSpec; mode?: ViewMode }
}

const MODES: { mode: ViewMode; icon: string; label: () => string }[] = [
  { mode: 'table', icon: 'table', label: () => t('views.table') },
  { mode: 'gantt', icon: 'chart-gantt', label: () => t('views.gantt') },
  { mode: 'kanban', icon: 'kanban', label: () => t('views.kanban') }
]

/**
 * One tab for all of project management: a left rail, a page header, and a content pane
 * that swaps between Home, the project list, and the table, timeline and board over a
 * chosen scope. The pages are the ones dotpm already has, drawn inside a single shell
 * instead of one tab each.
 */
export class CadenceShellView extends ItemView {
  private page: ShellPage = 'home'
  private spec: ScopeSpec | null = null
  private mode: ViewMode | null = null
  private noteDate: string | null = null
  /** Owns what the current page registered, and is unloaded with it. */
  private pageComponent: Component | null = null
  private host: WorkHost | null = null
  private projectList: ProjectListPanel | null = null
  private keyScope: Scope
  private navEl!: HTMLElement
  private paneEl!: HTMLElement
  private renderToken = 0

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: PMPlugin
  ) {
    super(leaf)
    this.navigation = false
    this.keyScope = new Scope(this.app.scope)
    this.scope = this.keyScope
    // Saves the project list's open saved view. Anywhere else the key passes through.
    this.keyScope.register(['Mod'], 's', () => this.projectList?.handleSave() ?? true)
  }

  getViewType(): string {
    return PM_SHELL_VIEW_TYPE
  }
  getDisplayText(): string {
    return t('shell.title')
  }
  getIcon(): string {
    return 'layout-dashboard'
  }

  getState(): ShellState {
    return {
      page: this.page,
      scope: this.spec ?? undefined,
      mode: this.mode ?? undefined,
      date: this.noteDate ?? undefined
    }
  }

  async setState(state: ShellState, result: ViewStateResult): Promise<void> {
    this.page = state.page ?? 'home'
    this.spec = state.scope ?? null
    this.mode = state.mode ?? null
    this.noteDate = state.date ?? null
    await super.setState(state, result)
    await this.renderPage()
  }

  onOpen(): Promise<void> {
    const root = this.contentEl
    root.empty()
    root.addClass('pmc-root')
    this.containerEl.addClass('pm-view')

    const body = root.createDiv('pmc-body')
    this.navEl = body.createDiv('pmc-nav')
    this.paneEl = body.createDiv('pmc-content')

    const redraw = (): void => {
      this.renderNav()
      // Home is built from the index and follows it. The project list and the work views
      // watch the index themselves.
      if (this.page === 'home') void this.renderPage()
    }
    this.register(this.plugin.index.onChange(redraw))
    this.register(
      this.plugin.store.onProjectChanged(() => {
        this.host?.invalidate()
        if (this.page === 'work') void this.host?.refresh()
        else if (this.page === 'home') void this.renderPage()
      })
    )
    this.renderNav()
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    this.dropPageComponent()
    this.projectList?.destroy()
    this.projectList = null
    this.host?.destroy()
    this.host = null
    return Promise.resolve()
  }

  private dropPageComponent(): void {
    if (this.pageComponent) this.removeChild(this.pageComponent)
    this.pageComponent = null
  }

  /** Shows another day on the Notes page. */
  private async setNoteDate(iso: string): Promise<void> {
    this.noteDate = iso === today().toString() ? null : iso
    await this.leaf.setViewState({ type: PM_SHELL_VIEW_TYPE, state: this.getState() })
  }

  /** A setting changed how pages draw themselves. */
  redraw(): void {
    void this.renderPage()
  }

  /** Moves within this tab. */
  async go(page: ShellPage, scope?: ScopeSpec, mode?: ViewMode): Promise<void> {
    this.page = page
    this.spec = scope ?? null
    this.mode = mode ?? null
    this.noteDate = null
    await this.leaf.setViewState({ type: PM_SHELL_VIEW_TYPE, state: this.getState() })
  }

  private navItems(): { label: string | null; items: NavItem[] }[] {
    const roots = this.plugin.index.rootRefs(this.plugin.settings.showArchivedProjects)
    const groups: { label: string | null; items: NavItem[] }[] = [
      {
        label: null,
        items: [
          { id: 'home', label: t('shell.home'), icon: 'home', go: { page: 'home' } },
          { id: 'notes', label: t('shell.notes'), icon: 'notebook-pen', go: { page: 'notes' } }
        ]
      },
      {
        label: t('shell.work'),
        items: [
          { id: 'projects', label: t('shell.projects'), icon: 'folder-kanban', go: { page: 'projects' } },
          {
            id: 'all-table',
            label: t('shell.allTasks'),
            icon: 'list-checks',
            go: { page: 'work', scope: { kind: 'vault' }, mode: 'table' }
          },
          {
            id: 'all-gantt',
            label: t('views.gantt'),
            icon: 'chart-gantt',
            go: { page: 'work', scope: { kind: 'vault' }, mode: 'gantt' }
          },
          {
            id: 'all-kanban',
            label: t('views.kanban'),
            icon: 'kanban',
            go: { page: 'work', scope: { kind: 'vault' }, mode: 'kanban' }
          }
        ]
      },
      {
        label: t('shell.projects'),
        items: roots.map((ref) => ({
          id: `project:${ref.path}`,
          label: ref.title,
          icon: 'folder',
          go: { page: 'work' as const, scope: { kind: 'subtree' as const, path: ref.path } }
        }))
      }
    ]
    return groups.filter((group) => group.label === null || group.items.length > 0)
  }

  private isActive(item: NavItem): boolean {
    if (item.go.page !== this.page) return false
    if (this.page !== 'work') return true
    if (!this.spec || !item.go.scope) return false
    if (scopeKey(this.spec) !== scopeKey(item.go.scope)) return false
    // The vault entries differ by mode; a project entry stays lit under every mode.
    return item.go.scope.kind !== 'vault' || item.go.mode === this.currentMode()
  }

  private renderNav(): void {
    this.navEl.empty()
    for (const group of this.navItems()) {
      const section = this.navEl.createDiv('pmc-nav-group')
      if (group.label) section.createDiv({ cls: 'pmc-nav-head', text: group.label.toUpperCase() })
      const list = section.createDiv('pmc-nav-items')
      for (const item of group.items) {
        const row = list.createDiv({ cls: 'pmc-nav-item' + (this.isActive(item) ? ' is-active' : '') })
        setIcon(row.createSpan('pmc-nav-icon'), item.icon)
        row.createSpan({ cls: 'pmc-nav-label', text: item.label })
        row.addEventListener(
          'click',
          safeAsync(() => this.go(item.go.page, item.go.scope, item.go.mode))
        )
      }
    }
  }

  private currentMode(): ViewMode {
    return this.mode ?? this.host?.defaultMode ?? this.plugin.settings.defaultView
  }

  private async renderPage(): Promise<void> {
    if (!this.paneEl) return
    const token = ++this.renderToken
    this.dropPageComponent()
    this.projectList?.destroy()
    this.projectList = null
    this.host?.destroy()
    this.host = null
    this.paneEl.empty()
    this.renderNav()

    switch (this.page) {
      case 'home':
        renderHomePage(this.paneEl, this.plugin, {
          open: (spec) => this.go('work', spec),
          newProject: () => openProjectCreate(this.plugin)
        })
        break
      case 'notes': {
        const component = new Component()
        this.addChild(component)
        this.pageComponent = component
        renderNotesPage(this.paneEl, this.plugin, {
          iso: this.noteDate ?? today().toString(),
          component,
          alive: () => token === this.renderToken,
          setDate: (iso) => safeAsync(() => this.setNoteDate(iso))()
        })
        break
      }
      case 'projects':
        this.projectList = renderProjectsPage(this.paneEl, this.plugin, {
          open: (spec) => this.go('work', spec),
          newProject: () => openProjectCreate(this.plugin)
        })
        break
      case 'work':
        await this.renderWork(token)
        break
    }
  }

  private async renderWork(token: number): Promise<void> {
    const spec = this.spec ?? { kind: 'vault' as const }
    const header = this.paneEl.createDiv('pmc-page-header')
    const body = this.paneEl.createDiv('pmc-page-body pm-root')
    const host = new WorkHost(body, this.plugin, this.keyScope)
    const found = await host.load(spec)
    if (token !== this.renderToken) {
      host.destroy()
      return
    }
    if (!found) {
      header.createDiv({ cls: 'pmc-title', text: t('shell.nothingHere') })
      body.createDiv({ cls: 'pmc-empty', text: t('shell.nothingHereDetail') })
      return
    }
    this.host = host
    const mode = this.mode ?? host.defaultMode
    this.renderWorkHeader(header, spec, mode)
    this.renderNav()
    host.render(mode)
  }

  private renderWorkHeader(header: HTMLElement, spec: ScopeSpec, mode: ViewMode): void {
    const scope = this.host?.projectScope
    const primary = scope?.primary
    const text = header.createDiv('pmc-page-text')
    text.createDiv({
      cls: 'pmc-eyebrow',
      text: (spec.kind === 'vault' ? t('shell.workspace') : t('common.project')).toUpperCase()
    })
    text.createDiv({ cls: 'pmc-title', text: spec.kind === 'vault' ? t('shell.allTasks') : (scope?.label() ?? '') })

    const actions = header.createDiv('pmc-page-actions')
    const switcher = actions.createDiv('pmc-seg')
    for (const entry of MODES) {
      const button = switcher.createEl('button', { cls: 'pmc-seg-item' + (entry.mode === mode ? ' is-active' : '') })
      setIcon(button.createSpan('pmc-seg-icon'), entry.icon)
      button.createSpan({ text: entry.label() })
      button.addEventListener(
        'click',
        safeAsync(() => this.go('work', spec, entry.mode))
      )
    }

    if (primary && spec.kind !== 'vault') {
      const overview = actions.createEl('button', { cls: 'pmc-btn', text: t('project.openOverview') })
      overview.addEventListener(
        'click',
        safeAsync(() => this.plugin.router.openProjectOverview(primary.filePath))
      )
    }
    if (primary) {
      const add = actions.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: `+ ${t('task.add')}` })
      add.addEventListener('click', () => this.addTask(add))
    }
  }

  private addTask(anchor: HTMLElement): void {
    const scope = this.host?.projectScope
    if (!scope?.primary) return
    const open = (project: (typeof scope.projects)[number]): void => {
      openTaskModal(this.plugin, project, { onSave: () => this.host?.refresh() ?? Promise.resolve() })
    }
    if (!scope.isMulti) {
      open(scope.primary)
      return
    }
    const menu = new Menu()
    for (const project of scope.projects) {
      menu.addItem((item) =>
        item
          .setTitle(project.title)
          .setIcon('plus')
          .onClick(() => open(project))
      )
    }
    showMenuBelow(menu, anchor)
  }
}
