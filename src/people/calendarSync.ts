import { Notice, requestUrl } from 'obsidian'
import { safeAsync } from '@dotpm/ui'
import type PMPlugin from '#main'
import {
  asText,
  CALENDAR_ID_KEY,
  CALENDAR_STAMP_KEY,
  type CalendarEvent,
  eventStamp,
  nameKey,
  isTerminalStatus,
  parseIcs,
  statusWithRole,
  t,
  today
} from '@dotpm/core'
import type { ClientEntry, OrgEntry } from './PeopleIndex'
import { loadTask } from '#store'
import { addAttendees, createLinkedTask, followUpBase } from './peopleOps'

/** How often the calendar is read while Obsidian is open. */
const EVERY_MINUTES = 5
/** Events further back than this are history, not meetings to make. */
const LOOKBACK_DAYS = 30

interface Linked {
  path: string
  stamp: string
  due: string
  /** In a status its project counts as finished. */
  finished: boolean
  /** The status its project calls off a meeting with, if it has one. */
  cancelled: string | null
}

/** Everything a pull acts on. A pull that finds the same as the last one that placed every event has nothing to do. */
interface Snapshot {
  feed: string
  from: string
  linked: string
}

interface Outcome {
  created: number
  updated: number
  cancelled: number
  /** Titles of new meetings that went to the follow-up project, with no client or org found. */
  toNetwork: string[]
  /** Titles of events with nowhere to go. */
  unplaced: string[]
  recurring: number
}

interface Placement {
  project: string
  client: string | null
  attendees: string[]
  matched: boolean
}

/** What placing events needs from the people index, read once per pull. */
interface Lookups {
  /** Contacts by their email, lower-cased. */
  byEmail: Map<string, string>
  /** Clients, then orgs, each with the name keys a title can name them by. */
  named: { path: string; client: boolean; keys: string[] }[]
}

/**
 * Pulls meetings from one calendar's iCal feed: every event becomes a Meeting task, placed by
 * who attends or by the client or org its title names, and is updated when the event
 * changes. Nothing is written to the calendar.
 */
export class CalendarPull {
  private running: Promise<void> | null = null
  /** What the last pull acted on, unless it left events with nowhere to go, which a setting could still place. */
  private last: Snapshot | null = null

  constructor(private plugin: PMPlugin) {}

  private started = false

  /** Pulls every few minutes, for as long as the plugin runs. The first pull waits for `settled`. */
  start(): void {
    this.plugin.registerInterval(
      window.setInterval(
        safeAsync(() => this.run(false)),
        EVERY_MINUTES * 60_000
      )
    )
    // In case Obsidian had read every note before the plugin loaded, and says so no more.
    const fallback = window.setTimeout(() => this.settled(), 60_000)
    this.plugin.register(() => window.clearTimeout(fallback))
  }

  /**
   * Obsidian has read every note, so meetings already pulled are known and none is made
   * twice: the first pull can go.
   */
  settled(): void {
    if (this.started) return
    this.started = true
    safeAsync(() => this.run(false))()
  }

  /** One pull. `manual` says so when nothing changed, and when there is no address yet. */
  run(manual: boolean): Promise<void> {
    this.running ??= this.pullOnce(manual)
    return this.running
  }

  private async pullOnce(manual: boolean): Promise<void> {
    try {
      await this.pull(manual)
    } finally {
      this.running = null
    }
  }

  private async pull(manual: boolean): Promise<void> {
    const url = this.plugin.settings.calendarIcsUrl.trim()
    if (!url) {
      if (manual) new Notice(t('calendar.noUrl'))
      return
    }
    let text: string
    try {
      const res = await requestUrl({ url, throw: false })
      if (res.status >= 400) throw new Error(`HTTP ${res.status}`)
      text = res.text
    } catch (err) {
      if (manual) new Notice(t('calendar.failed', { error: err instanceof Error ? err.message : String(err) }))
      return
    }
    const from = today().subtract({ days: LOOKBACK_DAYS }).toString()
    const linked = this.linkedMeetings()
    const snapshot: Snapshot = { feed: text, from, linked: linkedKey(linked) }
    const last = this.last
    if (!manual && last?.feed === text && last.from === from && last.linked === snapshot.linked) return
    const events = parseIcs(text)
    if (!events) {
      if (manual) new Notice(t('calendar.notCalendar'))
      return
    }
    const outcome = await this.apply(events, linked, from)
    this.last = outcome.unplaced.length ? null : snapshot
    this.report(outcome, manual)
  }

