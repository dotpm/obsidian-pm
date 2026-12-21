import { ItemView, Menu, Scope, WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import {
  type ProjectGroupBy,
  type ProjectListField,
  type ProjectListItem,
  type ProjectListView,
  type ProjectProgress,
  type ProjectSortKey,
  allProjectItems,
  arrangeProjects,
  countProjectFilters,
  isProjectQueryActive,
  makeDefaultProjectList,
  PROJECT_LIST_FIELDS,
  projectProgress,
  projectTagCounts,
  sameValue,
  t,
  tidyProjectFields,
  tn
} from '@dotpm/core'
import {
  EmptyState,
  openProjectFieldsPopover,
  openProjectFilterPopover,
  SavedViews,
  type SavedViewsHost,
  renderOptionRow,
  renderProjectFieldsPanel,
  renderProjectFilterPanel,
  renderBreadcrumb,
  safeAsync,
  searchControl,
  showMenuBelow,
  sortControl,
  ViewHeader,
  type HeaderControl,
  type ProjectFieldsProps,
  type ProjectFilterProps,
  type SortPopoverProps,
  type SortField,
  summarizeSort
} from '@dotpm/ui'
import { openProjectCreate } from '#ui/ModalFactory'
import { projectListItems, renderProjectTable, type ProjectListContext } from './ProjectListRenderer'

export const PM_DASHBOARD_VIEW_TYPE = 'pm-dashboard'

const sortFields = (): SortField<ProjectSortKey>[] => [
  { id: 'title', label: t('columns.project') },
  { id: 'progress', label: t('columns.progress') },
  { id: 'due', label: t('columns.due') }
]

const groupLabel = (group: ProjectGroupBy): string =>
  ({ none: t('header.groupNone'), folder: t('header.groupFolder'), tag: t('header.groupTag') })[group]

export class DashboardView extends ItemView {
  private plugin: PMPlugin
  private headerEl!: HTMLElement
  private bodyEl!: HTMLElement
  private header: ViewHeader | null = null
  private reloadDebounceTimer: number | null = null
  /** Search text lives as long as this view and is never saved. */
  private text = ''
  private collapsedGroups = new Set<string>()
  private readonly views: SavedViews<ProjectListView>
  private items: ProjectListItem[] = []
  private shown = 0

  constructor(leaf: WorkspaceLeaf, plugin: PMPlugin) {
    super(leaf)
    this.plugin = plugin
    this.navigation = false
    this.scope = new Scope(this.app.scope)
    this.views = new SavedViews(this.savedViewsHost())
    this.scope.register(['Mod'], 's', () => this.views.saveKey())
  }

  getViewType(): string {
    return PM_DASHBOARD_VIEW_TYPE
  }
  getDisplayText(): string {
    return t('dashboard.title')
  }
  getIcon(): string {
    return 'chart-gantt'
  }

  private get state() {
    return this.plugin.settings.projectList
  }

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    const root = this.contentEl
    root.empty()
    root.addClass('pm-root')
    this.headerEl = root.createDiv('pm-vh-mount')
    this.bodyEl = root.createDiv('pm-content pm-project-list-container')
    // An untouched list opens with the starred view.
    const starred = this.plugin.settings.projectListViews.find((view) => view.isDefault)
    if (starred && !this.state.activeViewId && sameValue(this.state, makeDefaultProjectList())) {
      this.applyView(starred)
      void this.plugin.saveSettings()
    }
    this.render()
    this.register(this.plugin.index.onChange(() => this.scheduleRender()))
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    if (this.reloadDebounceTimer !== null) {
      window.clearTimeout(this.reloadDebounceTimer)
      this.reloadDebounceTimer = null
    }
    this.header?.destroy()
    this.header = null
    return Promise.resolve()
  }

  /** The index reports projects appearing, disappearing and changing their counts, wherever they live. */
  private scheduleRender(): void {
    if (this.reloadDebounceTimer !== null) window.clearTimeout(this.reloadDebounceTimer)
    this.reloadDebounceTimer = window.setTimeout(() => {
      this.reloadDebounceTimer = null
      this.renderList()
    }, 300)
  }

  render(): void {
    this.renderHeader()
    this.renderList()
  }

  private renderHeader(): void {
    this.header?.destroy()
    const header = new ViewHeader(this.headerEl)
    this.header = header
    renderBreadcrumb(header.context, {
      icon: 'library',
      ancestors: [],
      title: t('dashboard.title'),
      foldLabel: t('header.parentProjects')
    })
    this.views.mountSlot(header.view)
    header.setControls(this.headerControls(), {
      clear: {
        label: t('filter.clearAll'),
        canClear: () => countProjectFilters(this.state.filter) > 0,
        onClear: () => {
          this.state.filter = {}
          this.changed()
        }
      },
      doneLabel: () => tn('header.showProjects', this.shown)
    })
    header.setAction({ icon: 'plus', label: t('header.newProject'), run: () => openProjectCreate(this.plugin) })
  }

  private headerControls(): HeaderControl[] {
    const filters = (): number => countProjectFilters(this.state.filter)
    const showArchived = (): boolean => this.plugin.settings.showArchivedProjects
    const search = searchControl(() => this.text, {
      label: t('header.search'),
      placeholder: t('header.search'),
      clearLabel: t('common.clear'),
      onChange: (value) => {
        this.text = value
        this.renderList()
      }
    })
    const sort = sortControl(
      () => summarizeSort(sortFields(), this.state.sort),
      (changed) => this.sortProps(changed)
    )
    return [
      search,
      {
        slot: 'query',
        icon: 'list-filter',
        label: t('header.filter'),
        state: () => (filters() ? String(filters()) : ''),
        open: (anchor) => openProjectFilterPopover(anchor, this.filterProps()),
        chip: (button) =>
          button
            .setIcon('list-filter')
            .setLabel(t('header.filter'))
            .setBadge(filters())
            .setActive(filters() > 0),
        sheet: {
          badge: filters,
          render: (parent, changed) =>
            renderProjectFilterPanel(parent, { ...this.filterProps(changed), showClear: false })
        }
      },
      {
        slot: 'query',
        icon: 'archive',
        label: t('common.archived'),
        state: () => (showArchived() ? t('filter.included') : ''),
        hidden: () => {
          const { index } = this.plugin
          return !showArchived() && index.projectRefs(true).length === index.projectRefs().length
        },
        open: () => this.toggleArchived(),
        chip: (button) => button.setLabel(t('common.archived')).setActive(showArchived()),
        more: (menu) =>
          menu.addItem((item) =>
            item
              .setTitle(t('common.archived'))
              .setIcon('archive')
              .setChecked(showArchived())
              .onClick(() => this.toggleArchived())
          )
      },
      sort,
      {
        slot: 'query',
        icon: 'group',
        label: t('header.groupBy'),
        state: () => groupLabel(this.state.group),
        open: (anchor) => this.openGroupMenu(anchor),
        chip: (button) => {
          const grouped = this.state.group !== 'none'
          button
            .setIcon('group')
            .setLabel(grouped ? groupLabel(this.state.group) : t('header.group'))
            .setActive(grouped)
        },
        sheet: { render: (parent, changed) => this.renderGroupOptions(parent, changed) }
      },
      {
        slot: 'query',
        icon: 'columns-3',
        label: t('header.fields'),
        state: () => this.hiddenFieldsLabel(),
        open: (anchor) => openProjectFieldsPopover(anchor, this.fieldsProps()),
        chip: (button) =>
          button
            .setIcon('columns-3')
            .setLabel(t('header.fields'))
            .setDetail(this.hiddenFieldsLabel())
            .setActive(this.state.fields !== undefined),
        sheet: { render: (parent, changed) => renderProjectFieldsPanel(parent, this.fieldsProps(changed)) }
      }
    ]
  }

  private shownFields(): ProjectListField[] {
    return this.state.fields ?? [...PROJECT_LIST_FIELDS]
  }

  private setFields(fields: ProjectListField[] | undefined): void {
    const tidy = tidyProjectFields(fields)
    if (tidy) this.state.fields = tidy
    else delete this.state.fields
  }

  private fieldsProps(after?: () => void): ProjectFieldsProps {
    return {
      shown: this.shownFields(),
      onChange: (shown) => {
        this.setFields(shown)
        this.changed()
        after?.()
      }
    }
  }

  private filterProps(after?: () => void): ProjectFilterProps {
    const all = allProjectItems(this.items)
    const progress: Record<ProjectProgress, number> = { 'not-started': 0, 'in-progress': 0, complete: 0 }
    for (const item of all) progress[projectProgress(item)]++
    return {
      filter: this.state.filter,
      progress,
      tags: projectTagCounts(this.items),
      onChange: () => {
        this.changed()
        after?.()
      }
    }
  }

  private toggleArchived(): void {
    safeAsync(async () => {
      this.plugin.settings.showArchivedProjects = !this.plugin.settings.showArchivedProjects
      await this.plugin.saveSettings()
      this.renderList()
    })()
  }

  private sortProps(after?: () => void): SortPopoverProps<ProjectSortKey> {
    const sorted = (): void => {
      this.changed()
      after?.()
    }
    return {
      fields: sortFields(),
      sort: this.state.sort,
      onChange: sorted,
      onReset: () => {
        const { sort } = this.state
        sort.splice(0, sort.length, ...structuredClone(this.views.active()?.sort ?? []))
        sorted()
      }
    }
  }

  private renderGroupOptions(parent: HTMLElement, changed: () => void): void {
    parent.empty()
    const list = parent.createDiv('pm-pop-list')
    for (const option of ['none', 'folder', 'tag'] as const) {
      renderOptionRow(list, {
        label: groupLabel(option),
        selected: this.state.group === option,
        onPick: () => {
          this.state.group = option
          this.changed()
          this.renderGroupOptions(parent, changed)
          changed()
        }
      })
    }
  }

  private openGroupMenu(anchor: HTMLElement): void {
    const menu = new Menu()
    for (const option of ['none', 'folder', 'tag'] as const) {
      menu.addItem((item) =>
        item
          .setTitle(groupLabel(option))
          .setChecked(this.state.group === option)
          .onClick(() => {
            this.state.group = option
            this.changed()
          })
      )
    }
    showMenuBelow(menu, anchor)
  }

  /** The list changed shape: redraw it and keep the change. */
  private changed(): void {
    this.renderList()
    void this.plugin.saveSettings()
  }

  private renderList(): void {
    const { plugin } = this
    this.items = projectListItems(plugin)
    const { groups, shown, total } = arrangeProjects(this.items, this.state, this.text, (path) =>
      plugin.isProjectCollapsed(path)
    )
    this.shown = shown
    this.syncHeader(shown, total)
    this.bodyEl.empty()

    if (total === 0) {
      this.renderNothing()
      return
    }
    if (!groups.length) {
      new EmptyState(this.bodyEl)
        .setIcon('search-x')
        .setTitle(t('list.noMatch'))
        .setAction(t('filter.clearAllFilters'), () => {
          this.state.filter = {}
          this.text = ''
          this.renderHeader()
          this.changed()
        })
      return
    }
    const ctx: ProjectListContext = {
      plugin,
      contentEl: this.bodyEl,
      fields: this.shownFields(),
      openProject: (path) => plugin.router.openProjectLink(path),
      redraw: () => this.renderList()
    }
    renderProjectTable(ctx, groups, this.state.group, this.collapsedGroups)
  }

  private renderNothing(): void {
    const { index } = this.plugin
    const state = new EmptyState(this.bodyEl).setIcon('folder-kanban')
    if (!index.ready) {
      state.setTitle(t('list.looking'))
      return
    }
    if (index.projectRefs(true).length) {
      state.setTitle(t('list.allArchived')).setBody(t('list.allArchivedBody'))
      return
    }
    state
      .setTitle(t('list.empty'))
      .setBody(t('list.emptyBody'))
      .setAction(t('header.newProject'), () => openProjectCreate(this.plugin))
  }

  private syncHeader(shown: number, total: number): void {
    const active = isProjectQueryActive(this.state.filter, this.text)
    this.views.sync(active ? t('header.shownOf', { shown, total }) : tn('count.projects', total))
    const filters = countProjectFilters(this.state.filter)
    this.header?.tune.setBadge(filters).setActive(isProjectQueryActive(this.state.filter, this.text))
    this.header?.sync()
  }

  /** "2 hidden" while columns are hidden, or nothing. */
  private hiddenFieldsLabel(): string {
    const hidden = PROJECT_LIST_FIELDS.length - this.shownFields().length
    return hidden ? tn('header.hiddenCount', hidden) : ''
  }

  private applyView(view: ProjectListView): void {
    this.state.filter = structuredClone(view.filter)
    this.state.sort = structuredClone(view.sort)
    this.state.group = view.group
    if (view.fields) this.setFields(view.fields)
    this.state.activeViewId = view.id
    this.plugin.settings.showArchivedProjects = view.showArchived
  }

  private savedViewsHost(): SavedViewsHost<ProjectListView> {
    return {
      builtInName: t('header.allProjects'),
      views: () => this.plugin.settings.projectListViews,
      activeId: () => this.state.activeViewId,
      setActiveId: (id) => {
        this.state.activeViewId = id
      },
      persist: async (views) => {
        this.plugin.settings.projectListViews = views
        await this.plugin.saveSettings()
        this.renderList()
      },
      snapshot: (id, name) => ({
        id,
        name,
        filter: structuredClone(this.state.filter),
        sort: structuredClone(this.state.sort),
        group: this.state.group,
        fields: this.shownFields(),
        showArchived: this.plugin.settings.showArchivedProjects
      }),
      show: (view) => {
        if (view) {
          this.applyView(view)
        } else {
          this.plugin.settings.projectList = makeDefaultProjectList()
          this.plugin.settings.showArchivedProjects = false
        }
        this.text = ''
        this.renderHeader()
        this.changed()
      },
      changes: (view) => {
        const changes: string[] = []
        if (!sameValue(view.filter, this.state.filter)) changes.push(t('header.changedFilter'))
        if (!sameValue(view.sort, this.state.sort)) changes.push(t('header.changedSort'))
        if (view.group !== this.state.group) changes.push(t('header.changedGroup'))
        if (view.fields && !sameValue(view.fields, this.shownFields())) changes.push(t('header.changedFields'))
        if (view.showArchived !== this.plugin.settings.showArchivedProjects) {
          changes.push(t('header.changedArchived'))
        }
        return changes
      },
      canSave: () => !sameValue({ ...this.state, activeViewId: null }, makeDefaultProjectList()),
      storageNote: () => t('header.storedInSettings')
    }
  }
}
