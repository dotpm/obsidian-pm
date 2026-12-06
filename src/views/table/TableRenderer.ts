import { type App, setIcon } from 'obsidian'
import type PMPlugin from '#main'
import {
  type TaskQuery,
  type SortKey,
  type SortRule,
  MAX_SORT_RULES,
  type LineBorders,
  type PriorityConfig,
  type PriorityIconSet,
  type StatusConfig,
  type FlatTask,
  type ViewFields,
  type TableGrouping,
  PHASES,
  phaseIndex,
  phaseName,
  newestFirst,
  formatDateShort,
  SORT_KEYS,
  columnWidth,
  tidyFields,
  viewFieldLabel,
  flattenTasks,
  findTaskById,
  filterTasksFlat,
  isQueryActive,
  type Task,
  type Project,
  t
} from '@dotpm/core'
import { personKeyer, type ProjectScope } from '#store'
import { renderAddButton, childTreeGuides, compareTasks, safeAsync } from '@dotpm/ui'
import { openTaskModal } from '#ui/ModalFactory'
import type { TaskPageHost } from '../shell/taskPageHost'
import { openAddTask } from '../addTask'
import { toggleCollapsed } from '../collapse'
import { renderTaskRow, updateSelectedRow, updateSelectAllCheckbox } from './TableRow'

/** A display row plus what the tree connectors need to know about its siblings. */
export interface TableTreeRow extends FlatTask {
  /** One entry per indent column: does an ancestor at that column still have rows below it. */
  guides: boolean[]
  isLastChild: boolean
}

/** The header of one project's rows in a grouped table. */
export interface ProjectGroupRow {
  group: true
  path: string
  title: string
  /** Tasks in the group, folded or not. */
  count: number
  collapsed: boolean
  /** What the order goes by, shown beside the name: a phase or a last contact. */
  detail: string
}

type DisplayRow = TableTreeRow | ProjectGroupRow

const isGroupRow = (row: DisplayRow): row is ProjectGroupRow => 'group' in row

export interface TableState {
  sort: SortRule[]
  query: TaskQuery
  selectedTaskId: string | null
  selectedTaskIds: Set<string>
  lastCheckedTaskId: string | null
  tableBody: HTMLElement | null
  wrapper: HTMLElement | null
  /** The task rows shown, after filter, sort and collapse. Drives selection and the keys. */
  visibleRows: TableTreeRow[]
  /** What the window paints: the task rows, with a header before each project's when grouped. */
  displayRows: DisplayRow[]
  /** An estimate until the painted rows are measured. */
  rowHeight: number
  calibrating: boolean
  resizeObserver: ResizeObserver | null
  /** Bounds of the rendered window into visibleRows. -1 forces a repaint. */
  windowStart: number
  windowEnd: number
  renderWindow: (() => void) | null
}

export interface TableContext {
  container: HTMLElement
  scope: ProjectScope
  plugin: PMPlugin
  /** Resolved once per render pass. */
  statuses: StatusConfig[]
  priorities: PriorityConfig[]
  priorityIcons: PriorityIconSet
  showSubtreeConnections: boolean
  lineBorders: LineBorders
  collapsedIds: ReadonlySet<string>
  /** The field ids the table shows, in order, and the view's fields their widths come from. */
  columns: string[]
  fields: ViewFields
  state: TableState
  onRefresh: () => Promise<void>
  onSelectionChange: () => void
  onBulkDelete: () => void
  onSortChange: () => void
  /** How rows group, or null for one list. Folding a group edits it in place. */
  grouping: TableGrouping | null
  /** Which rows are folded on a page that shows matches with their family, worked out per fill. */
  fold?: Folding | null
  /** A group was folded or opened. */
  onGroupingChange: () => void
  /** A column was resized, or dragged narrow enough to hide. */
  onFieldsChange: () => void
  /** Where a task opened from the table goes, when the table is hosted. */
  taskHost: TaskPageHost | null
}

