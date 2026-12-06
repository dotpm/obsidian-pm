import { flattenTasks, type Project, type Task } from '@dotpm/core'
import type { TaskSource } from './TaskSource'
import type { VaultIndex } from './VaultIndex'

/** A task by its note, with the project it is in, as the store holds them. Null when the note is no task in a project. */
export async function loadTask(
  source: { index: VaultIndex; store: Pick<TaskSource, 'loadProjectByPath'> },
  path: string
): Promise<{ project: Project; task: Task } | null> {
  const projectPath = source.index.projectPathForTask(path)
  const project = projectPath ? await source.store.loadProjectByPath(projectPath) : null
  const task = project ? flattenTasks(project.tasks).find((f) => f.task.filePath === path)?.task : undefined
  return project && task ? { project, task } : null
}
