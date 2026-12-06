import { Component, ItemView, Scope, type ViewStateResult, type WorkspaceLeaf, setIcon } from 'obsidian'
import type PMPlugin from '#main'
import { type ViewMode, t, today } from '@dotpm/core'
import { scopeKey, type ScopeSpec } from '#store'
import { bindOpen, safeAsync } from '@dotpm/ui'
import { openProjectCreate } from '#ui/ModalFactory'
import { DetachedLeaf } from './detachedLeaf'
import { ProjectOverviewPanel } from '../ProjectOverviewView'
import { MODES, ProjectView, type ProjectViewHost } from '../ProjectView'
import { renderHomePage } from './pages/HomePage'
import { renderNotesPage } from './pages/NotesPage'
import { renderProjectsPage } from './pages/ProjectsPage'
import { backButton, pageHeader, type PageActions } from './pages/shared'
import { renderClientsPage } from './pages/people/ClientsPage'
import { renderContactsPage } from './pages/people/ContactsPage'
import { renderClientPage } from './pages/people/ClientPage'
import { renderContactPage } from './pages/people/ContactPage'
import { renderOrgPage } from './pages/people/OrgPage'
import { renderOrgsPage } from './pages/people/OrgsPage'
import type { PeopleActions } from './pages/people/common'
import type { ProjectListPanel } from '../ProjectListPanel'

export const PM_SHELL_VIEW_TYPE = 'dotxpm-shell'

export type ShellPage =
  | 'home'
  | 'notes'
  | 'projects'
  | 'work'
  | 'overview'
  | 'clients'
  | 'orgs'
  | 'contacts'
  | 'client'
  | 'org'
  | 'contact'

type PeoplePage = Extract<ShellPage, 'clients' | 'orgs' | 'contacts' | 'client' | 'org' | 'contact'>

export interface ShellState extends Record<string, unknown> {
  page?: ShellPage
  scope?: ScopeSpec
  /** The day the Notes page shows, as `YYYY-MM-DD`. Today when absent. */
  date?: string
  /** The note a client, org or contact page shows. */
  target?: string
}

interface NavItem {
  id: string
  label: string
  icon: string
  /** The page and scope this item opens. */
  go: { page: ShellPage; scope?: ScopeSpec; mode?: ViewMode }
  /** A detail page that keeps this item lit, such as a client under Clients. */
  also?: ShellPage
}

const MAX_BACK = 30

/**
 * One tab for all of project management: a left rail, a page header, and a content pane
 * that swaps between Home, the project list, and the table, timeline and board over a
 * chosen scope. The pages are the ones dotpm already has, drawn inside a single shell
 * instead of one tab each.
 */