/** A column dragged narrower than this hides instead. */
const HIDE_BELOW = 24
/** Matches the title cell's `min-width` in table.css. */
const TITLE_MIN_WIDTH = 180

export function renderTable(ctx: TableContext): void {
  const wrapper = ctx.container.createDiv('pm-table-wrapper')
  ctx.state.wrapper = wrapper
  let scrollScheduled = false
  wrapper.addEventListener('scroll', () => {
    if (scrollScheduled) return
    scrollScheduled = true
    window.requestAnimationFrame(() => {
      scrollScheduled = false
      // Rebuilding the tbody nudges scrollTop near the edges, firing another scroll
      // event; repainting only on a real move stops that feeding back forever.
      const { start, end } = computeWindow(ctx.state)
      if (start === ctx.state.windowStart && end === ctx.state.windowEnd) return
      ctx.state.renderWindow?.()
    })
  })
  const table = wrapper.createEl('table', { cls: 'pm-table' })

  const thead = table.createEl('thead')
  const hrow = thead.createEl('tr')

  const selectAllTh = hrow.createEl('th', { cls: 'pm-table-cell-select' })
  const selectAllCb = selectAllTh.createEl('input', { type: 'checkbox', cls: 'pm-select-all-checkbox' })
  selectAllCb.addEventListener('change', () => {
    const ids = getVisibleTaskIds(ctx.state)
    if (selectAllCb.checked) {
      for (const id of ids) ctx.state.selectedTaskIds.add(id)
    } else {
      ctx.state.selectedTaskIds.clear()
    }
    updateSelectCheckboxes(ctx.state)
    ctx.onSelectionChange()
  })

  hrow.createEl('th').setCssStyles({ width: '32px' })
  const sortableHeaders: { key: SortKey; th: HTMLElement }[] = []
  const paintSortIndicators = () => {
    for (const { key, th } of sortableHeaders) {
      th.querySelector('.pm-sort-indicator')?.remove()
      const { sort } = ctx.state
      const rank = sort.findIndex((rule) => rule.key === key)
      if (rank < 0) continue
      const indicator = th.createSpan({
        text: sort[rank].dir === 'asc' ? ' \u2191' : ' \u2193',
        cls: 'pm-sort-indicator'
      })
      if (sort.length > 1) indicator.createEl('sup', { text: String(rank + 1) })
    }
  }

  const customFields = ctx.scope.customFields()
  for (const id of ctx.columns) {
    const label = viewFieldLabel(id, customFields)
    const th = hrow.createEl('th')
    const width = columnWidth(ctx.fields, id)
    const titleMin = id === 'title' ? ctx.fields.table?.widths?.title : undefined
    if (width !== undefined) th.setCssStyles({ width: `${width}px`, minWidth: `${width}px` })
    else th.setCssStyles({ width: 'auto', minWidth: titleMin === undefined ? '' : `${titleMin}px` })
    const key = SORT_KEYS.find((k) => k === id)
    if (key) {
      th.addClass('pm-table-th-sortable')
      th.setAttribute('role', 'button')
      th.setAttribute('aria-label', `Sort by ${label}`)
      th.createSpan({ text: label })
      sortableHeaders.push({ key, th })
      th.addEventListener('click', (e) => {
        const { sort } = ctx.state
        const at = sort.findIndex((rule) => rule.key === key)
        if (e.shiftKey) {
          if (at >= 0) sort[at] = { key, dir: sort[at].dir === 'asc' ? 'desc' : 'asc' }
          else if (sort.length < MAX_SORT_RULES) sort.push({ key, dir: 'asc' })
        } else {
          const dir = at === 0 && sort[0].dir === 'asc' ? 'desc' : 'asc'
          const rest = sort.filter((rule, i) => i > 0 && rule.key !== key)
          sort.splice(0, sort.length, { key, dir }, ...rest)
        }
        paintSortIndicators()
        refreshTableBody(ctx)
        ctx.onSortChange()
      })
    } else {
      th.setText(label)
    }
    attachColumnResize(th, id, ctx)
  }
  paintSortIndicators()

  // Actions column, which must stay last.
  const actionsTh = hrow.createEl('th')
  actionsTh.setCssStyles({ width: '40px' })

  ctx.state.tableBody = table.createEl('tbody')
  fillTableBody(ctx)

  void remeasureOnceFontsLoad(ctx)

  ctx.state.resizeObserver?.disconnect()
  ctx.state.resizeObserver = new ResizeObserver(() => {
    const before = ctx.state.rowHeight
    calibrateRowHeight(ctx)
    if (ctx.state.rowHeight !== before) return
    const { start, end } = computeWindow(ctx.state)
    if (start === ctx.state.windowStart && end === ctx.state.windowEnd) return
    ctx.state.renderWindow?.()
  })
  ctx.state.resizeObserver.observe(wrapper)
}

