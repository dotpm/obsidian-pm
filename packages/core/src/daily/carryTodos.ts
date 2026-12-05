/**
 * Starts a daily note with the open to-dos carried over from the latest earlier one.
 *
 * A port of the vault's `daily-note` skill script (`carry_todos.py`), kept free of the
 * Obsidian API so it runs anywhere and can be tested on plain strings. Each `## <name>`
 * section of a note has its own `### To-Do` list, and open items move to the same section
 * of the new note. See the skill's SKILL.md for the rules this follows.
 */

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

const TODO_HEADING = '### To-Do'
const DONE_HEADING = '### Done'
const EMPTY_ENTRY = '- [ ] '

const SECTION_RE = /^## (?!#)(.+?)\s*$/
const TODO_RE = /^###\s+to[- ]?do\s*:?\s*$/i
const DONE_RE = /^###\s+done\s*:?\s*$/i
const KEEP_RE = /^###\s+keep\s*:?\s*$/i
const SUBSECTION_RE = /^####\s+(.+?)\s*$/
const ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/
const DONE_BOX_RE = /^\[[xX]\]/
const STRUCK_RE = /^(?:\[.\]\s*)?~~.*~~\s*$/

type Section = { heading: string | null; lines: string[] }
type Group = { name: string | null; items: string[] }
type Todos = { groups: Group[]; done: string[] }

/** The vault path of the daily note for an ISO date (`YYYY-MM-DD`), under `dir`. */
export function dailyNotePath(dir: string, iso: string): string {
  const [year, month] = iso.split('-')
  return `${dir}/${year}/${MONTHS[Number(month) - 1]}/${iso}.md`
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/

/** The latest daily note dated before `iso`, among `paths`: `{ iso, path }`, or null. */
export function latestDailyBefore(dir: string, paths: string[], iso: string): { iso: string; path: string } | null {
  let best: { iso: string; path: string } | null = null
  const prefix = `${dir}/`
  for (const path of paths) {
    if (!path.startsWith(prefix) || !path.endsWith('.md')) continue
    const stem = path.slice(path.lastIndexOf('/') + 1, -3)
    if (!ISO_RE.test(stem) || stem >= iso) continue
    if (!best || stem > best.iso) best = { iso: stem, path }
  }
  return best
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/)
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function expandTabs(line: string, size = 4): string {
  let out = ''
  for (const char of line) {
    if (char === '\t') out += ' '.repeat(size - (out.length % size))
    else out += char
  }
  return out
}

const startsWithSpace = (line: string): boolean => /^\s/.test(line)

function splitSections(text: string): Section[] {
  const sections: Section[] = [{ heading: null, lines: [] }]
  for (const line of splitLines(text)) {
    const m = SECTION_RE.exec(line)
    if (m) sections.push({ heading: m[1], lines: [] })
    else sections[sections.length - 1].lines.push(line)
  }
  return sections
}

function isBlankItem(body: string): boolean {
  return !body
    .trim()
    .replace(/^\[.\]/, '')
    .trim()
}

function isDone(body: string): boolean {
  return DONE_BOX_RE.test(body) || STRUCK_RE.test(body.trim())
}

/** Turns a list item into a checkbox: plain becomes `[ ]`, struck through becomes `[x]` unstruck. */
function asCheckbox(line: string): string {
  const m = /^(\s*(?:[-*+]|\d+[.)])\s+)(.*)$/.exec(line)
  if (!m) return line
  const struck = /^(?:\[.\]\s*)?~~(.*)~~\s*$/.exec(m[2])
  if (struck) return `${m[1]}[x] ${struck[1]}`
  if (/^\[.\]/.test(m[2])) return line
  return `${m[1]}[ ] ${m[2]}`
}

function dedent(line: string, n: number): string {
  const expanded = expandTabs(line)
  const lead = expanded.length - expanded.trimStart().length
  return expanded.slice(Math.min(n, lead))
}

