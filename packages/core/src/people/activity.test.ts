import { describe, expect, it } from 'vitest'
import { addLogLine, formatLogLine, latestDate, parseLog } from './activity'

const line = formatLogLine({
  date: '2026-12-06',
  who: 'Ilo',
  channel: 'Telefoon',
  summary: 'Belt  terug\nna de evaluaties'
})

describe('contact log', () => {
  it('writes one plain bullet, keeping the separator out of the fields', () => {
    expect(line).toBe('- 2026-12-06 · Ilo · Telefoon · Belt terug na de evaluaties')
    expect(formatLogLine({ date: '2026-12-01', who: 'Ilo · Lex', channel: 'Live', summary: 'x' })).toBe(
      '- 2026-12-01 · Ilo, Lex · Live · x'
    )
  })

  it('reads bullets and old table rows, newest first', () => {
    const body = [
      '## Contactgeschiedenis',
      '',
      '- 2026-11-02 · Lex · Meeting · Demo gegeven · goed ontvangen',
      '',
      '| Datum | Wie | Kanaal | Samenvatting |',
      '|---|---|---|---|',
      '| 2026-12-01 | Ilo | Mail | Offerte |',
      '- gewoon een lijstje'
    ].join('\n')
    expect(parseLog(body)).toEqual([
      { date: '2026-12-01', who: 'Ilo', channel: 'Mail', summary: 'Offerte' },
      { date: '2026-11-02', who: 'Lex', channel: 'Meeting', summary: 'Demo gegeven · goed ontvangen' }
    ])
  })

  it('adds the line at the top of the section', () => {
    const body = '## Wie is dit\n\n## Contactgeschiedenis\n\n- 2026-11-02 · Lex · Meeting · Demo\n\n## Notities\n'
    expect(addLogLine(body, line)).toBe(
      `## Wie is dit\n\n## Contactgeschiedenis\n\n${line}\n- 2026-11-02 · Lex · Meeting · Demo\n\n## Notities\n`
    )
  })

  it('keeps a blank line before the next heading of an empty section', () => {
    expect(addLogLine('## Contactgeschiedenis\n## Notities\n', line)).toBe(
      `## Contactgeschiedenis\n\n${line}\n\n## Notities\n`
    )
  })

  it('makes the section when there is none', () => {
    expect(addLogLine('## Notities\n\nIets.\n', line)).toBe(
      `## Notities\n\nIets.\n\n## Contactgeschiedenis\n\n${line}\n`
    )
    expect(addLogLine('', line)).toBe(`## Contactgeschiedenis\n\n${line}\n`)
  })

  it('finds the newest date', () => {
    expect(latestDate(['2026-01-02', '', '2026-03-01'])).toBe('2026-03-01')
    expect(latestDate([])).toBe('')
  })
})