/**
 * Dragging a header's right edge sets that column's width in the view; letting go below
 * `HIDE_BELOW` hides the column instead. The title's width is only a minimum, since it
 * fills whatever the other columns leave, and it never hides.
 */
function attachColumnResize(th: HTMLElement, id: string, ctx: TableContext): void {
  th.addClass('pm-table-th-resizable')
  const handle = th.createDiv({ cls: 'pm-table-resize', attr: { 'aria-label': t('table.resizeColumn') } })
  handle.addEventListener('click', (e) => e.stopPropagation())
  handle.addEventListener('pointerdown', (down: PointerEvent) => {
    down.preventDefault()
    down.stopPropagation()
    handle.setPointerCapture(down.pointerId)
    const table = th.closest('table')
    const headers = Array.from(th.parentElement?.children ?? []).filter((cell) => cell.instanceOf(HTMLElement))
    const startStyles = headers.map((cell) => ({ width: cell.style.width, minWidth: cell.style.minWidth }))
    const startTableWidth = table?.offsetWidth ?? 0
    for (const cell of headers) cell.setCssStyles({ width: `${cell.offsetWidth}px`, minWidth: `${cell.offsetWidth}px` })
    const startWidth = th.offsetWidth
    const isTitle = id === 'title'
    let width = startWidth
    th.addClass('is-resizing')
    const move = (e: PointerEvent): void => {
      width = Math.max(isTitle ? TITLE_MIN_WIDTH : 0, Math.round(startWidth + e.clientX - down.clientX))
      th.setCssStyles({ width: `${width}px`, minWidth: `${width}px` })
      table?.setCssStyles({ width: `${startTableWidth + width - startWidth}px` })
      th.toggleClass('is-hiding', width < HIDE_BELOW)
    }
    const up = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      th.removeClass('is-resizing', 'is-hiding')
      headers.forEach((cell, i) => {
        cell.setCssStyles(startStyles[i])
      })
      table?.setCssStyles({ width: '' })
      if (width === startWidth) return
      ctx.fields.table ??= { visible: [...ctx.columns] }
      const list = ctx.fields.table
      if (!isTitle && width < HIDE_BELOW) {
        list.visible = ctx.columns.filter((column) => column !== id)
        if (list.widths) Reflect.deleteProperty(list.widths, id)
      } else if (isTitle && width === TITLE_MIN_WIDTH) {
        if (list.widths) Reflect.deleteProperty(list.widths, id)
      } else {
        list.widths = { ...list.widths, [id]: width }
      }
      tidyFields(ctx.fields, ctx.scope.fieldCatalog())
      ctx.onFieldsChange()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  })
}

export function refreshTableBody(ctx: TableContext): void {
  if (ctx.state.tableBody) {
    fillTableBody(ctx)
  }
}