/**
 * Splits a section's To-Do list into open groups and done items, or null if it has no list.
 * Open items sit in the `#### ` subsection they were in; a done item (ticked or struck
 * through) moves to `done` with everything nested under it, dedented to the top level.
 * The list runs until the next `##`/`###` heading, so an old Done list is never read.
 */
function splitTodos(lines: string[]): Todos | null {
  const at = lines.findIndex((l) => TODO_RE.test(l))
  if (at < 0) return null
  const groups: Group[] = [{ name: null, items: [] }]
  const done: string[] = []
  let open = groups[0].items
  let current: string[] | null = null
  let doneIndent: number | null = null
  let inList = true
  for (const line of lines.slice(at + 1)) {
    const sub = SUBSECTION_RE.exec(line)
    if (sub) {
      const existing = groups.find((g) => g.name === sub[1])
      if (existing) open = existing.items
      else {
        open = []
        groups.push({ name: sub[1], items: open })
      }
      current = null
      doneIndent = null
      inList = true
      continue
    }
    if (line.startsWith('#')) break
    if (!line.trim() || !inList) continue
    const m = ITEM_RE.exec(line)
    if (!m) {
      if (startsWithSpace(line) && current !== null) {
        // A wrapped continuation of the previous item.
        current.push(current === done && doneIndent !== null ? dedent(line, doneIndent) : line)
        continue
      }
      inList = false
      continue
    }
    const indent = expandTabs(m[1]).length
    const body = m[2]
    if (doneIndent !== null && indent > doneIndent) {
      done.push(asCheckbox(dedent(line, doneIndent))) // nested under a done item
      continue
    }
    doneIndent = null
    if (isBlankItem(body)) {
      current = null // an empty bullet or checkbox
    } else if (isDone(body)) {
      doneIndent = indent
      current = done
      done.push(asCheckbox(dedent(line, indent)))
    } else {
      current = open
      open.push(asCheckbox(line))
    }
  }
  return { groups, done }
}

/**
 * Orders open items into the subsections the new note should have. A person whose
 * template lists subsections always gets them, even empty; items outside any subsection
 * go to the last one and come back as `unsorted`. Subsections they added themselves
 * follow the fixed ones.
 */
function arrange(
  heading: string,
  groups: Group[],
  subsections: Map<string, string[]>
): { groups: Group[]; unsorted: string[] } {
  const fixed = subsections.get(heading)
  if (!fixed) return { groups, unsorted: [] }
  const loose = groups.find((g) => g.name === null)?.items ?? []
  const out: Group[] = fixed.map((name) => ({
    name,
    items: [...(groups.find((g) => g.name === name)?.items ?? [])]
  }))
  out[out.length - 1].items.push(...loose)
  for (const g of groups) if (g.name !== null && !fixed.includes(g.name)) out.push(g)
  return { groups: out, unsorted: loose }
}

/** Drops To-Do, Done and Keep blocks that hold only scaffolding, so they can be filled in fresh. */
function stripEmpty(lines: string[]): string[] {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    if (TODO_RE.test(lines[i]) || DONE_RE.test(lines[i]) || KEEP_RE.test(lines[i])) {
      let j = i + 1
      while (j < lines.length && !/^#{1,3}\s/.test(lines[j])) j++
      const scaffold = lines.slice(i + 1, j).every((l) => {
        if (!l.trim() || SUBSECTION_RE.test(l)) return true
        const m = ITEM_RE.exec(l)
        return m !== null && isBlankItem(m[2])
      })
      if (scaffold) {
        i = j
        continue
      }
    }
    out.push(lines[i])
    i++
  }
  return out
}

/** The section's `### Keep` block verbatim, heading included, or null when absent or empty. */
function keepBlock(lines: string[]): string[] | null {
  const start = lines.findIndex((l) => KEEP_RE.test(l))
  if (start < 0) return null
  const block = [lines[start]]
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(line)) break
    block.push(line)
  }
  while (block.length > 1 && !block[block.length - 1].trim()) block.pop()
  return block.length > 1 ? block : null
}

