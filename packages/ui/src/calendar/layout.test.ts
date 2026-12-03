import { describe, expect, it } from 'vitest'
import { makeTask, Temporal } from '@dotpm/core'
import {
  calendarRange,
  firstDayOfWeek,
  hiddenPerDay,
  layoutWeek,
  shiftAnchor,
  shiftTaskDates,
  startOfWeek,
  stretchTaskDates,
  taskSpan,
  tasksOnDay,
  type CalendarSpan
} from './layout'

const date = (iso: string) => Temporal.PlainDate.from(iso)
const spans = (...tasks: Parameters<typeof makeTask>[0][]): CalendarSpan[] =>
  tasks.map((overrides) => taskSpan(makeTask(overrides))).filter((span): span is CalendarSpan => !!span)

describe('firstDayOfWeek', () => {
  it('starts the week on Monday in Spain and on Sunday in the US', () => {
    expect(firstDayOfWeek('es')).toBe(1)
    expect(firstDayOfWeek('en-US')).toBe(7)
  })

  it('falls back to Monday for a tag it cannot read', () => {
    expect(firstDayOfWeek('not a tag')).toBe(1)
  })
})

describe('startOfWeek', () => {
  it('goes back to the first day of the week', () => {
    // 2026-12-03 is a Thursday.
    expect(startOfWeek(date('2026-12-03'), 1).toString()).toBe('2026-11-30')
    expect(startOfWeek(date('2026-12-03'), 7).toString()).toBe('2026-11-29')
  })

  it('keeps a date that already starts the week', () => {
    expect(startOfWeek(date('2026-11-30'), 1).toString()).toBe('2026-11-30')
  })
})