function fillTableBody(ctx: TableContext): void {
  const tbody = ctx.state.tableBody
  if (!tbody) return

  // Set here rather than at build time: a settings change refills the body without
  // rebuilding the table around it.
  ctx.state.wrapper?.setAttr('data-borders', ctx.lineBorders)

  let flat = flattenTasks(ctx.scope.tasks(), ctx.collapsedIds)
  const hasActiveFilter = isQueryActive(ctx.state.query)
  const filtered = filterTasksFlat(flat, ctx.state.query, ctx.scope.filterContext(personKeyer(ctx.plugin.app)))
  flat = filtered.rows

  const filteredIds = new Set(flat.map((f) => f.task.id))

  // Group by parentId once, O(N), promoting orphans whose parent was filtered out.
  const childrenByParent = new Map<string | null, FlatTask[]>()
  for (const f of flat) {
    let bucket: string | null
    if (f.parentId === null) {
      bucket = null
    } else if (hasActiveFilter && !filteredIds.has(f.parentId)) {
      bucket = null
    } else {
      bucket = f.parentId
    }
    let list = childrenByParent.get(bucket)
    if (!list) {
      list = []
      childrenByParent.set(bucket, list)
    }
    list.push(f)
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => compareTasks(a.task, b.task, ctx.state.sort, ctx.statuses, ctx.priorities))
  }

  const sorted: TableTreeRow[] = []
  const addWithChildren = (parentId: string | null, trail: boolean[]) => {
    const items = childrenByParent.get(parentId)
    if (!items) return
    items.forEach((item, i) => {
      const isLastChild = i === items.length - 1
      sorted.push({ ...item, guides: padGuides(trail, item.depth), isLastChild })
      addWithChildren(item.task.id, childTreeGuides(trail, isLastChild))
    })
  }
  addWithChildren(null, [])

  // When filtering, show all matches regardless of collapsed parent. A filter that keeps
  // each match's family folds the family the way the page says.
  const family = hasActiveFilter && !!ctx.state.query.filter.family
  const fold = family ? familyFolding(ctx, sorted, filtered.matched, filtered.above) : null
  ctx.fold = fold
  const shown = fold
    ? sorted.filter((f) => !fold.hidden.has(f.task.id))
    : hasActiveFilter
      ? sorted
      : sorted.filter((f) => f.visible)
  if (ctx.grouping) {
    const { tasks, display } = groupByProject(shown, ctx.grouping, ctx)
    ctx.state.visibleRows = tasks
    ctx.state.displayRows = display
  } else {
    ctx.state.visibleRows = shown
    ctx.state.displayRows = shown
  }
  ctx.state.renderWindow = () => renderWindowRows(ctx)
  // The data changed, so repaint even if the window bounds happen to match.
  ctx.state.windowStart = -1
  ctx.state.windowEnd = -1
  renderWindowRows(ctx)
}

/** What is folded on a page of matches with their family, and how to fold or open a row. */
export interface Folding {
  folded: ReadonlySet<string>
  hidden: ReadonlySet<string>
  toggle: (task: Task, project: Project) => void
}

/** Matches, such as meetings, opened on a page of matches. They start folded. */
const OPEN_MATCHES_KEY = 'dotxpm-open-matches'
let openMatchesCache: Set<string> | null = null

/** The opened matches, read from storage once and kept; toggles write through. */
function openMatches(app: App): Set<string> {
  if (!openMatchesCache) {
    const saved: unknown = app.loadLocalStorage(OPEN_MATCHES_KEY)
    openMatchesCache = new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [])
  }
  return openMatchesCache
}

/**
 * Folding on a page that shows matches with their family, such as Meetings. A match with
 * tasks under it starts folded and opens on a click, remembered apart from its project's own
 * table. The tasks above a match always stay open, so the match shows. Anything else folds
 * as it does in its project.
 */
