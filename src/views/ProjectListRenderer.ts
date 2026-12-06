import { Menu } from 'obsidian'
import type PMPlugin from '#main'
import { folderOf, projectFolderOf, type ProjectRef } from '#store'
import {
  type ProjectGroupBy,
  type ProjectListField,
  type ProjectListGroup,
  type ProjectListItem,
  type ProjectListRow,
  formatDateShort,
  dateUrgency,
  t
} from '@dotpm/core'
import { safeAsync, CollapseToggle, ProjectRow, projectFieldLabel } from '@dotpm/ui'
import { linkedRefs } from './linkedRefs'
import { openProjectCreate } from '#ui/ModalFactory'

const columns = (fields: ProjectListField[]): { label: string; cls?: string }[] => [
  { label: '' },
  { label: t('columns.project'), cls: 'pm-project-th-title' },
  ...fields.map((field) => ({ label: projectFieldLabel(field) })),
  { label: '' }
]

export interface ProjectListContext {
  plugin: PMPlugin
  contentEl: HTMLElement
  /** The columns after the title, in order. */
  fields: ProjectListField[]
  /** `inTab` is a middle click: open in a new Obsidian tab. */
  openProject: (path: string, inTab?: boolean) => Promise<void>
  openOverview: (path: string, inTab?: boolean) => Promise<void>
  /** Draws the list again after a row changed something about it. */
  redraw: () => void
}

/** Every project the list covers, as trees, with the rolled-up counts a parent row shows. */
export function projectListItems(plugin: PMPlugin): ProjectListItem[] {
  const { index } = plugin
  const showArchived = plugin.settings.showArchivedProjects
  const itemOf = (ref: ProjectRef): ProjectListItem => {
    const children = index.childRefs(ref.path, showArchived)
    const { total, done } = children.length ? index.rollupCounts(ref) : index.counts(ref)
    const { overdue, latestDue } = children.length ? index.rollupDueSummary(ref) : index.dueSummary(ref)
    return {
      path: ref.path,
      title: ref.title,
      folder: folderOf(projectFolderOf(plugin.app, ref.path) ?? ref.path),
      tags: ref.tags,
      done,
      total,
      overdue,
      latestDue,
      children: children.map(itemOf)
    }
  }
  return index.rootRefs(showArchived).map(itemOf)
}

/** The rows, each group under a heading row that collapses it; `collapsedGroups` is edited in place. */
export function renderProjectTable(
  ctx: ProjectListContext,
  groups: ProjectListGroup[],
  groupBy: ProjectGroupBy,
  collapsedGroups: Set<string>
): void {
  const wrapper = ctx.contentEl.createDiv('pm-table-wrapper')
  wrapper.setAttr('data-borders', ctx.plugin.settings.lineBorders)
  const table = wrapper.createEl('table', { cls: 'pm-table pm-project-table' })
  const headRow = table.createEl('thead').createEl('tr')
  const header = columns(ctx.fields)
  for (const column of header) headRow.createEl('th', { text: column.label, cls: column.cls })
  const tbody = table.createEl('tbody')
  // Shown only while a project is dragged: drop here to make it top-level again.
  const rootZone = wrapper.createDiv({ cls: 'pm-project-root-drop', text: t('projectRow.dropTopLevel') })
  wrapper.insertBefore(rootZone, table)
  dropTarget(rootZone, ctx, () => null)
  for (const group of groups) {
    const collapsed = group.key !== null && collapsedGroups.has(group.key)
    if (group.key !== null) {
      const key = group.key
      const row = tbody.createEl('tr', { cls: 'pm-project-group-row' })
      const cell = row.createEl('td', { attr: { colspan: String(header.length) } })
      const inner = cell.createDiv('pm-project-group')
      new CollapseToggle(inner, {
        collapsed,
        subject: groupLabel(groupBy, key),
        onToggle: () => {
          if (collapsed) collapsedGroups.delete(key)
          else collapsedGroups.add(key)
          ctx.redraw()
        }
      })
      inner.createSpan({ cls: 'pm-project-group-label', text: groupLabel(groupBy, key) })
      inner.createSpan({ cls: 'pm-project-group-count', text: String(group.count) })
    }
    if (!collapsed) for (const row of group.rows) renderRow(ctx, tbody, row)
  }
}

function groupLabel(groupBy: ProjectGroupBy, key: string): string {
  if (groupBy === 'tag') return key ? `#${key}` : t('list.noTag')
  return key ? `${key}/` : t('list.noFolder')
}

function renderRow(ctx: ProjectListContext, tbody: HTMLElement, row: ProjectListRow): void {
  const { index } = ctx.plugin
  const { item } = row
  const ref = index.projectRef(item.path)
  if (!ref) return
  const projectRow = new ProjectRow(tbody, {
    title: ref.title,
    icon: ref.icon,
    color: ref.color,
    depth: row.depth,
    treeGuides: ctx.plugin.settings.showSubtreeConnections ? row.guides : null,
    isLastChild: row.isLastChild,
    childCount: row.childCount,
    fields: ctx.fields,
    collapsed: row.collapsed,
    archived: index.isArchived(item.path),
    tasksDone: item.done,
    tasksTotal: item.total,
    overdue: item.overdue,
    members: linkedRefs(ctx.plugin.app, ref.teamMembers, ref.path),
    dueLabel: formatDateShort(item.latestDue),
    dueUrgency: dateUrgency(item.latestDue, item.overdue > 0),
    onToggleCollapsed: row.collapsible
      ? safeAsync(async () => {
          await ctx.plugin.toggleProjectCollapsed(item.path)
          ctx.redraw()
        })
      : undefined,
    onClick: safeAsync(() => ctx.openProject(item.path)),
    onMiddleClick: safeAsync(() => ctx.openProject(item.path, true)),
    onOpenOverview: safeAsync((inTab: boolean) => ctx.openOverview(item.path, inTab)),
    onContextMenu: (e) => openProjectContextMenu(ctx, ref, e),
    onActions: (e) => openProjectContextMenu(ctx, ref, e),
    onAddChild: () => openProjectCreate(ctx.plugin, item.path),
    onRename: async (title) => {
      const project = await ctx.plugin.store.loadProjectByPath(item.path)
      if (project && title !== project.title) await ctx.plugin.store.updateProject(project, { title })
      ctx.redraw()
    }
  })
  draggableProject(projectRow.el, ctx, item.path)
  dropTarget(projectRow.el, ctx, () => item.path)
}

