import { type Task, Temporal, parsePlainDate } from '@dotpm/core'

/** How much of the calendar shows at once: a month of weeks, or a single week. */
export type CalendarScale = 'month' | 'week'
export const CALENDAR_SCALES: CalendarScale[] = ['month', 'week']

/** Temporal's numbering: Monday is 1, Sunday is 7. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

interface WeekInfo {
  firstDay?: number
}
interface LocaleWithWeekInfo {
  getWeekInfo?: () => WeekInfo
  weekInfo?: WeekInfo
}

/** The day a week starts on where `tag` is spoken, or Monday when the runtime can't tell. */
export function firstDayOfWeek(tag: string): Weekday {
  try {
    const loc = new Intl.Locale(tag) as unknown as LocaleWithWeekInfo
    const day = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay
    if (typeof day === 'number' && day >= 1 && day <= 7) return day as Weekday
  } catch {
    // An unknown tag falls through to Monday.
  }
  return 1
}

export function startOfWeek(date: Temporal.PlainDate, firstDay: Weekday): Temporal.PlainDate {
  return date.subtract({ days: (date.dayOfWeek - firstDay + 7) % 7 })
}

/** The days a calendar page shows: whole weeks covering the month or the week around `anchor`. */
export interface CalendarRange {
  start: Temporal.PlainDate
  /** The last day shown, inclusive. */
  end: Temporal.PlainDate
  /** The first day of each week row, in order. */
  weeks: Temporal.PlainDate[]
}

export function calendarRange(anchor: Temporal.PlainDate, scale: CalendarScale, firstDay: Weekday): CalendarRange {
  const first = scale === 'month' ? anchor.with({ day: 1 }) : anchor
  const last = scale === 'month' ? anchor.with({ day: anchor.daysInMonth }) : anchor
  const start = startOfWeek(first, firstDay)
  const weeks: Temporal.PlainDate[] = []
  for (let week = start; Temporal.PlainDate.compare(week, last) <= 0; week = week.add({ days: 7 })) {
    weeks.push(week)
  }
  return { start, end: weeks[weeks.length - 1].add({ days: 6 }), weeks }
}

/** The page before (`step` -1) or after (`step` 1) the one `anchor` is on. */
export function shiftAnchor(anchor: Temporal.PlainDate, scale: CalendarScale, step: number): Temporal.PlainDate {
  return scale === 'month' ? anchor.with({ day: 1 }).add({ months: step }) : anchor.add({ weeks: step })
}

/** The days a task covers on a calendar: start to due, or the one date it has. */
export interface CalendarSpan {
  task: Task
  start: Temporal.PlainDate
  /** Inclusive. */
  end: Temporal.PlainDate
}

/** Null for a task with no usable date. A due date before the start counts as the due date alone. */
export function taskSpan(task: Task): CalendarSpan | null {
  const start = parsePlainDate(task.start)
  const due = parsePlainDate(task.due)
  if (task.type === 'milestone') {
    const day = due ?? start
    return day ? { task, start: day, end: day } : null
  }
  if (start && due) {
    return Temporal.PlainDate.compare(start, due) <= 0 ? { task, start, end: due } : { task, start: due, end: due }
  }
  const day = start ?? due
  return day ? { task, start: day, end: day } : null
}

/** One task's piece of one week row. */
export interface WeekSegment {
  task: Task
  /** The column it starts in, 0 to 6. */
  col: number
  /** How many columns it covers, 1 to 7. */
  span: number
  /** The row inside the week it sits on, from 0, so overlapping tasks stack instead of covering each other. */
  lane: number
  /** The task started before this week. */
  continuesBefore: boolean
  /** The task runs on past this week. */
  continuesAfter: boolean
}

/** Days from `from` to `to`, negative when `to` comes first. */
export const daysBetween = (from: Temporal.PlainDate, to: Temporal.PlainDate): number =>
  from.until(to, { largestUnit: 'day' }).days

/** Earlier first, then longer first so long bars keep to the top, then the order given. */
function compareSpans(a: CalendarSpan, b: CalendarSpan): number {
  return Temporal.PlainDate.compare(a.start, b.start) || daysBetween(b.start, b.end) - daysBetween(a.start, a.end) || 0
}

/**
 * The pieces of `spans` that fall in the week starting `weekStart`, each on the lowest lane
 * free across all the days it covers.
 */
export function layoutWeek(spans: CalendarSpan[], weekStart: Temporal.PlainDate): WeekSegment[] {
  const weekEnd = weekStart.add({ days: 6 })
  const inWeek = spans
    .filter(
      (span) =>
        Temporal.PlainDate.compare(span.end, weekStart) >= 0 && Temporal.PlainDate.compare(span.start, weekEnd) <= 0
    )
    .sort(compareSpans)
  /** For each lane, the last column taken so far. */
  const laneEnds: number[] = []
  return inWeek.map((span) => {
    const continuesBefore = Temporal.PlainDate.compare(span.start, weekStart) < 0
    const continuesAfter = Temporal.PlainDate.compare(span.end, weekEnd) > 0
    const col = continuesBefore ? 0 : daysBetween(weekStart, span.start)
    const last = continuesAfter ? 6 : daysBetween(weekStart, span.end)
    let lane = laneEnds.findIndex((end) => end < col)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = last
    return { task: span.task, col, span: last - col + 1, lane, continuesBefore, continuesAfter }
  })
}

/** How many segments past `lanes` cover each of the week's seven columns. */
export function hiddenPerDay(segments: WeekSegment[], lanes: number): number[] {
  const hidden = [0, 0, 0, 0, 0, 0, 0]
  for (const segment of segments) {
    if (segment.lane < lanes) continue
    for (let col = segment.col; col < segment.col + segment.span; col++) hidden[col]++
  }
  return hidden
}

/** The tasks covering column `col` of a week, in lane order. */
export function tasksOnDay(segments: WeekSegment[], col: number): Task[] {
  return segments
    .filter((segment) => segment.col <= col && col < segment.col + segment.span)
    .sort((a, b) => a.lane - b.lane)
    .map((segment) => segment.task)
}

/** The task's dates moved by `days`, keeping its length; only the dates it has move. */
export function shiftTaskDates(task: Task, days: number): Pick<Task, 'start' | 'due'> {
  const move = (iso: string): string => parsePlainDate(iso)?.add({ days }).toString() ?? iso
  return { start: move(task.start), due: move(task.due) }
}