function familyFolding(
  ctx: TableContext,
  rows: TableTreeRow[],
  matched: ReadonlySet<string>,
  above: ReadonlySet<string>
): Folding {
  const { app } = ctx.plugin
  const open = openMatches(app)
  const folded = new Set<string>()
  const hidden = new Set<string>()
  // Tree order: a parent always comes before what is under it.
  for (const { task, parentId } of rows) {
    if (parentId !== null && (hidden.has(parentId) || folded.has(parentId))) hidden.add(task.id)
    if (!task.subtasks.length || above.has(task.id)) continue
    if (matched.has(task.id) ? !open.has(task.id) : ctx.collapsedIds.has(task.id)) folded.add(task.id)
  }
  return {
    folded,
    hidden,
    toggle: (task, project) => {
      if (matched.has(task.id)) {
        if (open.has(task.id)) open.delete(task.id)
        else open.add(task.id)
        // Tasks deleted since are let go, so the list holds only what can still open.
        for (const id of open) if (!ctx.plugin.index.task(id)) open.delete(id)
        app.saveLocalStorage(OPEN_MATCHES_KEY, [...open])
        fillTableBody(ctx)
        return
      }
      toggleCollapsed(ctx.plugin.settings, project, task.id)
      safeAsync(async () => {
        await ctx.plugin.saveSettings()
        await ctx.onRefresh()
      })()
    }
  }
}

/**
 * The rows split by the project each task is in, a header before each group, in the order
 * the grouping asks for. A folded group keeps its header and drops its rows.
 */
function groupByProject(
  rows: TableTreeRow[],
  grouping: TableGrouping,
  ctx: TableContext
): { tasks: TableTreeRow[]; display: DisplayRow[] } {
  const byProject = new Map<string, TableTreeRow[]>()
  for (const row of rows) {
    const path = ctx.scope.projectOf(row.task.id)?.filePath ?? ''
    const list = byProject.get(path)
    if (list) list.push(row)
    else byProject.set(path, [row])
  }
  const folded = new Set(grouping.collapsed ?? [])
  const groups = [...byProject.entries()].map(([path, list]) => ({ path, list, ...groupFacts(path, grouping, ctx) }))
  groups.sort((a, b) => a.rank - b.rank || newestFirst(a.last, b.last) || a.title.localeCompare(b.title))
  const tasks: TableTreeRow[] = []
  const display: DisplayRow[] = []
  for (const { path, list, title, detail } of groups) {
    const collapsed = folded.has(path)
    display.push({ group: true, path, title, count: list.length, collapsed, detail })
    if (collapsed) continue
    tasks.push(...list)
    display.push(...list)
  }
  return { tasks, display }
}

/**
 * A project's name, where the order puts it, and what to show for that. By pipeline, clients
 * go by phase, then the ones on hold or lost, then everything else. By last contact, the
 * most recent first and those never contacted last. Equal ranks go by name.
 */
function groupFacts(
  path: string,
  grouping: TableGrouping,
  ctx: TableContext
): { title: string; rank: number; last: string; detail: string } {
  const title = ctx.plugin.index.projectRef(path)?.title ?? (path || t('common.project'))
  const { people } = ctx.plugin
  switch (grouping.order) {
    case 'pipeline': {
      const client = people.client(path)
      if (!client) return { title, rank: PHASES.length + 2, last: '', detail: '' }
      const at = phaseIndex(client.phase)
      return { title, rank: at >= 0 ? at : PHASES.length + 1, last: '', detail: phaseName(client.phase ?? '') }
    }
    case 'contact': {
      const last = people.client(path)?.lastContact ?? people.org(path)?.lastContact ?? ''
      return { title, rank: 0, last, detail: last ? formatDateShort(last) : '' }
    }
    default:
      return { title, rank: 0, last: '', detail: '' }
  }
}

