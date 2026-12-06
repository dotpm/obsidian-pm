import { Menu, type App } from 'obsidian'
import {
  getStatusConfig,
  dueUrgency,
  formatDateLong,
  hasStatusRole,
  isTerminalStatus,
  TASK_TYPE_SPECS,
  stringifyCustomValue,
  type CustomFieldDef,
  type Project,
  totalLoggedHours
} from '@dotpm/core'
import {
  safeAsync,
  TaskRow,
  ActionsCell,
  AssigneesCell,
  CustomFieldCell,
  type CustomFieldValue,
  DueDateCell,
  ExpandCell,
  PriorityCell,
  ProjectCell,
  ProgressCell,
  SelectCell,
  StatusCell,
  TimeCell,
  TitleCell
} from '@dotpm/ui'
import { updateSelectCheckboxes, getVisibleTaskIds } from './TableRenderer'
import type { TableContext, TableState, TableTreeRow } from './TableRenderer'
import { openTaskModal } from '#ui/ModalFactory'
import { buildTaskContextMenu } from '#ui/TaskContextMenu'
import { toggleCollapsed } from '../collapse'
import { linkedRefs } from '../linkedRefs'

export function renderTaskRow(tbody: HTMLElement, flat: TableTreeRow, ctx: TableContext): void {
  const { task, depth } = flat
  // One row belongs to one project, so ownership is resolved here and used throughout.
  const project = ctx.scope.projectOf(task.id)
  if (!project) return
  // A finished task fades. A meeting that happened is still worth reading, so only a
  // cancelled one does.
  const { statuses } = ctx.scope.configOf(task.id)
  const isDone =
    isTerminalStatus(task.status, statuses) &&
    (TASK_TYPE_SPECS[task.type].fadesWhenDone || hasStatusRole(task.status, statuses, 'cancelled'))
  const statusConfig = getStatusConfig(ctx.statuses, task.status)

  const { el: row } = new TaskRow(tbody, {
    taskId: task.id,
    depth,
    isDone,
    isArchived: !!task.archived,
    isSelected: ctx.state.selectedTaskId === task.id,
    onRowClick: () => {
      ctx.state.selectedTaskId = task.id
      updateSelectedRow(ctx.state)
    }
  })

  new SelectCell(row, {
    checked: ctx.state.selectedTaskIds.has(task.id),
    onClick: (e) => {
      const cb = e.target as HTMLInputElement
      const checked = cb.checked
      if (e.shiftKey && ctx.state.lastCheckedTaskId) {
        const ids = getVisibleTaskIds(ctx.state)
        const curIdx = ids.indexOf(task.id)
        const lastIdx = ids.indexOf(ctx.state.lastCheckedTaskId)
        if (curIdx !== -1 && lastIdx !== -1) {
          const [from, to] = curIdx < lastIdx ? [curIdx, lastIdx] : [lastIdx, curIdx]
          for (let i = from; i <= to; i++) {
            if (checked) ctx.state.selectedTaskIds.add(ids[i])
            else ctx.state.selectedTaskIds.delete(ids[i])
          }
          updateSelectCheckboxes(ctx.state)
        }
      } else if (checked) {
        ctx.state.selectedTaskIds.add(task.id)
      } else {
        ctx.state.selectedTaskIds.delete(task.id)
      }
      ctx.state.lastCheckedTaskId = task.id
      ctx.onSelectionChange()
    }
  })

  const fold = ctx.fold
  new ExpandCell(row, {
    hasSubtasks: task.subtasks.length > 0,
    collapsed: fold ? fold.folded.has(task.id) : ctx.collapsedIds.has(task.id),
    onToggle: fold
      ? () => fold.toggle(task, project)
      : safeAsync(async () => {
          toggleCollapsed(ctx.plugin.settings, project, task.id)
          await ctx.plugin.saveSettings()
          await ctx.onRefresh()
        })
  })

  const customFields = ctx.scope.customFields()
  for (const column of ctx.columns) {
    switch (column) {
      case 'title':
        renderTitleCell(row, flat, project, ctx)
        break
      case 'project':
        new ProjectCell(row, {
          title: project.title,
          color: project.color,
          onClick: safeAsync(() => ctx.plugin.router.openProjectLink(project.filePath))
        })
        break
      case 'status':
        new StatusCell(row, {
          task,
          statuses: ctx.statuses,
          onChange: safeAsync(async (status) => {
            await ctx.plugin.store.updateTask(project, task.id, { status })
            await ctx.onRefresh()
          })
        })
        break
      case 'priority':
        new PriorityCell(row, {
          task,
          priorities: ctx.priorities,
          priorityIcons: ctx.priorityIcons,
          onChange: safeAsync(async (priority) => {
            await ctx.plugin.store.updateTask(project, task.id, { priority })
            await ctx.onRefresh()
          })
        })
        break
      case 'assignees':
        new AssigneesCell(row, linkedRefs(ctx.plugin.app, task.assignees, task.filePath ?? project.filePath))
        break
      case 'due':
        new DueDateCell(row, {
          task,
          urgency: dueUrgency(task, ctx.statuses),
          onSave: async (val) => {
            await ctx.plugin.store.updateTask(project, task.id, { due: val })
            await ctx.plugin.store.scheduleAfterChange(project, task.id)
            await ctx.onRefresh()
          }
        })
        break
      case 'progress':
        new ProgressCell(row, {
          value: task.progress,
          color: statusConfig?.color ?? 'var(--interactive-accent)',
          onSave: async (progress) => {
            await ctx.plugin.store.updateTask(project, task.id, { progress })
            await ctx.onRefresh()
          }
        })
        break
      case 'time':
        new TimeCell(row, { logged: totalLoggedHours(task), estimate: task.timeEstimate ?? 0 })
        break
      default: {
        const cf = customFields.find((field) => `cf:${field.id}` === column)
        const source = task.filePath ?? project.filePath
        new CustomFieldCell(row, cf ? customFieldValue(ctx.plugin.app, cf, task.customFields[cf.id], source) : EMPTY)
      }
    }
  }

  new ActionsCell(row, {
    onClick: (e) => {
      const menu = new Menu()
      buildTaskContextMenu(menu, task, {
        plugin: ctx.plugin,
        project,
        onRefresh: ctx.onRefresh,
        taskHost: ctx.taskHost
      })
      menu.showAtMouseEvent(e)
    }
  })
}

