import type PMPlugin from '#main'
import { t } from '@dotpm/core'
import { ProjectListPanel } from '../../ProjectListPanel'
import { pageHeader, type PageActions } from './shared'

/**
 * The project list with nested sub-projects, as dotpm's Projects tab draws it. The panel
 * brings its own toolbar and watches the index itself, so the shell only has to host it.
 */
export function renderProjectsPage(parent: HTMLElement, plugin: PMPlugin, actions: PageActions): ProjectListPanel {
  const { actions: bar } = pageHeader(parent, t('shell.title'), t('shell.projects'))
  const add = bar.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: `+ ${t('common.project')}` })
  add.addEventListener('click', actions.newProject)

  const page = parent.createDiv('pmc-page-body pm-root')
  const headerEl = page.createDiv('pm-vh-mount')
  const bodyEl = page.createDiv('pm-content pm-project-list-container')
  const panel = new ProjectListPanel(plugin, headerEl, bodyEl, {
    hosted: true,
    openProject: (path, inTab) => actions.open({ kind: 'subtree', path }, inTab),
    openOverview: actions.openOverview
  })
  panel.mount()
  return panel
}