/** A project's header row: a chevron that folds it, its name, how many tasks, and the order's detail. */
function renderGroupRow(tbody: HTMLElement, row: ProjectGroupRow, colCount: number, ctx: TableContext): void {
  const tr = tbody.createEl('tr', { cls: `pm-table-group-row${row.collapsed ? ' is-collapsed' : ''}` })
  const td = tr.createEl('td', { attr: { colspan: String(colCount) } })
  const head = td.createDiv('pm-table-group-head')
  setIcon(head.createSpan('pm-table-group-chevron'), row.collapsed ? 'chevron-right' : 'chevron-down')
  head.createSpan({ cls: 'pm-table-group-title', text: row.title })
  head.createSpan({ cls: 'pm-table-group-count', text: String(row.count) })
  if (row.detail) head.createSpan({ cls: 'pm-table-group-detail', text: row.detail })
  tr.addEventListener('click', () => {
    const grouping = ctx.grouping
    if (!grouping) return
    const folded = new Set(grouping.collapsed ?? [])
    if (folded.has(row.path)) folded.delete(row.path)
    else folded.add(row.path)
    if (folded.size) grouping.collapsed = [...folded]
    else delete grouping.collapsed
    ctx.onGroupingChange()
    fillTableBody(ctx)
  })
}

/**
 * Rows keep their original tree depth for indentation, but a filter can promote a task
 * whose parent was filtered out to the top of the display list. Padding to `depth` keeps
 * the connectors under the title they belong to and leaves the promoted gap blank.
 */
function padGuides(trail: boolean[], depth: number): boolean[] {
  if (trail.length >= depth) return trail.slice(0, depth)
  return [...Array.from<boolean>({ length: depth - trail.length }).fill(false), ...trail]
}

const ROW_OVERSCAN = 8
export const ROW_HEIGHT_ESTIMATE = 36

/** The [start, end) slice of visibleRows to render at the current scroll position. */
function computeWindow(state: TableState): { start: number; end: number } {
  const wrapper = state.wrapper
  if (!wrapper) return { start: 0, end: state.displayRows.length }
  const thead = wrapper.querySelector('thead')
  const headerHeight = thead instanceof HTMLElement ? thead.offsetHeight : 0
  const scrollTop = Math.max(0, wrapper.scrollTop - headerHeight)
  const viewHeight = wrapper.clientHeight || 600

  let start = Math.floor(scrollTop / state.rowHeight) - ROW_OVERSCAN
  if (start < 0) start = 0
  let end = Math.ceil((scrollTop + viewHeight) / state.rowHeight) + ROW_OVERSCAN
  if (end > state.displayRows.length) end = state.displayRows.length
  return { start, end }
}

/** Renders the viewport rows only, bracketed by spacers that keep the scrollbar honest. */
function renderWindowRows(ctx: TableContext): void {
  const { state } = ctx
  const tbody = state.tableBody
  if (!tbody) return

  const rows = state.displayRows
  const colCount = ctx.columns.length + 3
  const { start, end } = computeWindow(state)
  state.windowStart = start
  state.windowEnd = end

  tbody.empty()
  if (start > 0) spacerRow(tbody, colCount, start * state.rowHeight)
  for (let i = start; i < end; i++) {
    const row = rows[i]
    if (isGroupRow(row)) renderGroupRow(tbody, row, colCount, ctx)
    else renderTaskRow(tbody, row, ctx)
  }
  if (end < rows.length) spacerRow(tbody, colCount, (rows.length - end) * state.rowHeight)

  const addRow = tbody.createEl('tr', { cls: 'pm-table-add-row' })
  const addCell = addRow.createEl('td', { attr: { colspan: String(colCount) } })
  renderAddButton(addCell, t('task.add'), (e) => {
    openAddTask(ctx.plugin, ctx.scope, { event: e, onSave: () => ctx.onRefresh() })
  })

  calibrateRowHeight(ctx)
}

/** Fallback font metrics wrap the tags, so rows paint taller until the real font loads. */
async function remeasureOnceFontsLoad(ctx: TableContext): Promise<void> {
  await activeDocument.fonts.ready
  if (ctx.state.tableBody?.isConnected) calibrateRowHeight(ctx)
}

function calibrateRowHeight(ctx: TableContext): void {
  const { state } = ctx
  const tbody = state.tableBody
  if (state.calibrating || !tbody) return

  const rows = Array.from(tbody.querySelectorAll<HTMLElement>('tr[data-task-id]'))
  if (!rows.length) return
  const measured = rows.reduce((total, row) => total + row.offsetHeight, 0) / rows.length
  if (measured <= 0 || Math.abs(measured - state.rowHeight) <= 1) return

  state.rowHeight = measured
  state.calibrating = true
  renderWindowRows(ctx)
  state.calibrating = false
}

