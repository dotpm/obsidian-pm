import { describe, expect, it } from 'vitest'
import { carryTodos, dailyNotePath, latestDailyBefore, missingDailyDates } from './carryTodos'

const TEMPLATE = `## Notes Ilo

### To-Do
- [ ] 

### Done

### Keep

## Notes Lex

### To-Do
#### Outreach
- [ ] 
#### Research
- [ ] 
#### Other
- [ ] 

### Done

### Keep
`

const PREVIOUS = `## Notes Ilo

### To-Do
- [ ] call the bank
- [x] send invoice
- plain bullet
- ~~old thing~~
- [ ] 

### Done
- [x] ancient history

### Keep
- phone: 555
  - ext 2

## Notes Lex

### To-Do
- [ ] loose item
#### Outreach
- [ ] mail the school
  - [ ] draft first
#### Research
- [x] read paper
- [ ] 

## Notes Claude

### To-Do
- [ ] build log item
`

const carry = (existing: string | null = null) =>
  carryTodos({ existing, template: TEMPLATE, previous: PREVIOUS }, '2026-11-29')

describe('carryTodos', () => {
  it('carries open items, done items and Keep into a fresh note', () => {
    const { text } = carry()
    const ilo = text.slice(text.indexOf('## Notes Ilo'), text.indexOf('## Notes Lex'))
    expect(ilo).toContain('### To-Do\n- [ ] call the bank\n- [ ] plain bullet\n- [ ] \n')
    expect(ilo).toContain('### Done\n- [x] send invoice\n- [x] old thing\n')
    expect(ilo).not.toContain('ancient history')
    expect(ilo).toContain('### Keep\n- phone: 555\n  - ext 2')
  })

  it('keeps each person in their own section and files loose items under the last subsection', () => {
    const { text, unsorted } = carry()
    const lex = text.slice(text.indexOf('## Notes Lex'))
    expect(lex).toContain('#### Outreach\n- [ ] mail the school\n  - [ ] draft first\n- [ ] \n')
    expect(lex).toContain('#### Other\n- [ ] loose item\n- [ ] \n')
    expect(lex).toContain('### Done\n- [x] read paper\n')
    expect(unsorted).toEqual([{ section: 'Notes Lex', subsection: 'Other', items: ['- [ ] loose item'] }])
  })

  it('reports sections the new note does not have instead of copying them', () => {
    const { text, report } = carry()
    expect(text).not.toContain('Notes Claude')
    expect(report.some((l) => l.startsWith('Notes Claude:') && l.includes('not carried'))).toBe(true)
  })

  it('merges into a note that already has items and adds nothing the second time', () => {
    const first = carry().text
    const typed = first.replace('- [ ] call the bank\n', '- [ ] call the bank\n- [ ] something typed today\n')
    const second = carry(typed).text
    expect(second).toBe(typed)
  })

  it('never removes what is already written', () => {
    const typed = TEMPLATE.replace('### To-Do\n- [ ] \n\n### Done', '### To-Do\n- [ ] my own item\n\n### Done')
    const { text } = carry(typed)
    expect(text).toContain('- [ ] my own item')
    expect(text).toContain('- [ ] call the bank')
    expect(text.indexOf('call the bank')).toBeLessThan(text.indexOf('my own item'))
  })
})

describe('daily note paths', () => {
  it('lays notes out by year and month', () => {
    expect(dailyNotePath('Daily Notes', '2026-10-30')).toBe('Daily Notes/2026/Oct/2026-10-30.md')
  })

  it('finds the latest note strictly before a date, however far back', () => {
    const paths = [
      'Daily Notes/2026/Nov/2026-11-27.md',
      'Daily Notes/2026/Nov/2026-11-29.md',
      'Daily Notes/2026/Nov/not-a-date.md',
      'Elsewhere/2026-11-30.md'
    ]
    expect(latestDailyBefore('Daily Notes', paths, '2026-12-04')?.iso).toBe('2026-11-29')
    expect(latestDailyBefore('Daily Notes', paths, '2026-11-29')?.iso).toBe('2026-11-27')
    expect(latestDailyBefore('Daily Notes', paths, '2026-11-01')).toBeNull()
  })

  it('lists the dates between the last note and today', () => {
    expect(missingDailyDates('2026-11-29', '2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
    expect(missingDailyDates('2026-12-02', '2026-12-02')).toEqual([])
    expect(missingDailyDates('2026-12-05', '2026-12-02')).toEqual([])
    expect(missingDailyDates('2026-02-27', '2026-03-01')).toEqual(['2026-02-28', '2026-03-01'])
  })
})
