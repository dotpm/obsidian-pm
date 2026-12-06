/**
 * Something that shows a task on a page of its own, in place of a modal or a tab: the shell.
 * Handed to the views and editors it hosts, so a task opened from inside it opens there.
 */
export interface TaskPageHost {
  openTaskPage: (path: string) => void
}