function renderTitleCell(row: HTMLElement, flat: TableTreeRow, project: Project, ctx: TableContext): void {
  const { task } = flat
  new TitleCell(row, {
    task,
    treeGuides: ctx.showSubtreeConnections ? flat.guides : null,
    isLastChild: flat.isLastChild,
    showTagColors: ctx.plugin.settings.showTagColors,
    onTitleClick: (inTab) => {
      openTaskModal(ctx.plugin, project, {
        task,
        inTab,
        host: ctx.taskHost,
        onSave: async () => {
          await ctx.onRefresh()
        }
      })
    },
    onTitleSave: async (title) => {
      await ctx.plugin.store.updateTask(project, task.id, { title })
      await ctx.onRefresh()
    },
    onAddSubtask: () => {
      openTaskModal(ctx.plugin, project, {
        parentId: task.id,
        onSave: async () => {
          await ctx.onRefresh()
        }
      })
    }
  })
}

const EMPTY: CustomFieldValue = { kind: 'text', text: '' }

const WIKILINK = /^\[\[.+\]\]$/

/** A person is shown as the avatars assignees get; any other value naming a note, as that note. */
function customFieldValue(app: App, cf: CustomFieldDef, val: unknown, sourcePath: string): CustomFieldValue {
  const values = (Array.isArray(val) ? val : [val]).map(stringifyCustomValue).filter(Boolean)
  if (cf.type === 'person') return { kind: 'people', people: linkedRefs(app, values, sourcePath) }
  if (cf.type === 'checkbox') return { kind: 'checkbox', checked: Boolean(val) }
  if (cf.type === 'url') return { kind: 'url', url: values.join(', ') }
  if (cf.type === 'date') return { kind: 'text', text: values.map((v) => formatDateLong(v) || v).join(', ') }
  if (values.some((v) => WIKILINK.test(v.trim()))) {
    return { kind: 'links', links: linkedRefs(app, values, sourcePath) }
  }
  return { kind: 'text', text: val !== undefined ? stringifyCustomValue(val) : '' }
}

export function updateSelectAllCheckbox(state: TableState): void {
  if (!state.tableBody) return
  const wrapper = state.tableBody.closest('.pm-table-wrapper')
  if (!wrapper) return
  const selectAllCb = wrapper.querySelector<HTMLInputElement>('.pm-select-all-checkbox')
  if (!selectAllCb) return
  const ids = getVisibleTaskIds(state)
  if (ids.length === 0) {
    selectAllCb.checked = false
    selectAllCb.indeterminate = false
  } else if (ids.every((id) => state.selectedTaskIds.has(id))) {
    selectAllCb.checked = true
    selectAllCb.indeterminate = false
  } else if (ids.some((id) => state.selectedTaskIds.has(id))) {
    selectAllCb.checked = false
    selectAllCb.indeterminate = true
  } else {
    selectAllCb.checked = false
    selectAllCb.indeterminate = false
  }
}

export function updateSelectedRow(state: TableState): void {
  if (!state.tableBody) return
  state.tableBody.querySelectorAll('.pm-table-row--selected').forEach((r) => {
    r.removeClass('pm-table-row--selected')
  })
  if (!state.selectedTaskId) return

  let row = state.tableBody.querySelector(`tr[data-task-id="${state.selectedTaskId}"]`)
  if (!row && state.wrapper && state.renderWindow) {
    // Row is outside the virtual window: scroll it into range and re-render.
    const idx = state.visibleRows.findIndex((f) => f.task.id === state.selectedTaskId)
    if (idx === -1) return
    const thead = state.wrapper.querySelector('thead')
    const headerHeight = thead instanceof HTMLElement ? thead.offsetHeight : 0
    state.wrapper.scrollTop = Math.max(0, idx * state.rowHeight + headerHeight - state.wrapper.clientHeight / 2)
    state.renderWindow()
    row = state.tableBody.querySelector(`tr[data-task-id="${state.selectedTaskId}"]`)
  }
  if (row) {
    row.addClass('pm-table-row--selected')
    ;(row as HTMLElement).scrollIntoView({ block: 'nearest' })
  }
}
