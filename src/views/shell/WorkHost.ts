import { Scope } from 'obsidian'
import type PMPlugin from '#main'
import {
  type GanttGranularity,
  type GroupState,
  type NonWorkingDays,
  type SortRule,
  type TaskQuery,
  type ViewFields,
  type ViewMode,
  makeDefaultFilter,
  makeDefaultGroup,
  makeDefaultSort
} from '@dotpm/core'
import { ProjectScope, resolveScopePaths, type ScopeSpec } from '#store'
import { clampZoom } from '@dotpm/ui'
import type { SubView } from '../SubView'
import { TableView } from '../table/TableView'
import { GanttView } from '../gantt/GanttView'
import { KanbanView } from '../KanbanView'

/**
 * Draws one scope of tasks as a table, timeline or board inside any element.
 *
 * ProjectView does the same inside its own tab and carries the full toolbar. This is the
 * lean version the shell mounts in its content pane. It reads the filter, sort and fields
 * a scope was last left with, so the two surfaces agree, but it does not write them back.
 */
export class WorkHost {
  private scope: ProjectScope | null = null
  private subview: SubView | null = null
  private pending: Promise<void> | null = null
  private query: TaskQuery = { filter: makeDefaultFilter(), text: '' }
  private sort: SortRule[] = makeDefaultSort()
  private group: GroupState = makeDefaultGroup()
  private fields: ViewFields = {}
  private granularity: GanttGranularity
  private nonWorkingDays: NonWorkingDays = {}
  private zoom = 100

  constructor(
    private container: HTMLElement,
    private plugin: PMPlugin,
    private keyScope: Scope
  ) {
    this.granularity = plugin.settings.ganttGranularity
    this.fields = structuredClone(plugin.settings.defaultFields)
  }

  get projectScope(): ProjectScope | null {
    return this.scope
  }

  /** The mode the scope asks to open in, once it has loaded. */
  get defaultMode(): ViewMode {
    return this.scope?.config.defaultView ?? this.plugin.settings.defaultView
  }

  /** Loads the scope. Resolves false when nothing in the vault matches it. */
  async load(spec: ScopeSpec): Promise<boolean> {
    const paths = resolveScopePaths(spec, this.plugin.index)
    const projects = await this.plugin.store.loadProjects(paths)
    this.scope = new ProjectScope(spec, projects, this.plugin.store)
    if (!this.scope.primary) return false
    this.restoreState()
    this.zoom = clampZoom(Number(this.plugin.app.loadLocalStorage(this.zoomKey())) || 100)
    return true
  }

  render(mode: ViewMode): void {
    const scope = this.scope
    this.subview?.destroy?.()
    this.subview = null
    this.container.empty()
    if (!scope?.primary) return
    const refresh = (): Promise<void> => this.refresh()

    switch (mode) {
      case 'table':
        this.subview = new TableView(
          this.container,
          scope,
          this.plugin,
          refresh,
          this.query,
          this.sort,
          () => undefined,
          this.keyScope,
          this.fields,
          () => undefined
        )
        break
      case 'gantt':
        this.subview = new GanttView(
          this.container,
          scope,
          this.plugin,
          refresh,
          this.query,
          this.granularity,
          this.keyScope,
          this.fields,
          this.zoom,
          this.nonWorkingDays,
          (zoom) => {
            this.zoom = zoom
            this.plugin.app.saveLocalStorage(this.zoomKey(), zoom === 100 ? null : zoom)
          }
        )
        break
      case 'kanban':
        this.subview = new KanbanView(
          this.container,
          scope,
          this.plugin,
          refresh,
          this.query,
          this.sort,
          this.group,
          this.fields,
          () => undefined
        )
        break
    }
    this.container.toggleClass('pm-content--kanban', mode === 'kanban')
    this.subview?.render()
  }

  /** Redraws from the projects in memory. Coalesced, so one mutation paints once. */
  refresh(): Promise<void> {
    if (this.pending) return this.pending
    this.pending = new Promise((resolve) => {
      window.setTimeout(() => {
        this.pending = null
        if (this.subview?.refresh) this.subview.refresh()
        else this.subview?.render()
        resolve()
      }, 0)
    })
    return this.pending
  }

  /** The store keeps one instance per file, so a change only needs the DOM to catch up. */
  invalidate(): void {
    this.scope?.invalidate()
  }

  destroy(): void {
    this.subview?.destroy?.()
    this.subview = null
    this.scope = null
  }

  private restoreState(): void {
    const saved = this.scope ? this.plugin.settings.projectFilters[this.scope.key] : undefined
    if (!saved) return
    this.query.filter = structuredClone(saved.filter)
    this.sort = structuredClone(saved.sort)
    this.group = structuredClone(saved.group)
    this.fields = structuredClone(saved.fields)
    this.granularity = saved.ganttGranularity
    this.nonWorkingDays = structuredClone(saved.nonWorkingDays)
  }

  private zoomKey(): string {
    return `dotpm-timeline-zoom:${this.scope?.key ?? ''}`
  }
}