function spacerRow(tbody: HTMLElement, colCount: number, height: number): void {
  const tr = tbody.createEl('tr', { cls: 'pm-table-spacer' })
  const td = tr.createEl('td', { attr: { colspan: String(colCount) } })
  td.setCssStyles({ height: `${height}px` })
}

export function updateSelectCheckboxes(state: TableState): void {
  if (!state.tableBody) return
  const rows = state.tableBody.querySelectorAll('tr[data-task-id]')
  for (const row of Array.from(rows)) {
    const id = (row as HTMLElement).dataset.taskId
    if (id === undefined) continue
    const cb = row.querySelector('.pm-select-checkbox')
    if (cb) (cb as HTMLInputElement).checked = state.selectedTaskIds.has(id)
  }
  updateSelectAllCheckbox(state)
}

export function handleTableKeyDown(e: KeyboardEvent, ctx: TableContext): void {
  const active = activeDocument.activeElement
  const isInput =
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.contentEditable === 'true')

  if (e.key === 'Escape') {
    if (isInput) {
      active.blur()
      return
    }
    if (ctx.state.selectedTaskIds.size > 0) {
      ctx.state.selectedTaskIds.clear()
      updateSelectCheckboxes(ctx.state)
      ctx.onSelectionChange()
      return
    }
    ctx.state.selectedTaskId = null
    updateSelectedRow(ctx.state)
    return
  }

  if (isInput) return

  const rows = getVisibleTaskIds(ctx.state)
  if (!rows.length) return

  switch (e.key) {
    case 'ArrowDown':
    case 'j': {
      e.preventDefault()
      const idx = ctx.state.selectedTaskId ? rows.indexOf(ctx.state.selectedTaskId) : -1
      const next = Math.min(idx + 1, rows.length - 1)
      ctx.state.selectedTaskId = rows[next]
      updateSelectedRow(ctx.state)
      break
    }
    case 'ArrowUp':
    case 'k': {
      e.preventDefault()
      const idx = ctx.state.selectedTaskId ? rows.indexOf(ctx.state.selectedTaskId) : rows.length
      const prev = Math.max(idx - 1, 0)
      ctx.state.selectedTaskId = rows[prev]
      updateSelectedRow(ctx.state)
      break
    }
    case 'Enter':
    case 'e': {
      if (!ctx.state.selectedTaskId) return
      e.preventDefault()
      const owner = ctx.scope.projectOf(ctx.state.selectedTaskId)
      const task = owner ? findTaskById(owner, ctx.state.selectedTaskId) : null
      if (owner && task) {
        openTaskModal(ctx.plugin, owner, {
          task,
          host: ctx.taskHost,
          onSave: async () => {
            await ctx.onRefresh()
          }
        })
      }
      break
    }
    case 'Delete':
    case 'Backspace': {
      e.preventDefault()
      if (ctx.state.selectedTaskIds.size > 0) {
        ctx.onBulkDelete()
        break
      }
      if (!ctx.state.selectedTaskId) return
      const id = ctx.state.selectedTaskId
      const currentIdx = rows.indexOf(id)
      const nextIdx = currentIdx < rows.length - 1 ? currentIdx + 1 : currentIdx - 1
      ctx.state.selectedTaskId = nextIdx >= 0 ? rows[nextIdx] : null
      void deleteTask(id, ctx)
      break
    }
  }
}

export function getVisibleTaskIds(state: TableState): string[] {
  return state.visibleRows.map((f) => f.task.id)
}

async function deleteTask(id: string, ctx: TableContext): Promise<void> {
  const owner = ctx.scope.projectOf(id)
  if (!owner) return
  await ctx.plugin.store.deleteTask(owner, id)
  await ctx.onRefresh()
}
