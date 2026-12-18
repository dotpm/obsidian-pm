import { Menu, Notice, setIcon, setTooltip, type Scope } from 'obsidian'
import type PMPlugin from '#main'
import {
  type Task,
  type TaskQuery,
  type ViewFields,
  Temporal,
  dueUrgency,
  flattenTasks,
  formatDate,
  getStatusConfig,
  isTerminalStatus,
  locale,
  matchesQuery,
  shownFields,
  t,
  today
} from '@dotpm/core'
import { personKeyer, type ProjectScope } from '#store'
import {
  type CalendarScale,
  type CalendarSpan,
  type WeekSegment,
  IconButton,
  barAsideText,
  calendarRange,
  daysBetween,
  firstDayOfWeek,
  hiddenPerDay,
  layoutWeek,
  safeAsync,
  shiftAnchor,
  shiftTaskDates,
  showMenuBelow,
  stretchTaskDates,
  taskSpan,
  tasksOnDay
} from '@dotpm/ui'
import { openTaskModal } from '#ui/ModalFactory'
import { buildTaskContextMenu } from '#ui/TaskContextMenu'
import { openAddTask } from './addTask'
import type { SubView } from './SubView'

/** Heights the month grid is sized by; the stylesheet reads them from the custom properties set below. */
const DAY_HEAD = 26
const LANE = 24
const MIN_WEEK_ROW = 96
const MONTH_LANES_FALLBACK = 3

const utc = (date: Temporal.PlainDate): Date => new Date(Date.UTC(date.year, date.month - 1, date.day))

export interface CalendarState {
  scale: CalendarScale
  /** A day on the page shown. */
  anchor: Temporal.PlainDate
}

/** A task being dragged, and the day of it the pointer took hold of. */
interface CalendarDrag {
  task: Task
  grabbed: Temporal.PlainDate
}

/**
 * The tasks in scope laid out on a month, a week or five days: a task with a start and a
 * due date runs across the days between, one with a single date sits on it. Dragging an
 * entry to another day moves its dates and keeps its length; dragging one of its ends
 * moves that date alone.
 */
export class CalendarView implements SubView {
  private gridEl: HTMLElement | null = null
  private drag: CalendarDrag | null = null
  private dropEl: HTMLElement | null = null
  /** Set while an end is dragged, so the entry neither starts a move nor opens on release. */
  private stretching = false
  /** Days per row on the page drawn. */
  private columns = 7
  private lanes = MONTH_LANES_FALLBACK
  private resizeObserver: ResizeObserver | null = null
  private cleanupFns: (() => void)[] = []
  private readonly firstDay = firstDayOfWeek(locale())

  constructor(
    private container: HTMLElement,
    private scope: ProjectScope,
    private plugin: PMPlugin,
    private onRefresh: () => Promise<void>,
    private query: TaskQuery,
    private fields: ViewFields,
    private keyScope: Scope,
    private state: CalendarState,
    /** The page or the scale changed from inside the calendar. */
    private onStateChange: (state: CalendarState) => void
  ) {}

  /** The body is shared with the other modes, so the calendar takes its class away when it goes. */
  destroy(): void {
    this.teardown()
    this.container.removeClass('pm-calendar-view')
  }

  private teardown(): void {
    for (const fn of this.cleanupFns) fn()
    this.cleanupFns = []
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
  }

  /** Moves to the page `step` pages away, or back to today's with 0. */
  go(step: number): void {
    const anchor = step === 0 ? today() : shiftAnchor(this.state.anchor, this.state.scale, step)
    this.setState({ ...this.state, anchor })
  }

  private setState(state: CalendarState): void {
    this.state = state
    this.onStateChange(state)
    this.render()
  }

  render(): void {
    this.teardown()
    this.container.empty()
    this.container.addClass('pm-calendar-view')

    const range = calendarRange(this.state.anchor, this.state.scale, this.firstDay)
    const { spans, undated } = this.visibleSpans()
    this.columns = range.columns
    this.container.setCssProps({ '--pm-cal-cols': String(range.columns) })
    this.renderToolbar(undated)
    this.renderWeekdays(range.start)
    const grid = this.container.createDiv(`pm-cal-grid pm-cal-grid--${this.state.scale}`)
    this.gridEl = grid
    if (this.state.scale === 'month') this.lanes = this.monthLanes(range.weeks.length)
    for (const weekStart of range.weeks) this.renderWeek(grid, weekStart, spans)

    this.registerKeys()
    this.watchSize(range.weeks.length)
  }