/** The project being dragged, while a drag is on, and the projects under it, which it cannot go into. */
let dragged: string | null = null
let draggedBelow = new Set<string>()

function draggableProject(row: HTMLElement, ctx: ProjectListContext, path: string): void {
  row.draggable = true
  row.addEventListener('dragstart', (e) => {
    dragged = path
    draggedBelow = new Set(ctx.plugin.index.descendantRefs(path, true).map((ref) => ref.path))
    e.dataTransfer?.setData('text/plain', path)
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    // A tick later: the drop zone shows above the table and moves the rows, and Chromium
    // drops a drag whose row moves while it is starting.
    window.setTimeout(() => {
      if (dragged !== path) return
      row.addClass('is-dragging')
      ctx.contentEl.addClass('pm-projects-dragging')
    }, 0)
  })
  row.addEventListener('dragend', () => {
    dragged = null
    row.removeClass('is-dragging')
    ctx.contentEl.removeClass('pm-projects-dragging')
    for (const el of Array.from(ctx.contentEl.querySelectorAll('.is-drop-target'))) el.removeClass('is-drop-target')
  })
}

/**
 * Whether the dragged project can go under `parent`: not under itself or anything below it,
 * and not where it already is. Null is the top level.
 */
function canDrop(ctx: ProjectListContext, parent: string | null): boolean {
  if (!dragged || dragged === parent) return false
  const { index } = ctx.plugin
  if ((index.projectRef(dragged)?.parentPath ?? null) === parent) return false
  return !parent || !draggedBelow.has(parent)
}

/** Takes a dropped project under the project `parent()` names, or to the top level when it names none. */
function dropTarget(el: HTMLElement, ctx: ProjectListContext, parent: () => string | null): void {
  el.addEventListener('dragover', (e) => {
    if (!canDrop(ctx, parent())) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    el.addClass('is-drop-target')
  })
  el.addEventListener('dragleave', (e) => {
    if (!(e.relatedTarget instanceof Node) || !el.contains(e.relatedTarget)) el.removeClass('is-drop-target')
  })
  el.addEventListener(
    'drop',
    safeAsync(async (e: DragEvent) => {
      e.preventDefault()
      el.removeClass('is-drop-target')
      const to = parent()
      const moving = dragged
      if (!moving || !canDrop(ctx, to)) return
      dragged = null
      const project = await ctx.plugin.store.loadProjectByPath(moving)
      if (!project) return
      await ctx.plugin.store.updateProject(project, { parentPath: to ?? undefined })
      // The new parent opens, so the project shows where it went.
      if (to && ctx.plugin.settings.collapsedProjects.includes(to)) await ctx.plugin.toggleProjectCollapsed(to)
      ctx.redraw()
    })
  )
}

function openProjectContextMenu(ctx: ProjectListContext, ref: ProjectRef, e: MouseEvent): void {
  const menu = new Menu()
  menu.addItem((item) =>
    item
      .setTitle(t('project.openOverview'))
      .setIcon('file-text')
      .onClick(safeAsync(() => ctx.openOverview(ref.path)))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('project.openTasks'))
      .setIcon('table')
      .onClick(safeAsync(() => ctx.plugin.router.openScope({ kind: 'project', path: ref.path })))
  )
  if (ctx.plugin.index.childRefs(ref.path).length) {
    menu.addItem((item) =>
      item
        .setTitle(t('project.openWithSubProjects'))
        .setIcon('layers')
        .onClick(safeAsync(() => ctx.plugin.router.openScope({ kind: 'subtree', path: ref.path })))
    )
  }
  menu.addItem((item) =>
    item
      .setTitle(t('commands.duplicateProject'))
      .setIcon('copy')
      .onClick(
        safeAsync(async () => {
          const project = await ctx.plugin.store.loadProjectByPath(ref.path)
          if (!project) return
          await ctx.plugin.duplicateProjectFlow(project)
        })
      )
  )
  menu.addItem((item) =>
    item
      .setTitle(t('project.edit'))
      .setIcon('settings')
      .onClick(safeAsync(() => ctx.plugin.router.openProjectEdit(ref.path)))
  )
  if (!ctx.plugin.index.isArchived(ref.path)) {
    menu.addItem((item) =>
      item
        .setTitle(t('project.archive'))
        .setIcon('archive')
        .onClick(safeAsync(() => ctx.plugin.setProjectArchived(ref.path, true)))
    )
  } else if (ref.archived) {
    menu.addItem((item) =>
      item
        .setTitle(t('project.unarchive'))
        .setIcon('archive-restore')
        .onClick(safeAsync(() => ctx.plugin.setProjectArchived(ref.path, false)))
    )
  }
  menu.addItem((item) =>
    item
      .setTitle(t('project.delete'))
      .setIcon('trash')
      .onClick(
        safeAsync(async () => {
          const project = await ctx.plugin.store.loadProjectByPath(ref.path)
          if (!project) return
          await ctx.plugin.store.deleteProject(project)
          ctx.redraw()
        })
      )
  )
  menu.showAtMouseEvent(e)
}