  private async apply(events: CalendarEvent[], linked: Map<string, Linked>, from: string): Promise<Outcome> {
    const outcome: Outcome = { created: 0, updated: 0, cancelled: 0, toNetwork: [], unplaced: [], recurring: 0 }
    const lookups = this.lookups()
    const seen = new Set<string>()
    for (const event of events) {
      seen.add(event.uid)
      if (event.recurring) {
        if (event.date >= from) outcome.recurring++
        continue
      }
      const known = linked.get(event.uid)
      if (known) {
        if (known.stamp !== eventStamp(event) && (await this.update(known, event, lookups))) outcome.updated++
      } else if (event.date >= from && !event.cancelled) {
        const placed = this.place(event, lookups)
        if (!placed) {
          outcome.unplaced.push(event.title)
          continue
        }
        if (await this.create(event, placed)) {
          outcome.created++
          if (!placed.matched) outcome.toNetwork.push(event.title)
        }
      }
    }
    // An event gone from the feed was deleted. Its meeting is cancelled, never removed. An
    // empty feed is more likely a hiccup than every meeting called off, so it cancels nothing.
    for (const [uid, meeting] of events.length ? linked : []) {
      if (seen.has(uid) || meeting.due < from || meeting.finished || !meeting.cancelled) continue
      const found = await loadTask(this.plugin, meeting.path)
      if (!found) continue
      await this.plugin.store.updateTask(found.project, found.task.id, { status: meeting.cancelled })
      outcome.cancelled++
    }
    return outcome
  }

  /** Meetings already pulled, by the id of their event. */
  private linkedMeetings(): Map<string, Linked> {
    const { vault, metadataCache } = this.plugin.app
    const { index } = this.plugin
    const linked = new Map<string, Linked>()
    for (const ref of index.allTaskRefs()) {
      if (ref.type !== 'meeting') continue
      const file = vault.getFileByPath(ref.path)
      const fm = file ? metadataCache.getFileCache(file)?.frontmatter : undefined
      const uid = asText(fm?.[CALENDAR_ID_KEY])
      if (!uid) continue
      const project = ref.projectPath ? index.projectRef(ref.projectPath) : null
      const statuses = project ? index.statusesOf(project) : []
      linked.set(uid, {
        path: ref.path,
        stamp: asText(fm?.[CALENDAR_STAMP_KEY]),
        due: ref.due,
        // Done, cancelled, or any status its project counts as finished.
        finished: isTerminalStatus(ref.status, statuses),
        cancelled: statusWithRole(statuses, 'cancelled')
      })
    }
    return linked
  }

  /**
   * Where a new meeting goes: the client or org of a guest who is a contact, then a client or
   * org its title names, then the follow-up project.
   */
  private place(event: CalendarEvent, lookups: Lookups): Placement | null {
    const { people, index } = this.plugin
    const attendees = attendeesOf(event, lookups)
    for (const path of attendees) {
      const contact = people.contact(path)
      const home = contact?.clientPath ?? contact?.orgPath
      if (home && index.projectRef(home)) {
        return { project: home, client: contact?.clientPath ?? null, attendees, matched: true }
      }
    }
    const title = nameKey(event.title)
    const named = lookups.named.find((entry) => entry.keys.some((key) => title.includes(key)))
    if (named) return { project: named.path, client: named.client ? named.path : null, attendees, matched: true }
    const base = followUpBase(this.plugin)
    return base ? { project: base, client: null, attendees, matched: false } : null
  }