  /** The filtered tasks with their days, subtasks included, and how many have no date to sit on. */
  private visibleSpans(): { spans: CalendarSpan[]; undated: number } {
    const ctx = this.scope.filterContext(personKeyer(this.plugin.app))
    const spans: CalendarSpan[] = []
    let undated = 0
    for (const { task } of flattenTasks(this.scope.tasks())) {
      if (!matchesQuery(task, this.query, ctx)) continue
      const span = taskSpan(task)
      if (span) spans.push(span)
      else undated++
    }
    return { spans, undated }
  }

  private renderToolbar(undated: number): void {
    const bar = this.container.createDiv('pm-cal-toolbar')
    const nav = bar.createDiv('pm-cal-nav')
    new IconButton(nav)
      .setIcon('chevron-left')
      .setTooltip(t('calendar.previous'))
      .onClick(() => this.go(-1))
    new IconButton(nav)
      .setIcon('chevron-right')
      .setTooltip(t('calendar.next'))
      .onClick(() => this.go(1))
    bar.createEl('h3', { cls: 'pm-cal-title', text: this.periodTitle() })
    if (undated) bar.createSpan({ cls: 'pm-cal-undated', text: t('calendar.undated', { count: undated }) })
  }

  /** "December 2026", or the first and last day shown. */
  private periodTitle(): string {
    const { anchor, scale } = this.state
    if (scale === 'month') {
      return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(anchor))
    }
    const range = calendarRange(anchor, scale, this.firstDay)
    const format = new Intl.DateTimeFormat(locale(), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
    return format.formatRange(utc(range.start), utc(range.end))
  }

  private renderWeekdays(start: Temporal.PlainDate): void {
    const row = this.container.createDiv('pm-cal-weekdays')
    const format = new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' })
    for (let i = 0; i < this.columns; i++) {
      const day = start.add({ days: i })
      const cell = row.createDiv({ cls: 'pm-cal-weekday', text: format.format(utc(day)) })
      if (day.dayOfWeek >= 6) cell.addClass('pm-cal-weekday--weekend')
    }
  }

  /** How many lanes fit in a month's week row at the pane's height, keeping one row for "more". */
  private monthLanes(weeks: number): number {
    const height = this.gridEl?.clientHeight ?? 0
    if (!height) return MONTH_LANES_FALLBACK
    const row = Math.max(MIN_WEEK_ROW, Math.floor(height / weeks))
    return Math.max(1, Math.floor((row - DAY_HEAD) / LANE) - 1)
  }

