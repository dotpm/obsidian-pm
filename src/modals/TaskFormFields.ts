import { setTooltip } from 'obsidian'
import type PMPlugin from '#main'
import {
  asText,
  CALENDAR_ID_KEY,
  formatDateShort,
  MEETING_FIELDS,
  type Project,
  type Task,
  type Recurrence,
  collectAllAssignees,
  collectAllTags,
  flattenTasks,
  reaches,
  isTerminalStatus,
  priorityIcon,
  stringToColor,
  completionOutcome,
  relativeDue,
  asList,
  TASK_LINK_FIELDS,
  asTaskType,
  TASK_TYPE_SPECS,
  t
} from '@dotpm/core'
import {
  renderPropRow,
  renderSelectControl,
  renderDateControl,
  renderInputControl,
  renderMultiSelect,
  renderAddProperty,
  renderDepRow,
  type SelectItem,
  type HiddenProperty
} from '@dotpm/ui'
import { renderCustomFieldInput } from './CustomFieldInputs'
import { renderPersonPicker } from '#ui/PersonPicker'
import { renderPropertyControl } from '../people/fieldControls'

export interface TaskFormFieldsContext {
  task: Task
  project: Project
  plugin: PMPlugin
  parentId: string | null
  setParentId: (id: string | null) => void
  rerender: () => void
  shownExtras: Set<string>
  /** Leaves the editor for the task a dependency names. */
  openTask: (path: string) => void
}

const typeOptions = (): SelectItem[] => [
  { id: 'task', label: t('taskForm.typeTask'), icon: 'square-check-big' },
  { id: 'subtask', label: t('taskForm.typeSubtask'), icon: 'git-branch' },
  { id: 'milestone', label: t('taskForm.typeMilestone'), icon: 'diamond' },
  { id: 'meeting', label: t('taskForm.typeMeeting'), icon: 'calendar-days' }
]

const repeatOptions = (): SelectItem[] => [
  { id: 'none', label: t('taskForm.repeatNone'), icon: 'repeat' },
  { id: 'daily', label: t('taskForm.repeatDaily'), icon: 'repeat' },
  { id: 'weekly', label: t('taskForm.repeatWeekly'), icon: 'repeat' },
  { id: 'monthly', label: t('taskForm.repeatMonthly'), icon: 'repeat' },
  { id: 'yearly', label: t('taskForm.repeatYearly'), icon: 'repeat' }
]

/**
 * The property grid. Core properties always show; the rest hide when empty behind "Add
 * property". Single-selects and dates re-render the form on change; multi-selects mutate
 * the task in place and refresh their own chips.
 */