describe('calendarRange', () => {
  it('covers the whole month in whole weeks', () => {
    const range = calendarRange(date('2026-12-17'), 'month', 1)
    expect(range.start.toString()).toBe('2026-11-30')
    expect(range.end.toString()).toBe('2027-01-03')
    expect(range.weeks.map(String)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'])
  })

  it('takes six rows for a month that needs them', () => {
    // August 2026 starts on a Saturday and has 31 days.
    expect(calendarRange(date('2026-08-10'), 'month', 1).weeks).toHaveLength(6)
  })

  it('shows five days from the anchor in one row', () => {
    const range = calendarRange(date('2026-12-03'), 'fiveDays', 1)
    expect(range.weeks.map(String)).toEqual(['2026-12-03'])
    expect(range.end.toString()).toBe('2026-12-07')
    expect(range.columns).toBe(5)
  })

  it('shows one week around the anchor', () => {
    const range = calendarRange(date('2026-12-03'), 'week', 7)
    expect(range.weeks.map(String)).toEqual(['2026-11-29'])
    expect(range.end.toString()).toBe('2026-12-05')
  })
})

describe('shiftAnchor', () => {
  it('moves a month from the first of the month, so short months are not skipped', () => {
    expect(shiftAnchor(date('2026-01-31'), 'month', 1).toString()).toBe('2026-02-01')
    expect(shiftAnchor(date('2026-03-31'), 'month', -1).toString()).toBe('2026-02-01')
  })

  it('moves a week by seven days', () => {
    expect(shiftAnchor(date('2026-12-03'), 'week', -1).toString()).toBe('2026-11-26')
  })

  it('moves five days at a time', () => {
    expect(shiftAnchor(date('2026-12-03'), 'fiveDays', 1).toString()).toBe('2026-12-08')
    expect(shiftAnchor(date('2026-12-03'), 'fiveDays', -1).toString()).toBe('2026-11-28')
  })
})

describe('taskSpan', () => {
  it('runs from start to due', () => {
    const span = taskSpan(makeTask({ start: '2026-12-01', due: '2026-12-04' }))
    expect([span?.start.toString(), span?.end.toString()]).toEqual(['2026-12-01', '2026-12-04'])
  })

  it('takes the one date a task has', () => {
    expect(taskSpan(makeTask({ start: '', due: '2026-12-04' }))?.start.toString()).toBe('2026-12-04')
    expect(taskSpan(makeTask({ start: '2026-12-02', due: '' }))?.end.toString()).toBe('2026-12-02')
  })

  it('puts a milestone on its due date alone', () => {
    const span = taskSpan(makeTask({ type: 'milestone', start: '2026-12-01', due: '2026-12-04' }))
    expect([span?.start.toString(), span?.end.toString()]).toEqual(['2026-12-04', '2026-12-04'])
  })

  it('reads a due date before the start as the due date alone', () => {
    const span = taskSpan(makeTask({ start: '2026-12-09', due: '2026-12-04' }))
    expect([span?.start.toString(), span?.end.toString()]).toEqual(['2026-12-04', '2026-12-04'])
  })

  it('leaves out a task without dates', () => {
    expect(taskSpan(makeTask({ start: '', due: '' }))).toBeNull()
    expect(taskSpan(makeTask({ start: 'soon', due: '' }))).toBeNull()
  })
})

describe('layoutWeek', () => {
  const week = date('2026-11-30')

  it('cuts a task to the week and says which ends run on', () => {
    const [segment] = layoutWeek(spans({ start: '2026-11-25', due: '2026-12-02' }), week)
    expect(segment).toMatchObject({ col: 0, span: 3, lane: 0, continuesBefore: true, continuesAfter: false })
    const [after] = layoutWeek(spans({ start: '2026-12-05', due: '2026-12-12' }), week)
    expect(after).toMatchObject({ col: 5, span: 2, continuesBefore: false, continuesAfter: true })
  })

  it('cuts a task at the last of fewer columns', () => {
    const [segment] = layoutWeek(spans({ start: '2026-12-04', due: '2026-12-09' }), date('2026-12-03'), 5)
    expect(segment).toMatchObject({ col: 1, span: 4, continuesBefore: false, continuesAfter: true })
    expect(layoutWeek(spans({ start: '', due: '2026-12-08' }), date('2026-12-03'), 5)).toEqual([])
  })

  it('leaves out tasks outside the week', () => {
    expect(
      layoutWeek(spans({ start: '2026-11-20', due: '2026-11-29' }, { start: '', due: '2026-12-07' }), week)
    ).toEqual([])
  })

  it('stacks overlapping tasks and reuses a lane once it is free', () => {
    const segments = layoutWeek(
      spans(
        { title: 'long', start: '2026-11-30', due: '2026-12-03' },
        { title: 'overlap', start: '2026-12-01', due: '2026-12-01' },
        { title: 'after', start: '2026-12-04', due: '2026-12-05' }
      ),
      week
    )
    const lanes = Object.fromEntries(segments.map((s) => [s.task.title, s.lane]))
    expect(lanes).toEqual({ long: 0, overlap: 1, after: 0 })
  })

  it('puts the longer of two tasks starting together on top', () => {
    const segments = layoutWeek(
      spans(
        { title: 'short', start: '2026-12-01', due: '2026-12-01' },
        { title: 'long', start: '2026-12-01', due: '2026-12-03' }
      ),
      week
    )
    expect(segments.map((s) => [s.task.title, s.lane])).toEqual([
      ['long', 0],
      ['short', 1]
    ])
  })
})

describe('hiddenPerDay and tasksOnDay', () => {
  const segments = layoutWeek(
    spans(
      { title: 'a', start: '2026-11-30', due: '2026-12-02' },
      { title: 'b', start: '2026-12-01', due: '2026-12-01' },
      { title: 'c', start: '2026-12-01', due: '2026-12-02' }
    ),
    date('2026-11-30')
  )

  it('counts the tasks each day has past the lanes shown', () => {
    expect(hiddenPerDay(segments, 1)).toEqual([0, 2, 1, 0, 0, 0, 0])
    expect(hiddenPerDay(segments, 3)).toEqual([0, 0, 0, 0, 0, 0, 0])
  })

  it('counts one entry per column of a shorter row', () => {
    expect(hiddenPerDay([], 1, 5)).toEqual([0, 0, 0, 0, 0])
  })

  it('lists the tasks on a day from the top lane down', () => {
    expect(tasksOnDay(segments, 1).map((task) => task.title)).toEqual(['a', 'c', 'b'])
    expect(tasksOnDay(segments, 5)).toEqual([])
  })
})

describe('shiftTaskDates', () => {
  it('moves both dates and keeps the length', () => {
    expect(shiftTaskDates(makeTask({ start: '2026-12-30', due: '2027-01-02' }), 3)).toEqual({
      start: '2027-01-02',
      due: '2027-01-05'
    })
  })

  it('leaves an unset date unset', () => {
    expect(shiftTaskDates(makeTask({ start: '', due: '2026-12-04' }), -2)).toEqual({ start: '', due: '2026-12-02' })
  })
})

describe('stretchTaskDates', () => {
  it('moves the end it drags and keeps the other', () => {
    const task = makeTask({ start: '2026-12-01', due: '2026-12-04' })
    expect(stretchTaskDates(task, 'end', date('2026-12-08'))).toEqual({ start: '2026-12-01', due: '2026-12-08' })
    expect(stretchTaskDates(task, 'start', date('2026-11-28'))).toEqual({ start: '2026-11-28', due: '2026-12-04' })
  })

  it('stops at the other end, leaving a one-day task', () => {
    const task = makeTask({ start: '2026-12-01', due: '2026-12-04' })
    expect(stretchTaskDates(task, 'start', date('2026-12-09'))).toEqual({ start: '2026-12-04', due: '2026-12-04' })
    expect(stretchTaskDates(task, 'end', date('2026-11-20'))).toEqual({ start: '2026-12-01', due: '2026-12-01' })
  })

  it('gives a task with one date both', () => {
    expect(stretchTaskDates(makeTask({ start: '', due: '2026-12-04' }), 'end', date('2026-12-06'))).toEqual({
      start: '2026-12-04',
      due: '2026-12-06'
    })
    expect(stretchTaskDates(makeTask({ start: '2026-12-04', due: '' }), 'start', date('2026-12-02'))).toEqual({
      start: '2026-12-02',
      due: '2026-12-04'
    })
  })

  it('leaves milestones and undated tasks alone', () => {
    expect(stretchTaskDates(makeTask({ type: 'milestone', due: '2026-12-04' }), 'end', date('2026-12-06'))).toBeNull()
    expect(stretchTaskDates(makeTask({ start: '', due: '' }), 'end', date('2026-12-06'))).toBeNull()
  })
})
