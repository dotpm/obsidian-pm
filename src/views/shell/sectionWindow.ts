import { EditorState, type Extension, RangeSet, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'

/** The heading, without its `#`s, of the section an editor is narrowed to. Null shows the whole note. */
export const setSectionHeading = StateEffect.define<string | null>()

interface SectionState {
  heading: string | null
  /** The body of the section, between its heading line and the next heading of its level or above. */
  body: { from: number; to: number } | null
  /** Blocks over everything outside the body. Also what the cursor must skip. */
  hidden: DecorationSet
}

/** An editor with no section: nothing hidden. Shared, so such editors never reallocate it. */
const WHOLE_NOTE: SectionState = { heading: null, body: null, hidden: Decoration.none }

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const FENCE = /^\s*(```|~~~)/

/** Finds the body of the section under `heading`. A heading inside a code fence does not count. */
export function findSection(doc: string, heading: string): { from: number; to: number } | null {
  let offset = 0
  let fenced = false
  let level = 0
  let from = -1
  let to = doc.length
  for (const line of doc.split('\n')) {
    const next = offset + line.length + 1
    if (FENCE.test(line)) fenced = !fenced
    else if (!fenced) {
      const m = HEADING.exec(line)
      if (m) {
        if (from < 0) {
          if (m[2] === heading) {
            level = m[1].length
            from = Math.min(next, doc.length)
          }
        } else if (m[1].length <= level) {
          to = Math.max(from, offset - 1)
          break
        }
      }
    }
    offset = next
  }
  return from < 0 ? null : { from, to }
}

function windowOf(doc: string, heading: string): SectionState {
  const body = findSection(doc, heading)
  if (!body) return { heading, body, hidden: Decoration.none }
  // Stop short of the line break so the first and last lines of the body stay whole lines.
  const block = Decoration.replace({ block: true })
  const ranges = []
  if (body.from > 1) ranges.push(block.range(0, body.from - 1))
  if (body.to < doc.length) ranges.push(block.range(body.to, doc.length))
  return { heading, body, hidden: RangeSet.of(ranges) }
}

const windowField = StateField.define<SectionState>({
  create: () => WHOLE_NOTE,
  update(value, tr) {
    let heading = value.heading
    for (const effect of tr.effects) if (effect.is(setSectionHeading)) heading = effect.value
    if (heading === null) return WHOLE_NOTE
    if (heading === value.heading && !tr.docChanged) return value
    return windowOf(tr.state.doc.toString(), heading)
  },
  provide: (field) => [
    EditorView.decorations.from(field, (win) => win.hidden),
    EditorView.atomicRanges.of((view) => view.state.field(field).hidden)
  ]
})

const USER_EVENTS = ['input', 'delete', 'move']

/** Typing must not reach the hidden lines, for instance by backspacing into the heading. */
const guard = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !USER_EVENTS.some((event) => tr.isUserEvent(event))) return tr
  const body = tr.startState.field(windowField).body
  if (!body) return tr
  let outside = false
  tr.changes.iterChangedRanges((from, to) => {
    if (from < body.from || to > body.to) outside = true
  })
  return outside ? [] : tr
})

/**
 * Narrows an editor to one section of the note. The rest stays in the document, hidden and
 * out of reach of the cursor, so two editors on one file each show their own part and a save
 * from either writes the whole note. Nothing changes until `setSectionHeading` is dispatched.
 */
export const sectionWindow: Extension = [windowField, guard]