  /** A taller or shorter pane fits a different number of lanes in a month, so it draws again when that changes. */
  private watchSize(weeks: number): void {
    if (this.state.scale !== 'month' || !this.gridEl || typeof ResizeObserver === 'undefined') return
    let frame: number | null = null
    this.resizeObserver = new ResizeObserver(() => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        if (this.monthLanes(weeks) !== this.lanes) this.render()
      })
    })
    this.resizeObserver.observe(this.gridEl)
    this.cleanupFns.push(() => {
      if (frame !== null) window.cancelAnimationFrame(frame)
    })
  }

  private renderWeek(grid: HTMLElement, weekStart: Temporal.PlainDate, spans: CalendarSpan[]): void {
    const segments = layoutWeek(spans, weekStart, this.columns)
    const month = this.state.scale === 'month'
    // A week shows every lane it uses, and at least one, since the grid needs a row to repeat.
    const used = segments.reduce((most, segment) => Math.max(most, segment.lane + 1), 1)
    const lanes = month ? this.lanes : used
    const row = grid.createDiv('pm-cal-week')
    row.setCssProps({
      '--pm-cal-lanes': String(lanes),
      '--pm-cal-head': `${DAY_HEAD}px`,
      '--pm-cal-lane': `${LANE}px`
    })

    const days: HTMLElement[] = []
    for (let col = 0; col < this.columns; col++) days.push(this.renderDay(row, weekStart.add({ days: col }), col))

    for (const segment of segments) {
      if (segment.lane < lanes) this.renderEntry(row, segment, weekStart)
    }
    if (month) {
      hiddenPerDay(segments, lanes, this.columns).forEach((hidden, col) => {
        if (hidden) this.renderMore(row, segments, col, lanes, hidden)
      })
    }
    this.attachDrop(row, weekStart, days)
  }

  private renderDay(row: HTMLElement, day: Temporal.PlainDate, col: number): HTMLElement {
    const iso = day.toString()
    const cell = row.createDiv('pm-cal-day')
    cell.setCssProps({ '--pm-cal-col': String(col + 1) })
    cell.dataset.date = iso
    if (this.state.scale === 'month' && day.month !== this.state.anchor.month) cell.addClass('pm-cal-day--outside')
    if (day.dayOfWeek >= 6 || this.plugin.settings.holidays.includes(iso)) cell.addClass('pm-cal-day--off')
    const isToday = day.equals(today())
    if (isToday) cell.addClass('pm-cal-day--today')

    const head = cell.createDiv('pm-cal-day-head')
    const label =
      day.day === 1 && this.state.scale === 'month'
        ? new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(utc(day))
        : String(day.day)
    const number = head.createSpan({ cls: 'pm-cal-day-number', text: label })
    if (this.state.scale === 'month') {
      number.addClass('pm-cal-day-number--link')
      number.setAttr('role', 'button')
      number.setAttr('tabindex', '0')
      setTooltip(number, formatDate(iso))
      const openWeek = (): void => this.setState({ scale: 'week', anchor: day })
      number.addEventListener('click', openWeek)
      number.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        openWeek()
      })
    }

    const add = new IconButton(head)
      .setIcon('plus')
      .setTooltip(t('calendar.addOn', { date: formatDate(iso) }))
      .setRevealOnHover(true)
    add.el.addClass('pm-cal-day-add')
    add.onClick((e) => this.addTask(iso, e))
    cell.addEventListener('dblclick', (e) => {
      if (e.target === cell || e.target === head) this.addTask(iso, e)
    })
    return cell
  }

  private addTask(iso: string, e: MouseEvent): void {
    openAddTask(this.plugin, this.scope, {
      event: e,
      defaults: { start: iso, due: iso },
      onSave: () => this.onRefresh()
    })
  }

  private renderEntry(row: HTMLElement, segment: WeekSegment, weekStart: Temporal.PlainDate): void {
    const { task } = segment
    const statuses = this.scope.config.statuses
    const color = getStatusConfig(statuses, task.status)?.color
    const entry = row.createDiv('pm-cal-entry')
    entry.setCssProps({
      '--pm-cal-col': String(segment.col + 1),
      '--pm-cal-span': String(segment.span),
      '--pm-cal-row': String(segment.lane + 2)
    })
    if (color) entry.setCssProps({ '--pm-cal-color': color })
    entry.toggleClass('pm-cal-entry--before', segment.continuesBefore)
    entry.toggleClass('pm-cal-entry--after', segment.continuesAfter)
    entry.toggleClass('pm-cal-entry--done', isTerminalStatus(task.status, statuses))
    entry.toggleClass('pm-cal-entry--overdue', dueUrgency(task, statuses) === 'overdue')
    entry.toggleClass('pm-cal-entry--milestone', task.type === 'milestone')

    const fields = shownFields(this.fields, 'calendar', this.scope.fieldCatalog())
    if (task.type === 'milestone') setIcon(entry.createSpan('pm-cal-entry-icon'), 'diamond')
    const owner = this.scope.isMulti ? this.scope.projectOf(task.id) : null
    if (owner && fields.includes('project')) {
      const dot = entry.createSpan('pm-cal-entry-project')
      dot.setCssProps({ '--pm-cal-project': owner.color })
    }
    entry.createSpan({ cls: 'pm-cal-entry-title', text: task.title })
    const aside = barAsideText(
      task,
      fields.filter((id) => id !== 'title' && id !== 'project'),
      {
        statuses,
        priorities: this.scope.config.priorities,
        customFields: this.scope.customFields()
      }
    )
    if (aside) entry.createSpan({ cls: 'pm-cal-entry-aside', text: aside })
    setTooltip(entry, this.tooltip(task, owner?.title))

    entry.setAttr('role', 'button')
    entry.setAttr('tabindex', '0')
    entry.draggable = true
    if (task.type !== 'milestone') {
      if (!segment.continuesBefore) this.renderStretchHandle(entry, task, 'start')
      if (!segment.continuesAfter) this.renderStretchHandle(entry, task, 'end')
    }
    entry.addEventListener('click', () => {
      if (!this.stretching) this.openTask(task)
    })
    entry.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      this.openTask(task)
    })
    entry.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.openContextMenu(task, e)
    })
    entry.addEventListener('dragstart', (e) => {
      if (this.stretching) {
        e.preventDefault()
        return
      }
      // The day under the pointer is the one that lands on the drop target.
      const rect = entry.getBoundingClientRect()
      const offset = Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * segment.span)
      const col = segment.col + Math.min(segment.span - 1, Math.max(0, offset))
      this.drag = { task, grabbed: weekStart.add({ days: col }) }
      e.dataTransfer?.setData('text/plain', task.title)
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
      entry.addClass('pm-cal-entry--dragging')
    })
    entry.addEventListener('dragend', () => {
      entry.removeClass('pm-cal-entry--dragging')
      this.drag = null
      this.setDropTarget(null)
    })
  }

  private tooltip(task: Task, project: string | undefined): string {
    const lines = [task.title]
    if (project) lines.push(project)
    if (task.type === 'milestone') lines.push(t('gantt.tooltipDate', { date: formatDate(task.due || task.start) }))
    else {
      if (task.start) lines.push(t('gantt.tooltipStart', { date: formatDate(task.start) }))
      if (task.due) lines.push(t('gantt.tooltipDue', { date: formatDate(task.due) }))
    }
    return lines.join('\n')
  }

  private renderMore(row: HTMLElement, segments: WeekSegment[], col: number, lanes: number, hidden: number): void {
    const more = row.createEl('button', { cls: 'pm-cal-more', text: t('calendar.more', { count: hidden }) })
    more.setCssProps({ '--pm-cal-col': String(col + 1), '--pm-cal-row': String(lanes + 2) })
    more.addEventListener('click', () => {
      const menu = new Menu()
      for (const task of tasksOnDay(segments, col)) {
        menu.addItem((item) =>
          item
            .setTitle(task.title)
            .setIcon(task.type === 'milestone' ? 'diamond' : 'circle')
            .onClick(() => this.openTask(task))
        )
      }
      showMenuBelow(menu, more)
    })
  }

  /** A week row takes drops for all its days, working out the day from where the pointer is. */
  private attachDrop(row: HTMLElement, weekStart: Temporal.PlainDate, days: HTMLElement[]): void {
    const colAt = (e: DragEvent): number => {
      const rect = row.getBoundingClientRect()
      const col = Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * this.columns)
      return Math.min(this.columns - 1, Math.max(0, col))
    }
    row.addEventListener('dragover', (e) => {
      if (!this.drag) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      this.setDropTarget(days[colAt(e)])
    })
    row.addEventListener('dragleave', (e) => {
      if (!row.contains(e.relatedTarget as Node | null)) this.setDropTarget(null)
    })
    row.addEventListener(
      'drop',
      safeAsync(async (e: DragEvent) => {
        const drag = this.drag
        this.drag = null
        this.setDropTarget(null)
        if (!drag) return
        e.preventDefault()
        const days = daysBetween(drag.grabbed, weekStart.add({ days: colAt(e) }))
        if (days) await this.saveDates(drag.task, shiftTaskDates(drag.task, days))
      })
    )
  }

  private setDropTarget(el: HTMLElement | null): void {
    if (this.dropEl === el) return
    this.dropEl?.removeClass('pm-cal-day--drop')
    this.dropEl = el
    el?.addClass('pm-cal-day--drop')
  }

  /** A grip on an end of the entry: dragging it to another day moves that date alone. */
  private renderStretchHandle(entry: HTMLElement, task: Task, edge: 'start' | 'end'): void {
    const handle = entry.createDiv(`pm-cal-stretch pm-cal-stretch--${edge}`)
    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      // Holding the default back keeps the entry from starting a move instead.
      e.preventDefault()
      e.stopPropagation()
      this.startStretch(entry, task, edge)
    })
  }

  /** Follows the pointer from day to day, shading the days the task would cover, and saves on release. */
  private startStretch(entry: HTMLElement, task: Task, edge: 'start' | 'end'): void {
    const span = taskSpan(task)
    if (!span) return
    const held = edge === 'start' ? span.start.toString() : span.end.toString()
    let target: Temporal.PlainDate | null = null
    this.stretching = true
    entry.addClass('pm-cal-entry--stretching')
    activeDocument.body.addClass('pm-cal-stretching')

    const onMove = (e: MouseEvent): void => {
      const day = this.dayAt(e.clientX, e.clientY)
      if (!day) return
      target = day
      this.shadeRange(stretchTaskDates(task, edge, day))
    }
    const finish = (): void => {
      activeDocument.removeEventListener('mousemove', onMove)
      activeDocument.removeEventListener('mouseup', onUp)
      activeDocument.body.removeClass('pm-cal-stretching')
      entry.removeClass('pm-cal-entry--stretching')
      this.shadeRange(null)
      // The click that follows the release lands on the entry; let it pass before entries open again.
      window.setTimeout(() => (this.stretching = false), 0)
    }
    const onUp = safeAsync(async () => {
      finish()
      const patch = target && stretchTaskDates(task, edge, target)
      const moved = patch && (edge === 'start' ? patch.start : patch.due) !== held
      if (patch && moved) await this.saveDates(task, patch)
    })
    activeDocument.addEventListener('mousemove', onMove)
    activeDocument.addEventListener('mouseup', onUp)
    this.cleanupFns.push(finish)
  }

  /** The day of the calendar under a point, read from the day cell beneath any entries there. */
  private dayAt(x: number, y: number): Temporal.PlainDate | null {
    const cell = activeDocument
      .elementsFromPoint(x, y)
      .find((el) => el.classList.contains('pm-cal-day') && this.container.contains(el))
    const iso = cell instanceof HTMLElement ? cell.dataset.date : undefined
    return iso ? Temporal.PlainDate.from(iso) : null
  }

  /** Shades the days from `range.start` to `range.due`, or clears the shading. */
  private shadeRange(range: Pick<Task, 'start' | 'due'> | null): void {
    for (const cell of Array.from(this.container.querySelectorAll<HTMLElement>('.pm-cal-day'))) {
      const iso = cell.dataset.date ?? ''
      cell.toggleClass('pm-cal-day--range', !!range && range.start <= iso && iso <= range.due)
    }
  }

  /** Writes new dates for the task, as one step undo can take back. */
  private async saveDates(task: Task, patch: Pick<Task, 'start' | 'due'>): Promise<void> {
    const owner = this.scope.projectOf(task.id)
    if (!owner) return
    const taskId = task.id
    const before = { start: task.start, due: task.due }
    const { store } = this.plugin
    try {
      await store.updateTask(owner, taskId, patch)
    } catch (err) {
      new Notice(t('gantt.saveDateFailed'))
      console.error('CalendarView: saving task dates failed', err)
      return
    }
    this.plugin.pushUndo({
      undo: async () => {
        await store.updateTask(owner, taskId, before)
        if (store.configFor(owner).autoSchedule) new Notice(t('gantt.datesReverted'))
        await this.onRefresh()
      },
      redo: async () => {
        await store.updateTask(owner, taskId, patch)
        await store.scheduleAfterChange(owner, taskId)
        await this.onRefresh()
      }
    })
    await store.scheduleAfterChange(owner, taskId)
    await this.onRefresh()
  }

  private openTask(task: Task): void {
    const owner = this.scope.projectOf(task.id)
    if (!owner) return
    openTaskModal(this.plugin, owner, { task, onSave: () => this.onRefresh() })
  }

  private openContextMenu(task: Task, e: MouseEvent): void {
    const owner = this.scope.projectOf(task.id)
    if (!owner) return
    const menu = new Menu()
    buildTaskContextMenu(menu, task, { plugin: this.plugin, project: owner, onRefresh: this.onRefresh })
    menu.showAtMouseEvent(e)
  }

  private registerKeys(): void {
    const undo = (): boolean => {
      void this.plugin.undoLastAction()
      return false
    }
    const redo = (): boolean => {
      void this.plugin.redoLastAction()
      return false
    }
    const handlers = [
      this.keyScope.register(['Mod'], 'z', undo),
      this.keyScope.register(['Mod', 'Shift'], 'z', redo),
      this.keyScope.register(['Mod'], 'y', redo)
    ]
    this.cleanupFns.push(() => {
      for (const handler of handlers) this.keyScope.unregister(handler)
    })
  }
}
