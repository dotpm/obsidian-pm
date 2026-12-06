import type {
  DueUrgency,
  Task,
  StatusConfig,
  StatusRole,
  StatusRule,
  PriorityConfig,
  TaskPriority,
  PriorityIconSet
} from './types'
import { DEFAULT_STATUSES, HEX_COLOR, LOCAL_API_PORT_BASE, LOCAL_API_PORT_SPAN, PRIORITY_ICON_SETS } from './types'
import { today, parsePlainDate } from './dates'
import { locale } from './i18n'

export function displayName(raw: string): string {
  // Values come from frontmatter, where anything YAML allows can turn up in a list of names.
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  const m = trimmed.match(/^\[\[([^\]]+)\]\]$/)
  if (!m) return trimmed
  const inner = m[1]
  const pipe = inner.indexOf('|')
  if (pipe >= 0) {
    const alias = inner.slice(pipe + 1).trim()
    if (alias) return alias
  }
  const target = pipe >= 0 ? inner.slice(0, pipe) : inner
  const hash = target.indexOf('#')
  const path = hash < 0 ? target : target.slice(0, hash)
  const base = path.split('/').pop() ?? path
  return (base.endsWith('.md') ? base.slice(0, -3) : base).trim()
}

/**
 * One entry per person, keeping the wikilink spelling so the vault link is preserved.
 * `keyOf` decides who counts as the same person; pass `personKeyer(app)` to tell two people
 * with the same name apart by the notes they point at.
 */
export function dedupePeople(values: string[], keyOf: (raw: string) => string = displayName): string[] {
  const byKey = new Map<string, string>()
  for (const value of values) {
    if (!value) continue
    const key = keyOf(value)
    const kept = byKey.get(key)
    if (kept === undefined || (!kept.startsWith('[[') && value.startsWith('[['))) byKey.set(key, value)
  }
  return [...byKey.values()].sort((a, b) => displayName(a).localeCompare(displayName(b), locale()))
}

/** A hand-edited color as `#rrggbb`, the only form a color input accepts; `#rgb` is expanded. */
export function readColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  const short = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(value)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  return HEX_COLOR.test(value) ? value : null
}

export function stringToColor(s: string): string {
  let hash = 0
  for (let i = 0; i < s.length; i++) hash = s.charCodeAt(i) + ((hash << 5) - hash)
  return `hsl(${Math.abs(hash) % 360}, 55%, 45%)`
}

/**
 * The port a vault's local API listens on until the user picks another. Two vaults open at
 * once would otherwise want the same one, and deriving it from the name gives each the same
 * port on every restart, so a client configured once keeps reaching it.
 */
export function localApiPortFor(vaultName: string): number {
  let hash = 0
  for (let i = 0; i < vaultName.length; i++) hash = vaultName.charCodeAt(i) + ((hash << 5) - hash)
  return LOCAL_API_PORT_BASE + (Math.abs(hash) % LOCAL_API_PORT_SPAN)
}

export function isTerminalStatus(status: string, statuses: StatusRule[]): boolean {
  const cfg = statuses.find((s) => s.id === status)
  return cfg ? cfg.complete : false
}

/** A status's role, or for one that sets none, the role of the default status it shares an id with. */
export function roleOf(status: StatusRule): StatusRole | null {
  const role = status.role ?? DEFAULT_STATUSES.find((s) => s.id === status.id)?.role
  return role && role !== 'none' ? role : null
}

/** Whether `status` has `role` among `statuses`. */
export function hasStatusRole(status: string, statuses: StatusRule[], role: StatusRole): boolean {
  const cfg = statuses.find((s) => s.id === status)
  return !!cfg && roleOf(cfg) === role
}

/** The first status with `role`, or null when none has it. */
export function statusWithRole(statuses: StatusRule[], role: StatusRole): string | null {
  return statuses.find((s) => roleOf(s) === role)?.id ?? null
}

export function getDefaultStatusId(statuses: StatusConfig[]): string {
  return statuses.length > 0 ? statuses[0].id : 'todo'
}

export function getDefaultPriorityId(priorities: PriorityConfig[]): string {
  if (priorities.some((p) => p.id === 'medium')) return 'medium'
  return priorities.length > 0 ? priorities[Math.floor(priorities.length / 2)].id : 'medium'
}

export function getCompleteStatusId(statuses: StatusConfig[]): string {
  const found = statuses.find((s) => s.complete)
  return found ? found.id : 'done'
}

export function statusSortOrder(status: string, statuses: StatusConfig[]): number {
  const idx = statuses.findIndex((s) => s.id === status)
  return idx >= 0 ? idx : 999
}

/** A past date only reads as overdue when `overdue` says something is still open on it. */
export function dateUrgency(due: string, overdue: boolean): DueUrgency {
  const date = parsePlainDate(due)
  if (!date) return 'normal'
  const days = today().until(date, { largestUnit: 'day' }).days
  if (days < 0) return overdue ? 'overdue' : 'normal'
  return days < 3 ? 'near' : 'normal'
}

/** Terminal tasks are never urgent. */
export function dueUrgency(task: Task, statuses: StatusConfig[]): DueUrgency {
  if (isTerminalStatus(task.status, statuses)) return 'normal'
  return dateUrgency(task.due, true)
}

/** Objects fall back to '' rather than rendering as [object Object]. */
export function stringifyCustomValue(val: unknown): string {
  if (val === undefined || val === null) return ''
  if (typeof val === 'string') return val
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  if (Array.isArray(val)) return val.map((v) => String(v)).join(', ')
  return ''
}

export function sanitizeFileName(title: string): string {
  return title.replace(/[\\/:*?"<>|]/g, '-')
}

export function getStatusConfig(statuses: StatusConfig[], id: string): StatusConfig | undefined {
  return statuses.find((s) => s.id === id)
}

export function getPriorityConfig(priorities: PriorityConfig[], id: TaskPriority): PriorityConfig | undefined {
  return priorities.find((p) => p.id === id)
}

/**
 * A priority's own icon wins; otherwise the icon set supplies one for its rank in the
 * list. A scale longer than the set leaves its lowest ranks without an icon.
 */
export function priorityIcon(priorities: PriorityConfig[], id: TaskPriority, iconSet: PriorityIconSet): string {
  const own = getPriorityConfig(priorities, id)?.icon
  if (own) return own
  const rank = priorities.findIndex((p) => p.id === id)
  return PRIORITY_ICON_SETS[iconSet][rank] ?? ''
}
