import { daysBetween } from '../store/Scheduler'
import { ALL_PHASES, PHASE_LOST, PHASE_ON_HOLD, PHASES } from './fields'

export type Frontmatter = Record<string, unknown>

/** A frontmatter value as one line of text. Lists are joined, empty values are ''. */
export function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ')
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** A frontmatter value as a list of non-empty strings: a list stays a list, one value becomes one item. */
export function asList(value: unknown): string[] {
  if (value === null || value === undefined) return []
  const items = Array.isArray(value) ? value : [value]
  return items.map(asText).filter(Boolean)
}

/** A `YYYY-MM-DD` date, or '' for anything else. Obsidian can hand a date over with a time. */
export function asDate(value: unknown): string {
  const text = asText(value)
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : ''
}

/**
 * A phase written any of the ways the vault has used: `0. Voorbereiding`, `0 - Voorbereiding`,
 * just `3`, or the old CRM words for leaving the pipeline. Unknown text is kept as it is.
 */
export function normalizePhase(value: unknown): string | null {
  const text = asText(value)
  if (!text) return null
  const digit = /^(\d)\b/.exec(text)
  if (digit) {
    const phase = PHASES[Number(digit[1])]
    if (phase) return phase
  }
  const lower = text.toLowerCase()
  if (lower === 'on hold') return PHASE_ON_HOLD
  if (lower === 'verloren' || lower === 'geen interesse') return PHASE_LOST
  return ALL_PHASES.find((phase) => phase.toLowerCase() === lower) ?? text
}

/** Where a phase sits in the pipeline: 0 to 6, -1 for none, unknown, on hold or lost. */
export function phaseIndex(phase: string | null): number {
  return phase ? (PHASES as readonly string[]).indexOf(phase) : -1
}

/** A phase without its number: `2. Verdieping` reads `Verdieping`. */
export function phaseName(phase: string): string {
  return phase.replace(/^\d\.\s*/, '')
}

/** Dates later first, a missing one after any date: last contacts, most recent first. */
export function newestFirst(a: string, b: string): number {
  if (!a || !b) return Number(!a) - Number(!b)
  return b.localeCompare(a)
}

/** A name compared loosely: case, accents and spacing ignored. */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** A contact with no touch for this many days has gone cold. */
export const COLD_AFTER_DAYS = 21

export function isCold(lastContact: string, todayIso: string): boolean {
  return !!lastContact && daysBetween(lastContact, todayIso) > COLD_AFTER_DAYS
}