export class CadenceShellView extends ItemView {
  private page: ShellPage = 'home'
  private spec: ScopeSpec | null = null
  private noteDate: string | null = null
  private target: string | null = null
  /** Where Back goes: the places this tab showed before, newest last. Not saved with the tab. */
  private backStack: { page: ShellPage; spec: ScopeSpec | null; target: string | null }[] = []
  /** Owns what the current page registered, and is unloaded with it. */
  private pageComponent: Component | null = null
  /** The task views over a scope: dotpm's own project view, hosted here in place of a tab. */
  private workView: ProjectView | null = null
  private overview: ProjectOverviewPanel | null = null
  private projectList: ProjectListPanel | null = null
  private keyScope: Scope
  private navEl!: HTMLElement
  private paneEl!: HTMLElement
  /** What the rail was last drawn from, so a redraw that changes nothing is skipped. */
  private navSignature = ''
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
    this.keyScope.register(['Mod'], 's', () => this.projectList?.handleSave() ?? this.workView?.handleSave() ?? true)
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
      date: this.noteDate ?? undefined,
      target: this.target ?? undefined
    }
  }

  async setState(state: ShellState, result: ViewStateResult): Promise<void> {
    this.page = state.page ?? 'home'
    this.spec = state.scope ?? null
    this.noteDate = state.date ?? null
    this.target = state.target ?? null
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

    // Home is built from the index and follows it. The project list and the work views
    // watch the index themselves.
    this.register(
      this.plugin.index.onChange(() => {
        if (this.page === 'home') void this.renderPage()
        else this.renderNav()
      })
    )
    this.register(
      this.plugin.store.onProjectChanged(() => {
        if (this.page === 'home') void this.renderPage()
      })
    )
    this.renderNav()
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    this.dropPage()
    return Promise.resolve()
  }

  /** Tears down whatever the current page built. */
  private dropPage(): void {
    if (this.pageComponent) this.removeChild(this.pageComponent)
    this.pageComponent = null
    this.projectList?.destroy()
    this.projectList = null
    this.overview?.destroy()
    this.overview = null
    const view = this.workView
    this.workView = null
    if (view) {
      void view.onClose()
      view.unload()
      view.containerEl.remove()
    }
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

  private async show(page: ShellPage, spec: ScopeSpec | null, target: string | null = null): Promise<void> {
    this.page = page
    this.spec = spec
    this.target = target
    this.noteDate = null
    await this.leaf.setViewState({ type: PM_SHELL_VIEW_TYPE, state: this.getState() })
  }

  /**
   * Moves within this tab. `mode` is the view a task page opens in, which the page then
   * remembers for that scope. Switching the view of the same scope is not a move Back undoes.
   */
  async go(page: ShellPage, where: { scope?: ScopeSpec; mode?: ViewMode; target?: string } = {}): Promise<void> {
    const { mode } = where
    const spec = where.scope ?? null
    const to = where.target ?? null
    const key = (p: ShellPage, s: ScopeSpec | null, path: string | null): string =>
      `${p}:${s ? scopeKey(s) : ''}:${path ?? ''}`
    if (key(page, spec, to) !== key(this.page, this.spec, this.target)) {
      this.backStack.push({ page: this.page, spec: this.spec, target: this.target })
      if (this.backStack.length > MAX_BACK) this.backStack.shift()
    }
    if (page === 'work' && spec && mode) this.app.saveLocalStorage(this.modeKey(spec), mode)
    await this.show(page, spec, to)
  }

  /** Opens a scope's task page here, or in a new Obsidian tab. */
  private openWork(spec: ScopeSpec, inTab = false): Promise<void> {
    return inTab ? this.plugin.router.openScope(spec) : this.go('work', { scope: spec })
  }

  private openOverviewHere(path: string, inTab = false): Promise<void> {
    return inTab
      ? this.plugin.router.openProjectOverview(path)
      : this.go('overview', { scope: { kind: 'project', path } })
  }

  private pageActions(): PageActions {
    return {
      open: (spec, inTab) => this.openWork(spec, inTab),
      openOverview: (path, inTab) => this.openOverviewHere(path, inTab),
      newProject: () => openProjectCreate(this.plugin)
    }
  }

  private modeKey(spec: ScopeSpec): string {
    return `dotxpm-view-mode:${scopeKey(spec)}`
  }

  /** The view a scope was last left in. */
  private rememberedMode(spec: ScopeSpec): ViewMode | null {
    const saved: unknown = this.app.loadLocalStorage(this.modeKey(spec))
    return MODES.find((mode) => mode === saved) ?? null
  }

  /** Returns to the place this tab showed before the current one. */
  private async goBack(): Promise<void> {
    const previous = this.backStack.pop()
    // Nothing before this page, such as after a reload: the project list is the way out.
    if (!previous) {
      await this.go('projects')
      return
    }
    await this.show(previous.page, previous.spec, previous.target)
  }

  /** What the People pages ask of this shell. A middle click opens the note in a tab. */
  private peopleActions(): PeopleActions {
    const run = (task: () => Promise<void>): void => safeAsync(task)()
    const open = (page: PeoplePage, path: string, inTab?: boolean): void =>
      run(() => (inTab ? this.plugin.openAsMarkdown(path) : this.go(page, { target: path })))
    return {
      openClient: (path, inTab) => open('client', path, inTab),
      openContact: (path, inTab) => open('contact', path, inTab),
      openOrg: (path, inTab) => open('org', path, inTab),
      openTasks: (path, inTab) => run(() => this.openWork({ kind: 'subtree', path }, inTab)),
      openNote: (path) => run(() => this.plugin.openAsMarkdown(path)),
      openTask: (path) => run(() => this.plugin.router.openTask({ filePath: path }))
    }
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
        label: t('shell.people'),
        items: [
          { id: 'clients', label: t('shell.clients'), icon: 'school', go: { page: 'clients' }, also: 'client' },
          { id: 'orgs', label: t('shell.orgs'), icon: 'building', go: { page: 'orgs' }, also: 'org' },
          { id: 'contacts', label: t('shell.contacts'), icon: 'contact', go: { page: 'contacts' }, also: 'contact' }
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
    if (item.also === this.page) return true
    if (item.go.page !== this.page) return false
    if (this.page !== 'work') return true
    if (!this.spec || !item.go.scope) return false
    if (scopeKey(this.spec) !== scopeKey(item.go.scope)) return false
    // The vault entries differ by mode; a project entry stays lit under every mode.
    return item.go.scope.kind !== 'vault' || item.go.mode === this.currentMode()
  }

  private renderNav(): void {
    const groups = this.navItems()
    const signature = groups
      .map((group) => group.items.map((item) => `${item.id}:${item.label}:${this.isActive(item)}`).join('|'))
      .join('||')
    if (signature === this.navSignature) return
    this.navSignature = signature

    this.navEl.empty()
    for (const group of groups) {
      const section = this.navEl.createDiv('pmc-nav-group')
      if (group.label) section.createDiv({ cls: 'pmc-nav-head', text: group.label.toUpperCase() })
      const list = section.createDiv('pmc-nav-items')
      for (const item of group.items) {
        const row = list.createDiv({ cls: 'pmc-nav-item' + (this.isActive(item) ? ' is-active' : '') })
        setIcon(row.createSpan('pmc-nav-icon'), item.icon)
        row.createSpan({ cls: 'pmc-nav-label', text: item.label })
        const { page, scope, mode } = item.go
        bindOpen(
          row,
          safeAsync(async (inTab: boolean) => {
            if (!inTab) await this.go(page, { scope, mode })
            // Only a project or the task views have a tab of their own to open.
            else if (page === 'work' && scope) await this.openWork(scope, true)
          })
        )
      }
    }
  }

  private currentMode(): ViewMode {
    return this.workView?.currentView ?? this.plugin.settings.defaultView
  }

  private async renderPage(): Promise<void> {
    if (!this.paneEl) return
    const token = ++this.renderToken
    this.dropPage()
    this.paneEl.empty()
    this.renderNav()

    switch (this.page) {
      case 'home':
        renderHomePage(this.paneEl, this.plugin, this.pageActions())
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
        this.projectList = renderProjectsPage(this.paneEl, this.plugin, this.pageActions())
        break
      case 'work':
        await this.renderWork(token)
        break
      case 'overview':
        await this.renderOverview()
        break
      case 'clients':
      case 'orgs':
      case 'contacts':
      case 'client':
      case 'org':
      case 'contact':
        this.renderPeople(this.page, token)
        break
    }
  }

  /** A People page, which follows the people index itself for as long as its component lives. */
  private renderPeople(page: PeoplePage, token: number): void {
    const component = new Component()
    this.addChild(component)
    this.pageComponent = component
    const ctx = {
      plugin: this.plugin,
      actions: this.peopleActions(),
      component,
      alive: () => token === this.renderToken
    }
    const path = this.target ?? ''
    if (page === 'clients') renderClientsPage(this.paneEl, ctx)
    else if (page === 'orgs') renderOrgsPage(this.paneEl, ctx)
    else if (page === 'contacts') renderContactsPage(this.paneEl, ctx)
    else if (page === 'client') renderClientPage(this.paneEl, ctx, path, this.back)
    else if (page === 'org') renderOrgPage(this.paneEl, ctx, path, this.back)
    else renderContactPage(this.paneEl, ctx, path, this.back)
  }

  private back = (): void => safeAsync(() => this.goBack())()

  /** A project's overview, drawn in this tab. Edit and Open as note still open their own tabs. */
  private async renderOverview(): Promise<void> {
    const path = this.spec?.kind === 'project' ? this.spec.path : undefined
    backButton(this.paneEl.createDiv('pmc-page-header').createDiv('pmc-page-text'), this.back)
    const body = this.paneEl.createDiv('pmc-page-body pm-root')
    this.overview = new ProjectOverviewPanel(this.plugin, body, {
      overview: (to, inTab) => this.openOverviewHere(to, inTab),
      openChild: (to, inTab) => this.openOverviewHere(to, inTab),
      tasks: (to, inTab) => this.openWork({ kind: 'project', path: to }, inTab),
      edit: (to) => this.plugin.router.openProjectEdit(to),
      note: (to) => this.plugin.openAsMarkdown(to)
    })
    await this.overview.load(path)
  }

  private async renderWork(token: number): Promise<void> {
    const spec = this.spec ?? { kind: 'vault' as const }
    // dotpm's own project view, bar and all, hosted in place of a tab. The shell adds the
    // Back button and the title above it.
    const { title } = pageHeader(
      this.paneEl,
      spec.kind === 'vault' ? t('shell.workspace') : t('common.project'),
      spec.kind === 'vault' ? t('shell.allTasks') : '',
      undefined,
      this.back
    )
    const body = this.paneEl.createDiv('pmc-page-body pm-root')
    const view = new ProjectView(new DetachedLeaf(this.app), this.plugin)
    view.host = this.workHost()
    view.load()
    body.appendChild(view.containerEl)
    // Set before loading, so a page change while it loads tears it down.
    this.workView = view
    await view.setState({ scope: spec }, { history: false })
    if (token !== this.renderToken) return
    if (spec.kind !== 'vault') title.setText(view.projectScope?.label() ?? t('shell.nothingHere'))
    this.renderNav()
  }

  /** What the hosted project view asks of this shell. */
  private workHost(): ProjectViewHost {
    return {
      goTo: (spec, newTab) => this.openWork(spec, newTab),
      openOverview: (path) => this.openOverviewHere(path),
      startMode: (spec) => this.rememberedMode(spec),
      modeChanged: (spec, mode) => {
        this.app.saveLocalStorage(this.modeKey(spec), mode)
        this.renderNav()
      }
    }
  }
}