  private async create(event: CalendarEvent, placed: Placement): Promise<boolean> {
    const file = await createLinkedTask(this.plugin, {
      projectPath: placed.project,
      title: event.title || t('people.meeting.title'),
      type: 'meeting',
      due: event.date,
      assignees: [...this.plugin.settings.globalTeamMembers],
      client: placed.client,
      people: placed.attendees.length ? { aanwezigen: placed.attendees } : {},
      extra: this.calendarFields(event)
    })
    return !!file
  }

  /** Takes the event's title, date, time, length and status into its meeting, and new guests who are contacts. */
  private async update(meeting: Linked, event: CalendarEvent, lookups: Lookups): Promise<boolean> {
    const found = await loadTask(this.plugin, meeting.path)
    if (!found) return false
    const { project, task } = found
    const patch: { title?: string; due?: string; status?: string } = {}
    if (event.title && event.title !== task.title) patch.title = event.title
    if (event.date !== task.due) patch.due = event.date
    const cancelled = event.cancelled ? meeting.cancelled : null
    if (cancelled && task.status !== cancelled) patch.status = cancelled
    // One save takes the task's changes and the calendar's own properties together.
    await this.plugin.store.updateTask(project, task.id, patch, (fm) => {
      Object.assign(fm, this.calendarFields(event))
      addAttendees(this.plugin.app, fm, meeting.path, attendeesOf(event, lookups))
    })
    return true
  }

  /** Contacts by email, and the names clients and orgs that are projects go by, read once per pull. */
  private lookups(): Lookups {
    const { people, index } = this.plugin
    const byEmail = new Map<string, string>()
    for (const contact of people.contacts()) {
      const email = asText(contact.fm.email).trim().toLowerCase()
      if (email) byEmail.set(email, contact.path)
    }
    const keysOf = (entry: ClientEntry | OrgEntry): string[] =>
      [entry.name, entry.name.split(' - ').pop() ?? '', asText(entry.fm.officiele_naam)]
        .map(nameKey)
        .filter((key) => key.length >= 4)
    const named = [
      ...people.clients().map((entry) => ({ path: entry.path, client: true, keys: keysOf(entry) })),
      ...people.orgs().map((entry) => ({ path: entry.path, client: false, keys: keysOf(entry) }))
    ].filter((entry) => index.projectRef(entry.path))
    return { byEmail, named }
  }

  private calendarFields(event: CalendarEvent): Record<string, unknown> {
    return {
      tijd: event.time || null,
      duur: event.minutes,
      [CALENDAR_ID_KEY]: event.uid,
      [CALENDAR_STAMP_KEY]: eventStamp(event)
    }
  }

  private report(outcome: Outcome, manual: boolean): void {
    const changed = outcome.created + outcome.updated + outcome.cancelled
    const lines: string[] = []
    const { created, updated, cancelled } = outcome
    if (changed) lines.push(t('calendar.summary', { created, updated, cancelled }))
    if (outcome.toNetwork.length) lines.push(t('calendar.toNetwork', { titles: outcome.toNetwork.join(', ') }))
    if (outcome.unplaced.length) lines.push(t('calendar.unplaced', { titles: outcome.unplaced.join(', ') }))
    if (manual && outcome.recurring) lines.push(t('calendar.recurring', { count: outcome.recurring }))
    if (!lines.length && manual) lines.push(t('calendar.upToDate'))
    if (lines.length) new Notice(lines.join('\n'), 8000)
  }
}

/** The meetings already pulled, as one string to tell two pulls' apart. */
function linkedKey(linked: Map<string, Linked>): string {
  return [...linked]
    .map(([uid, m]) => [uid, m.path, m.stamp, m.due, m.finished, m.cancelled].join('\t'))
    .sort()
    .join('\n')
}

/** The guests of an event who are contacts. */
function attendeesOf(event: CalendarEvent, lookups: Lookups): string[] {
  return event.emails.map((email) => lookups.byEmail.get(email)).filter((p): p is string => !!p)
}
