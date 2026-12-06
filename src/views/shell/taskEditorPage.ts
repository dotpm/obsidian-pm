import type PMPlugin from '#main'
import { t } from '@dotpm/core'
import { loadTask } from '#store'
import { TaskEditor, type TaskEditorHost } from '#modals/TaskEditor'

/**
 * A task's editor inside a shell page: the task loaded by its note and mounted in `el`.
 * Null when the note is no task in a project, which `el` then says, or when the page moved
 * on while it loaded.
 */
export async function mountTaskEditor(
  plugin: PMPlugin,
  path: string,
  el: HTMLElement,
  host: Omit<TaskEditorHost, 'surface'>,
  alive: () => boolean
): Promise<TaskEditor | null> {
  const found = await loadTask(plugin, path)
  if (found) await plugin.store.loadTaskBody(found.task)
  if (!alive()) return null
  if (!found) {
    el.createDiv({ cls: 'pmc-empty', text: t('taskView.notInProject') })
    return null
  }
  const editor = new TaskEditor(plugin.app, plugin, found.project, found.task, null, () => {}, {
    surface: 'tab',
    ...host
  })
  editor.mount(el)
  return editor
}
