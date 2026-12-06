import { type ProjectListField, t, tn } from '@dotpm/core'
import { AvatarStack, type AvatarPerson } from '#primitives/AvatarStack'
import { Chip } from '#primitives/Chip'
import { ChipButton } from '#primitives/ChipButton'
import { CollapseToggle } from '#primitives/CollapseToggle'
import { IconButton } from '#primitives/IconButton'
import { ProgressBar } from '#primitives/ProgressBar'
import { bindOpen } from '../dom'
import { renderDueChip, type DueUrgency } from './dueChip'
import { renderGlyph } from './properties'
import { renderTreeGuides } from './treeGuides'
import { makeInlineEdit } from './cells/inlineEdit'

export interface ProjectRowProps {
  title: string
  icon: string
  color: string
  depth: number
  /** One entry per indent column: does an ancestor at that column still have rows below it. Null draws no connectors. */
  treeGuides: boolean[] | null
  isLastChild: boolean
  /** Sub-projects below this one. Above zero, the counts are the caller's subtree rollup. */
  childCount: number
  /** The cells after the title, in order. */
  fields: ProjectListField[]
  collapsed: boolean
  archived: boolean
  tasksDone: number
  tasksTotal: number
  overdue: number
  members: AvatarPerson[]
  /** Formatted by the caller; empty when nothing in the project has a date. */
  dueLabel: string
  dueUrgency: DueUrgency
  /** Leave it out while the list can't collapse, such as during a search: the row then has no toggle. */
  onToggleCollapsed?: () => void
  onClick: () => void
  /** Middle click on the row. */
  onMiddleClick?: () => void
  /** Shows an Overview button on hover, left of the progress bar, or before the actions when that column is off. */
  onOpenOverview?: (inTab: boolean) => void
  onContextMenu: (e: MouseEvent) => void
  onActions: (e: MouseEvent) => void
  /** Shows a pencil beside the name on hover, which edits the name in place. */
  onRename?: (title: string) => Promise<void>
  /** Shows a + beside the name on hover, for a new sub-project of this one. */
  onAddChild?: () => void
}

const ROW_IGNORE_SELECTOR = 'button, .pm-chip--interactive, .pm-icon-btn, .pm-collapse-toggle, .pm-inline-edit'

export class ProjectRow {
  el: HTMLTableRowElement

  constructor(tbody: HTMLElement, props: ProjectRowProps) {
    this.el = tbody.createEl('tr', { cls: 'pm-table-row pm-project-row' })
    if (props.archived) this.el.addClass('pm-table-row--archived')
    this.el.style.setProperty('--depth', String(props.depth))

    const expand = this.el.createEl('td', { cls: 'pm-table-cell-expand' })
    const { onToggleCollapsed } = props
    if (props.childCount > 0 && onToggleCollapsed) {
      new CollapseToggle(expand, {
        collapsed: props.collapsed,
        onToggle: onToggleCollapsed,
        subject: t('collapse.subProjects')
      })
    }

    const title = this.el.createEl('td', { cls: 'pm-table-cell-title' })
    renderTreeGuides(title, props.treeGuides, props.isLastChild)
    const inner = title.createDiv('pm-table-title-inner')
    renderGlyph(inner.createSpan({ cls: 'pm-project-row-icon' }), { icon: props.icon, color: props.color })
    const name = inner.createSpan({ text: props.title, cls: 'pm-task-title-text' })
    const { onRename } = props
    if (onRename) {
      new IconButton(inner)
        .setIcon('pencil')
        .setTooltip(t('projectRow.rename'))
        .setRevealOnHover(true)
        .onClick((e) => {
          e.stopPropagation()
          makeInlineEdit({
            container: inner,
            display: name,
            inputType: 'text',
            value: props.title,
            onSave: async (title) => {
              if (title) await onRename(title)
              else name.setText(props.title)
            }
          })
        })
    }
    const { onAddChild } = props
    if (onAddChild) {
      new IconButton(inner)
        .setIcon('plus')
        .setTooltip(t('projectRow.addSubProject'))
        .setRevealOnHover(true)
        .onClick((e) => {
          e.stopPropagation()
          onAddChild()
        })
    }
    if (props.archived) new Chip(inner).setLabel(t('common.archived')).setVariant('outline').setSize('sm')

    for (const field of props.fields) renderCell(this.el.createEl('td', { cls: 'pm-table-cell' }), field, props)

    const actions = this.el.createEl('td', { cls: 'pm-table-cell pm-table-cell-actions' })
    if (!props.fields.includes('progress')) renderOverviewButton(actions, props)
    new IconButton(actions)
      .setIcon('more-horizontal')
      .setTooltip(t('cell.projectActions'))
      .setRevealOnHover(true)
      .onClick((e) => props.onActions(e))

    bindOpen(this.el, (inTab) => (inTab ? props.onMiddleClick?.() : props.onClick()), ROW_IGNORE_SELECTOR)
    this.el.addEventListener('contextmenu', (e) => props.onContextMenu(e))
  }
}

/** The progress cell's row: the hover-only Overview button, then the bar. */
function renderProgressSlot(cell: HTMLElement, props: ProjectRowProps): HTMLElement {
  const slot = cell.createDiv('pm-project-progress')
  renderOverviewButton(slot, props)
  return slot
}

function renderOverviewButton(parent: HTMLElement, props: ProjectRowProps): void {
  const { onOpenOverview } = props
  if (!onOpenOverview) return
  const button = new ChipButton(parent).setLabel(t('projectRow.overview'))
  button.el.addClass('pm-project-overview-btn')
  bindOpen(button.el, onOpenOverview)
}

function renderCell(cell: HTMLElement, field: ProjectListField, props: ProjectRowProps): void {
  switch (field) {
    case 'progress':
      cell.addClass('pm-table-cell-progress')
      new ProgressBar(renderProgressSlot(cell, props))
        .setSize('sm')
        .setValue(props.tasksTotal ? (props.tasksDone / props.tasksTotal) * 100 : 0)
        .setColor(props.color)
        .setShowLabel(true)
      return
    case 'tasks':
      cell.createSpan({ cls: 'pm-project-row-tasks', text: `${props.tasksDone}/${props.tasksTotal}` })
      if (props.overdue > 0) {
        new Chip(cell)
          .setLabel(tn('projectRow.overdue', props.overdue))
          .setVariant('solid')
          .setColor('var(--color-red)')
          .setSize('sm')
          .setStrong()
      }
      return
    case 'members':
      cell.addClass('pm-table-cell-assignees')
      new AvatarStack(cell).setPeople(props.members).setMax(3).setSize('sm')
      return
    case 'due':
      if (props.dueLabel) renderDueChip(cell, props.dueLabel, props.dueUrgency, 'sm')
      else cell.createSpan({ cls: 'pm-project-row-empty', text: '—' })
  }
}