export function renderTaskFormFields(container: HTMLElement, ctx: TaskFormFieldsContext): void {
  const { task, project, plugin, rerender, shownExtras } = ctx
  const { statuses, priorities, priorityIcons, customFields } = plugin.store.configFor(project)
  const grid = container.createDiv('pm-prop-grid')
  // The note's own properties: who the task is about, and for a meeting where it came from.
  const file = task.filePath ? plugin.app.vault.getFileByPath(task.filePath) : null
  const fm = (file ? plugin.app.metadataCache.getFileCache(file)?.frontmatter : undefined) ?? {}
  // A meeting pulled from the calendar, whose date, time and length the calendar decides.
  const pulled = task.type === 'meeting' && !!fm[CALENDAR_ID_KEY]

  renderPropRow(
    grid,
    t('taskForm.type'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.type,
        options: typeOptions(),
        onChange: (id) => {
          task.type = asTaskType(id)
          const spec = TASK_TYPE_SPECS[task.type]
          if (!spec.span) {
            task.start = ''
            task.progress = 0
          }
          if (!spec.child) ctx.setParentId(null)
          rerender()
        }
      })
      return cell
    },
    'shapes'
  )

  // The parent picker shares the type row and shows only for subtasks and meetings; an empty
  // cell holds the column otherwise, so switching type never reflows the grid.
  if (TASK_TYPE_SPECS[task.type].child) {
    renderPropRow(
      grid,
      t('taskForm.parentTask'),
      () => {
        const cell = createDiv('pm-prop-value')
        const parents = flattenTasks(project.tasks)
          .map((f) => f.task)
          .filter((other) => other.id !== task.id)
        renderSelectControl({
          container: cell,
          value: ctx.parentId,
          options: [
            { id: '', label: t('common.noParent') },
            ...parents.map((other) => ({ id: other.id, label: other.title }))
          ],
          placeholder: t('taskForm.selectParent'),
          search: true,
          searchPlaceholder: t('taskForm.searchTasks'),
          width: 230,
          onChange: (id) => {
            ctx.setParentId(id || null)
            rerender()
          }
        })
        return cell
      },
      'corner-up-right'
    )
  } else {
    grid.createDiv()
  }

  renderPropRow(
    grid,
    t('taskForm.status'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.status,
        options: statuses.map((s) => ({ id: s.id, label: s.label, color: s.color, icon: s.icon || undefined })),
        onChange: (id) => {
          task.status = id
          rerender()
        }
      })
      return cell
    },
    'circle-dot'
  )

  renderPropRow(
    grid,
    t('taskForm.priority'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderSelectControl({
        container: cell,
        value: task.priority,
        options: priorities.map((p) => ({
          id: p.id,
          label: p.label,
          color: p.color,
          icon: priorityIcon(priorities, p.id, priorityIcons)
        })),
        onChange: (id) => {
          task.priority = id
          rerender()
        }
      })
      return cell
    },
    'flag'
  )

  renderPropRow(
    grid,
    TASK_TYPE_SPECS[task.type].dated ? t('taskForm.date') : t('taskForm.due'),
    () => {
      const cell = createDiv('pm-prop-value')
      if (pulled) {
        readOnly(cell, task.due ? formatDateShort(task.due) : '')
        return cell
      }
      renderDateControl({
        container: cell,
        value: task.due,
        emptyLabel: t('taskForm.setDueDate'),
        hint: isTerminalStatus(task.status, statuses) ? null : relativeDue(task.due),
        onChange: (v) => {
          task.due = v
          rerender()
        }
      })
      return cell
    },
    'calendar-clock'
  )

  // Start shares the dates row with Due. Milestones have no start, so an empty cell holds
  // the slot and Assignees still leads the next row.
  if (TASK_TYPE_SPECS[task.type].span) {
    renderPropRow(
      grid,
      t('taskForm.start'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderDateControl({
          container: cell,
          value: task.start,
          emptyLabel: t('taskForm.setStart'),
          onChange: (v) => {
            task.start = v
            rerender()
          }
        })
        return cell
      },
      'play'
    )
  } else {
    grid.createDiv()
  }

  renderPropRow(
    grid,
    t('taskForm.assignees'),
    () => {
      const cell = createDiv('pm-prop-value')
      renderPersonPicker({
        container: cell,
        plugin,
        sourcePath: task.filePath ?? project.filePath,
        extra: () => [...project.teamMembers, ...collectAllAssignees(project.tasks)],
        addLabel: t('taskForm.assign'),
        selected: () => task.assignees,
        add: (value) => {
          if (!task.assignees.includes(value)) task.assignees.push(value)
        },
        remove: (value) => {
          task.assignees = task.assignees.filter((a) => a !== value)
        }
      })
      return cell
    },
    'users'
  )

  if (task.completed || isTerminalStatus(task.status, statuses)) {
    renderPropRow(
      grid,
      t('taskForm.completed'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderDateControl({
          container: cell,
          value: task.completed,
          emptyLabel: t('taskForm.setDate'),
          hint: completionOutcome(task.due, task.completed),
          onChange: (v) => {
            task.completed = v
            rerender()
          }
        })
        return cell
      },
      'circle-check-big'
    )
  }

  if (TASK_TYPE_SPECS[task.type].span) {
    renderPropRow(
      grid,
      t('taskForm.progress'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderInputControl({
          container: cell,
          value: String(task.progress),
          inputType: 'number',
          suffix: '%',
          number: { min: 0, max: 100 },
          onChange: (v) => {
            task.progress = Number(v)
            rerender()
          }
        })
        return cell
      },
      'percent'
    )
  }

  if (task.recurrence || shownExtras.has('repeat')) {
    renderPropRow(
      grid,
      t('taskForm.repeat'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderSelectControl({
          container: cell,
          value: task.recurrence?.interval ?? 'none',
          options: repeatOptions(),
          onChange: (id) => {
            if (id === 'none') {
              task.recurrence = undefined
            } else {
              task.recurrence = {
                interval: id as Recurrence['interval'],
                every: task.recurrence?.every ?? 1,
                endDate: task.recurrence?.endDate
              }
            }
            rerender()
          }
        })
        return cell
      },
      'repeat'
    )
  }

  const tagsRow = renderPropRow(
    grid,
    t('taskForm.tags'),
    () => {
      const cell = createDiv('pm-prop-value')
      const projectTags = collectAllTags(project.tasks)
      renderMultiSelect({
        container: cell,
        search: true,
        addLabel: t('taskForm.addTags'),
        placeholder: t('taskForm.findOrCreate'),
        tag: true,
        colorFor: plugin.settings.showTagColors ? (tag) => stringToColor(tag) : undefined,
        selected: () => task.tags,
        options: () => projectTags.map((tag) => ({ id: tag, label: tag })),
        add: (id) => {
          if (!task.tags.includes(id)) task.tags.push(id)
        },
        remove: (id) => {
          task.tags = task.tags.filter((tag) => tag !== id)
        },
        create: (label) => {
          if (!task.tags.includes(label)) task.tags.push(label)
        }
      })
      return cell
    },
    'tag'
  )
  tagsRow.addClass('pm-prop-row--wide')

  if (task.dependencies.length > 0 || shownExtras.has('depends')) {
    const ownTasks = flattenTasks(project.tasks)
      .map((f) => f.task)
      .filter((other) => other.id !== task.id)
    const ownIds = new Set(ownTasks.map((other) => other.id))
    // Tasks in other projects can be depended on too, so the picker offers the whole
    // vault, this project first and everything else labelled with its project.
    const foreign = plugin.index
      .allTaskRefs()
      .filter((ref) => ref.id !== task.id && !ownIds.has(ref.id))
      .map((ref) => ({
        id: ref.id,
        label: ref.projectPath
          ? `${ref.title}  ·  ${plugin.index.projectRef(ref.projectPath)?.title ?? ''}`.trimEnd()
          : ref.title
      }))
    const allTasks: { id: string; label: string }[] = [
      ...ownTasks.map((other) => ({ id: other.id, label: other.title })),
      ...foreign
    ]
    const titleOf = (id: string) => allTasks.find((entry) => entry.id === id)?.label ?? id
    const depRow = renderPropRow(
      grid,
      t('taskForm.dependsOn'),
      () => {
        const cell = createDiv('pm-prop-value')
        renderMultiSelect({
          container: cell,
          search: true,
          addLabel: t('taskForm.addDependency'),
          addLabelMore: t('common.addAnother'),
          placeholder: t('taskForm.searchTasks'),
          depsList: true,
          labelFor: titleOf,
          linkFor: (id) => {
            const path = plugin.index.task(id)?.path
            return path ? { path, open: () => ctx.openTask(path) } : null
          },
          selected: () => task.dependencies.filter((id) => allTasks.some((entry) => entry.id === id)),
          options: () => {
            // Built once per open, not once per candidate. A predecessor chain can leave
            // this project and come back, so every candidate is checked against the vault.
            const edges = plugin.index.dependentsMap()
            return allTasks.filter(
              (entry) => task.dependencies.includes(entry.id) || !reaches(edges, task.id, entry.id)
            )
          },
          add: (id) => {
            if (!task.dependencies.includes(id)) task.dependencies.push(id)
          },
          remove: (id) => {
            task.dependencies = task.dependencies.filter((d) => d !== id)
          }
        })
        return cell
      },
      'link-2'
    )
    depRow.addClass('pm-prop-row--wide')
  }

  // The other side of a dependency, which is otherwise only visible from the task that
  // declared it, and invisible altogether when that task is in another project.
  const blocks = plugin.index.dependents(task.id)
  if (blocks.length) {
    const blocksRow = renderPropRow(
      grid,
      t('taskForm.blocks'),
      () => {
        const cell = createDiv('pm-prop-value')
        const list = cell.createDiv('pm-prop-deps')
        for (const ref of blocks) {
          const owner = ref.projectPath ? plugin.index.projectRef(ref.projectPath) : null
          renderDepRow(list, {
            id: ref.id,
            title: ref.title,
            tooltip: owner ? t('taskForm.inProject', { title: owner.title }) : undefined,
            link: { path: ref.path, open: () => ctx.openTask(ref.path) }
          })
        }
        return cell
      },
      'link-2'
    )
    blocksRow.addClass('pm-prop-row--wide')
  }

  // Who the task is about: the client and contacts it names, and who attends a meeting.
  // These live in the note's frontmatter only, so they show once the task has a file.
  const hidden: HiddenProperty[] = []
  // A meeting always shows who it is with, so they can be filled in straight away.
  const always = task.type === 'meeting' ? ['klant', 'aanwezigen'] : []
  for (const field of file ? TASK_LINK_FIELDS : []) {
    if (!asList(fm[field.key]).length && !shownExtras.has(field.key) && !always.includes(field.key)) {
      hidden.push({ id: field.key, label: t(field.label), icon: field.icon ?? 'link' })
      continue
    }
    const row = renderPropRow(
      grid,
      t(field.label),
      () => {
        const cell = createDiv('pm-prop-value')
        if (file) renderPropertyControl(plugin, file.path, fm, field, cell)
        return cell
      },
      field.icon
    )
    row.addClass('pm-prop-row--wide')
  }
  // When a meeting starts and how long it takes. The calendar sets them for a pulled one.
  if (file && task.type === 'meeting') {
    for (const field of MEETING_FIELDS) {
      renderPropRow(
        grid,
        t(field.label),
        () => {
          const cell = createDiv('pm-prop-value')
          if (pulled) readOnly(cell, asText(fm[field.key]))
          else renderPropertyControl(plugin, file.path, fm, field, cell)
          return cell
        },
        field.icon
      )
    }
  }
  if (!task.recurrence && !shownExtras.has('repeat')) {
    hidden.push({ id: 'repeat', label: t('taskForm.repeat'), icon: 'repeat' })
  }
  if (task.dependencies.length === 0 && !shownExtras.has('depends')) {
    hidden.push({ id: 'depends', label: t('taskForm.dependsOn'), icon: 'link-2' })
  }
  if (hidden.length > 0) {
    const addCell = grid.createDiv('pm-prop-add-cell')
    renderAddProperty(addCell, hidden, (id) => {
      shownExtras.add(id)
      rerender()
    })
  }

  if (customFields.length > 0) {
    const cfSection = container.createDiv('pm-modal-section')
    cfSection.createEl('h4', { text: t('settings.customFields.name'), cls: 'pm-modal-section-title' })
    const cfGrid = cfSection.createDiv('pm-prop-grid')
    for (const cf of customFields) {
      renderPropRow(cfGrid, cf.name, () => renderCustomFieldInput(cf, task, project, plugin, rerender))
    }
  }
}

/** A value shown, not edited, saying where it comes from. */
function readOnly(cell: HTMLElement, text: string): void {
  const span = cell.createSpan({ cls: 'pm-prop-readonly', text: text || '—' })
  setTooltip(span, t('people.fromCalendar'))
}
