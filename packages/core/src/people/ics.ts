/**
 * Reading a calendar's iCal feed, as much as a meeting needs from it. Pulling only: nothing
 * here writes back.
 */
import { Temporal } from '../dates'

/** One event from the feed. */
export interface CalendarEvent {
  uid: string
  title: string
  /** `YYYY-MM-DD`, in local time for a timed event. */
  date: string
  /** `HH:MM` in local time; empty for an all-day event. */
  time: string
  /** How long it lasts in minutes; null for an all-day event. */
  minutes: number | null
  cancelled: boolean
  /** A repeating event, or one changed occurrence of one. Not turned into meetings. */
  recurring: boolean
  /** The guests' and organiser's email addresses, lower-cased. */
  emails: string[]
}

interface Property {
  name: string
  params: Record<string, string>
  value: string
}

/** Splits `NAME;PARAM=x;PARAM="y:z":value` at the first colon outside quotes. */
function parseLine(line: string): Property | null {
  let quoted = false
  let colon = -1
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') quoted = !quoted
    else if (ch === ':' && !quoted) {
      colon = i
      break
    }
  }
  if (colon < 0) return null
  const [name, ...rawParams] = line.slice(0, colon).split(';')
  const params: Record<string, string> = {}
  for (const param of rawParams) {
    const eq = param.indexOf('=')
    if (eq > 0) params[param.slice(0, eq).toUpperCase()] = param.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) }
}

function unescapeText(value: string): string {
  return value
    .replace(/\\n/gi, ' ')
    .replace(/\\([,;\\])/g, '$1')
    .trim()
}

interface Moment {
  date: string
  time: string
  /** The moment itself, for working out a length; null for an all-day date. */
  at: Temporal.ZonedDateTime | null
}

/** A `DTSTART` or `DTEND`: all-day, in UTC, in a named zone, or floating (taken as local). */
function parseMoment(prop: Property): Moment | null {
  const v = prop.value.trim()
  const day = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (day || prop.params.VALUE === 'DATE') {
    const m = day ?? /^(\d{4})(\d{2})(\d{2})/.exec(v)
    if (!m) return null
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: '', at: null }
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v)
  if (!m) return null
  const [year, month, day2, hour, minute, second] = m.slice(1, 7).map(Number)
  let wall: Temporal.PlainDateTime
  try {
    wall = Temporal.PlainDateTime.from({ year, month, day: day2, hour, minute, second }, { overflow: 'reject' })
  } catch {
    return null
  }
  const local = Temporal.Now.timeZoneId()
  let at: Temporal.ZonedDateTime | null = null
  if (m[7] === 'Z') at = wall.toZonedDateTime('UTC')
  else if (prop.params.TZID) at = inZone(wall, prop.params.TZID)
  at ??= wall.toZonedDateTime(local)
  const here = at.withTimeZone(local)
  return { date: here.toPlainDate().toString(), time: here.toPlainTime().toString({ smallestUnit: 'minute' }), at }
}

/** A wall-clock time in a named zone, or null when the zone is unknown. */
function inZone(wall: Temporal.PlainDateTime, zone: string): Temporal.ZonedDateTime | null {
  try {
    return wall.toZonedDateTime(zone)
  } catch {
    return null
  }
}

/** How long from `start`, in minutes: to `end`, or for an ISO `duration` such as `PT1H30M`. */
function lengthOf(start: Temporal.ZonedDateTime, end: Moment | null, duration: string | undefined): number | null {
  try {
    if (end?.at) return Math.round(start.until(end.at).total({ unit: 'minute' }))
    if (!duration) return null
    return Math.round(Temporal.Duration.from(duration.trim()).total({ unit: 'minute', relativeTo: start }))
  } catch {
    return null
  }
}

function toEvent(props: Property[]): CalendarEvent | null {
  const one = (name: string): Property | undefined => props.find((p) => p.name === name)
  const uid = one('UID')?.value.trim()
  const startProp = one('DTSTART')
  const start = startProp ? parseMoment(startProp) : null
  if (!uid || !start) return null
  const endProp = one('DTEND')
  const end = endProp ? parseMoment(endProp) : null
  const minutes = start.at ? lengthOf(start.at, end, one('DURATION')?.value) : null
  const emails = props
    .filter((p) => p.name === 'ATTENDEE' || p.name === 'ORGANIZER')
    .map((p) =>
      p.value
        .replace(/^mailto:/i, '')
        .trim()
        .toLowerCase()
    )
    .filter((email) => email.includes('@'))
  return {
    uid,
    title: unescapeText(one('SUMMARY')?.value ?? ''),
    date: start.date,
    time: start.time,
    minutes,
    cancelled: one('STATUS')?.value.trim().toUpperCase() === 'CANCELLED',
    recurring: !!one('RRULE') || !!one('RECURRENCE-ID'),
    emails: [...new Set(emails)]
  }
}

/** The events of an iCal feed, or null when the text is not a calendar at all. */
export function parseIcs(text: string): CalendarEvent[] | null {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  if (!lines.some((line) => line.trim().toUpperCase() === 'BEGIN:VCALENDAR')) return null
  const events: CalendarEvent[] = []
  let current: Property[] | null = null
  for (const line of lines) {
    const upper = line.trim().toUpperCase()
    if (upper === 'BEGIN:VEVENT') current = []
    else if (upper === 'END:VEVENT') {
      const event = current ? toEvent(current) : null
      if (event) events.push(event)
      current = null
    } else if (current) {
      const prop = parseLine(line)
      if (prop) current.push(prop)
    }
  }
  return events
}

/**
 * A short fingerprint of what a meeting takes from its event, kept on the meeting so it is
 * rewritten only when the event changed, and edits made in the note stand until then.
 */
export function eventStamp(event: CalendarEvent): string {
  const text = JSON.stringify([
    event.title,
    event.date,
    event.time,
    event.minutes,
    event.cancelled,
    [...event.emails].sort()
  ])
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}