/** Puts To-Do, Done and Keep at the top of a section body, replacing leading blank lines. */
function withTodos(
  lines: string[],
  groups: Group[],
  done: string[],
  keep: string[] | null,
  emptyDone: boolean,
  emptyKeep: boolean
): string[] {
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  // Every list ends with an empty entry, ready to type into.
  const block: string[] = ['', TODO_HEADING]
  const named = groups.some((g) => g.name !== null)
  for (const { name, items } of groups) {
    if (name === null) {
      if (items.length || !named) block.push(...items, EMPTY_ENTRY)
    } else {
      block.push(`#### ${name}`, ...items, EMPTY_ENTRY)
    }
  }
  if (!groups.length) block.push(EMPTY_ENTRY)
  block.push('')
  if (done.length || emptyDone) block.push(DONE_HEADING, ...done, '')
  if (keep) block.push(...keep, '')
  else if (emptyKeep) block.push('### Keep', '')
  return [...block, ...lines.slice(i)]
}

function headingLevel(line: string): number | null {
  const m = /^(#{1,6})\s/.exec(line)
  return m ? m[1].length : null
}

/** Index of the first heading of level <= maxLevel after lines[start]. */
function blockEnd(lines: string[], start: number, maxLevel: number): number {
  for (let j = start + 1; j < lines.length; j++) {
    const level = headingLevel(lines[j])
    if (level !== null && level <= maxLevel) return j
  }
  return lines.length
}

/** Index just past the last non-blank line in lines[start:end], at least start. */
function contentEnd(lines: string[], start: number, end: number): number {
  while (end > start && !lines[end - 1].trim()) end--
  return end
}

/** Groups list lines into top-level items, each with its nested and continuation lines. */
function units(items: string[]): string[][] {
  const out: string[][] = []
  for (const line of items) {
    if (startsWithSpace(line) && out.length) out[out.length - 1].push(line)
    else out.push([line])
  }
  return out
}

/**
 * Merges carried lists into a section that already has a To-Do list with content.
 * Carried items go first in each list, above what is there; items whose line is already
 * in the section are skipped, so running twice adds nothing. Nothing written is changed
 * or removed.
 */
function merge(
  original: string[],
  groups: Group[],
  done: string[],
  keep: string[] | null
): { lines: string[]; addedOpen: number; addedDone: number } {
  const lines = [...original]
  const present = new Set(lines.filter((l) => l.trim()).map((l) => l.trim()))

  const fresh = (items: string[]): { lines: string[]; count: number } => {
    const kept = units(items).filter((u) => !present.has(u[0].trim()))
    return { lines: kept.flat(), count: kept.length }
  }
  const find = (re: RegExp, start = 0, end = lines.length): number | null => {
    for (let i = start; i < end; i++) if (re.test(lines[i])) return i
    return null
  }

  let addedOpen = 0
  for (const { name, items } of groups) {
    const carried = fresh(items)
    let insert = carried.lines
    const todoI = find(TODO_RE) as number
    const todoEnd = blockEnd(lines, todoI, 3)
    let at: number
    if (name === null) {
      at = todoI + 1
    } else {
      let subI: number | null = null
      for (let i = todoI + 1; i < todoEnd; i++) {
        const m = SUBSECTION_RE.exec(lines[i])
        if (m && m[1] === name) {
          subI = i
          break
        }
      }
      if (subI === null) {
        if (!insert.length) continue
        at = contentEnd(lines, todoI + 1, todoEnd)
        insert = [`#### ${name}`, ...insert]
      } else {
        at = subI + 1
      }
    }
    lines.splice(at, 0, ...insert)
    addedOpen += carried.count
  }

  // Every To-Do list (and subsection) ends with an empty entry.
  const todoI = find(TODO_RE) as number
  const todoEnd = blockEnd(lines, todoI, 3)
  const regions = [todoI]
  for (let i = todoI + 1; i < todoEnd; i++) if (SUBSECTION_RE.test(lines[i])) regions.push(i)
  for (const start of [...regions].reverse()) {
    const end = blockEnd(lines, start, 4)
    const items: number[] = []
    for (let i = start + 1; i < end; i++) if (ITEM_RE.test(lines[i])) items.push(i)
    if (start === todoI && !items.length && regions.length > 1) continue // nothing outside the subsections
    if (items.length) {
      const last = ITEM_RE.exec(lines[items[items.length - 1]])
      if (last && isBlankItem(last[2])) continue
    }
    // Right after the last item (and its indented lines), before any loose text.
    let at = start + 1
    if (items.length) {
      at = items[items.length - 1] + 1
      while (at < end && startsWithSpace(lines[at]) && lines[at].trim()) at++
    }
    lines.splice(at, 0, EMPTY_ENTRY)
  }

  const newDone = fresh(done)
  const doneI = find(DONE_RE)
  if (doneI !== null) {
    lines.splice(doneI + 1, 0, ...newDone.lines)
  } else if (newDone.lines.length) {
    const t = find(TODO_RE) as number
    const at = contentEnd(lines, t + 1, blockEnd(lines, t, 3))
    lines.splice(at, 0, '', DONE_HEADING, ...newDone.lines)
  }

  const keepI = find(KEEP_RE)
  if (keep && keepI !== null && keepBlock(lines) === null) {
    lines.splice(keepI + 1, 0, ...keep.slice(1))
  } else if (keep && keepI === null) {
    const anchor = find(DONE_RE) ?? find(TODO_RE)
    if (anchor !== null) {
      const at = contentEnd(lines, anchor + 1, blockEnd(lines, anchor, 3))
      lines.splice(at, 0, '', ...keep)
    }
  }
  return { lines, addedOpen, addedDone: newDone.count }
}

function countItems(lines: string[]): number {
  return lines.filter((l) => ITEM_RE.test(l) && !startsWithSpace(l)).length
}

function join(sections: Section[]): string {
  const out: string[] = []
  for (const { heading, lines } of sections) {
    if (heading !== null) {
      if (out.length && out[out.length - 1].trim()) out.push('')
      out.push(`## ${heading}`)
      if (!lines.length || lines[0].trim()) out.push('')
    }
    out.push(...lines)
  }
  return `${out.join('\n').replace(/\n+$/, '')}\n`
}

export interface CarryInput {
  /** The note's text if it exists already, else null: it is built from the template. */
  existing: string | null
  template: string
  /** The latest earlier note, which the to-dos come from. */
  previous: string
}

export interface CarryResult {
  text: string
  /** One line per section: what was carried, merged, skipped or left. */
  report: string[]
  /** Items that sat outside every subsection and were filed under the last one. */
  unsorted: { section: string; subsection: string; items: string[] }[]
}

/** The note as it should read once the previous note's to-dos are carried in. Writes nothing. */
export function carryTodos({ existing, template, previous }: CarryInput, previousIso: string): CarryResult {
  const prevParsed = splitSections(previous)
  const prevSections = new Map<string | null, Todos | null>()
  const prevKeep = new Map<string | null, string[] | null>()
  for (const { heading, lines } of prevParsed) {
    prevSections.set(heading, splitTodos(lines))
    prevKeep.set(heading, keepBlock(lines))
  }

  const subsections = new Map<string, string[]>()
  const templateHeads = new Map<string | null, [boolean, boolean]>()
  for (const { heading, lines } of splitSections(template)) {
    templateHeads.set(heading, [lines.some((l) => DONE_RE.test(l)), lines.some((l) => KEEP_RE.test(l))])
    const todos = splitTodos(lines)
    const names = todos ? todos.groups.flatMap((g) => (g.name !== null ? [g.name] : [])) : []
    if (heading !== null && names.length) subsections.set(heading, names)
  }

  const sections = splitSections(existing ?? template)
  const report: string[] = []
  const unsortedOut: CarryResult['unsorted'] = []

  const noteUnsorted = (heading: string, unsorted: string[], verb: string): void => {
    if (!unsorted.length) return
    const sub = (subsections.get(heading) as string[]).at(-1) as string
    report.push(`${heading}: ${countItems(unsorted)} item(s) weren't in a subsection, ${verb} ${sub}:`)
    const items = unsorted.filter((l) => !startsWithSpace(l)).map((l) => l.trim())
    for (const item of items) report.push(`    ${item}`)
    unsortedOut.push({ section: heading, subsection: sub, items })
  }

  sections.forEach((section, idx) => {
    const { heading, lines: original } = section
    if (heading === null) return
    const todos = prevSections.get(heading) ?? null
    const lines = stripEmpty(original)
    const done = todos?.done ?? []
    let groups = todos?.groups ?? []
    let keep = prevKeep.get(heading) ?? null
    const typed = lines.some((l) => TODO_RE.test(l) || DONE_RE.test(l) || KEEP_RE.test(l))
    if (typed && original.some((l) => TODO_RE.test(l))) {
      // Something was already typed into To-Do, Done or Keep: merge, don't rebuild.
      const arranged = arrange(heading, groups, subsections)
      const merged = merge(original, arranged.groups, done, keep)
      sections[idx] = { heading, lines: merged.lines }
      report.push(
        `${heading}: already had items, merged: carried ${merged.addedOpen} open, ${merged.addedDone} done (anything already there was skipped)`
      )
      noteUnsorted(heading, arranged.unsorted, 'placed in')
      return
    }
    if (lines.some((l) => DONE_RE.test(l))) {
      report.push(`${heading}: has a Done list but no To-Do list, left alone`)
      return
    }
    if (lines.some((l) => KEEP_RE.test(l))) keep = null // the new note already has its own Keep section
    const openCount = groups.reduce((n, g) => n + countItems(g.items), 0)
    if (!openCount && !done.length && !keep && !subsections.has(heading)) {
      const why = todos === null ? 'no To-Do list' : 'an empty To-Do list'
      report.push(`${heading}: ${why} in ${previousIso}, nothing carried`)
      return
    }
    const arranged = arrange(heading, groups, subsections)
    groups = arranged.groups
    const [hasDone, hasKeepTemplate] = templateHeads.get(heading) ?? [false, false]
    const hasKeep = hasKeepTemplate && !lines.some((l) => KEEP_RE.test(l))
    sections[idx] = { heading, lines: withTodos(lines, groups, done, keep, hasDone, hasKeep) }
    report.push(`${heading}: carried ${openCount} open, ${countItems(done)} done${keep ? ', Keep section' : ''}`)
    noteUnsorted(heading, arranged.unsorted, 'placed in')
  })

  const names = new Set(sections.map((s) => s.heading))
  for (const [heading, todos] of prevSections) {
    if (heading === null || !todos) continue
    if ((todos.groups.some((g) => g.items.length) || todos.done.length) && !names.has(heading)) {
      report.push(`${heading}: has open to-dos in ${previousIso} but no such section in the new note, not carried`)
    }
  }

  return { text: join(sections), report, unsorted: unsortedOut }
}

const DAY_MS = 86_400_000

/** The ISO dates after `latest` up to and including `until`, oldest first. Empty when `latest` is not earlier. */
export function missingDailyDates(latest: string, until: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${until}T00:00:00Z`)
  for (let ms = Date.parse(`${latest}T00:00:00Z`) + DAY_MS; ms <= end; ms += DAY_MS) {
    out.push(new Date(ms).toISOString().slice(0, 10))
  }
  return out
}
