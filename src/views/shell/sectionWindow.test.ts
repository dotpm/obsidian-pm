import { describe, expect, it } from 'vitest'
import { findSection } from './sectionWindow'

const note = [
  '## Notes Ilo',
  'one',
  '',
  '### To-Do',
  '- [ ] a',
  '',
  '## Notes Lex',
  'two',
  '',
  '## Notes Claude',
  'three'
].join('\n')

const slice = (heading: string, doc = note): string | null => {
  const range = findSection(doc, heading)
  return range && doc.slice(range.from, range.to)
}

describe('findSection', () => {
  it('takes the body up to the next heading of the same level, subsections included', () => {
    expect(slice('Notes Ilo')).toBe('one\n\n### To-Do\n- [ ] a\n')
  })

  it('takes a middle section without its neighbours', () => {
    expect(slice('Notes Lex')).toBe('two\n')
  })

  it('runs to the end of the note for the last section', () => {
    expect(slice('Notes Claude')).toBe('three')
  })

  it('returns null for a missing heading', () => {
    expect(findSection(note, 'Notes Bob')).toBeNull()
  })

  it('ignores headings inside code fences', () => {
    const fenced = '## A\n```\n## B\n```\ntext\n## C'
    expect(slice('A', fenced)).toBe('```\n## B\n```\ntext')
  })

  it('gives an empty body for a heading with nothing under it', () => {
    const empty = '## A\n## B\nx'
    expect(slice('A', empty)).toBe('')
  })
})
