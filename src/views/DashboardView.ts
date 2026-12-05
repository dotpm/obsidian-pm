import { ItemView, Scope, type WorkspaceLeaf } from 'obsidian'
import type PMPlugin from '#main'
import { t } from '@dotpm/core'
import { ProjectListPanel } from './ProjectListPanel'

export const PM_DASHBOARD_VIEW_TYPE = 'dotxpm-dashboard'

/** The Projects tab: the project list in a tab of its own. The list itself is ProjectListPanel. */
export class DashboardView extends ItemView {
  private panel: ProjectListPanel | null = null

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: PMPlugin
  ) {
    super(leaf)
    this.navigation = false
    this.scope = new Scope(this.app.scope)
    this.scope.register(['Mod'], 's', () => this.panel?.handleSave() ?? true)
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

  onOpen(): Promise<void> {
    this.containerEl.addClass('pm-view')
    const root = this.contentEl
    root.empty()
    root.addClass('pm-root')
    const headerEl = root.createDiv('pm-vh-mount')
    const bodyEl = root.createDiv('pm-content pm-project-list-container')
    this.panel = new ProjectListPanel(this.plugin, headerEl, bodyEl, {
      openProject: (path) => this.plugin.router.openProjectLink(path)
    })
    this.panel.mount()
    return Promise.resolve()
  }

  /** A setting changed how the list is drawn. */
  render(): void {
    this.panel?.render()
  }

  onClose(): Promise<void> {
    this.panel?.destroy()
    this.panel = null
    return Promise.resolve()
  }
}
