/**
 * The contact log: one line per touch, under the note's `## Contactgeschiedenis` heading,
 * newest first. A plain bullet, so the note reads fine without the plugin:
 *
 *   - 2026-12-06 · Ilo · Telefoon · Belt terug na de evaluaties
 *
 * Rows of the old templates' table are read too, so history written there is not lost.
 */

export const LOG_HEADING = 'Contactgeschiedenis'
export const CHANNELS = ['Telefoon', 'E-mail', 'Meeting', 'Bericht', 'LinkedIn', 'Live', 'Andere']

export interface LogEntry {
  date: string
  who: string
  channel: string
  summary: string
}

const SEP = ' · '

function clean(text: string): string {
  return text
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function formatLogLine(entry: LogEntry): string {
  return `- ${entry.date}${SEP}${clean(entry.who)}${SEP}${clean(entry.channel)}${SEP}${entry.summary.replace(/\s+/g, ' ').trim()}`
}

const BULLET = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})\s+·\s+([^·]*?)\s+·\s+([^·]*?)\s+·\s+(.*)$/
const ROW = /^\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|([^|]*)\|([^|]*)\|([^|]*)\|?\s*$/

/** Every logged touch in a note, newest first. */
export function parseLog(body: string): LogEntry[] {
  const entries: LogEntry[] = []
  for (const line of body.split('\n')) {
    const match = BULLET.exec(line) ?? ROW.exec(line)
    if (!match) continue
    entries.push({ date: match[1], who: match[2].trim(), channel: match[3].trim(), summary: match[4].trim() })
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date))
}

/** The body with a line added at the top of the log section, which is made when missing. */
export function addLogLine(body: string, line: string): string {
  const lines = body.replace(/\s+$/, '').split('\n')
  const at = lines.findIndex((l) => /^#{1,6}\s+/.test(l) && l.replace(/^#+\s+/, '').trim() === LOG_HEADING)
  if (at < 0) {
    const text = lines.join('\n').trim()
    return `${text ? `${text}\n\n` : ''}## ${LOG_HEADING}\n\n${line}\n`
  }
  let insert = at + 1
  if (lines[insert] === '') insert++
  else lines.splice(insert++, 0, '')
  lines.splice(insert, 0, line)
  const after = lines[insert + 1]
  // A heading or paragraph straight after the list needs a blank line between them.
  if (after !== undefined && after !== '' && !/^\s*[-*|]/.test(after)) lines.splice(insert + 1, 0, '')
  return `${lines.join('\n')}\n`
}

/** The newest of some `YYYY-MM-DD` dates, ignoring blanks. */
export function latestDate(dates: Iterable<string>): string {
  let latest = ''
  for (const date of dates) if (date > latest) latest = date
  return latest
}
