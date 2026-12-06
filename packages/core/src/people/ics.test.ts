import { describe, expect, it } from 'vitest'
import { type CalendarEvent, eventStamp, parseIcs } from './ics'

/** The events of a feed the test knows is a calendar. */
function events(text: string): CalendarEvent[] {
  const parsed = parseIcs(text)
  if (!parsed) throw new Error('not a calendar')
  return parsed
}

const feed = (...events: string[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', e, 'END:VEVENT']), 'END:VCALENDAR'].join(
    '\r\n'
  )

describe('parseIcs', () => {
  it('is null for text that is not a calendar', () => {
    expect(parseIcs('<html>Not found</html>')).toBeNull()
  })

  it('reads a floating timed event as local time, with its length and guests', () => {
    const [event] = events(
      feed(
        [
          'UID:abc@google.com',
          'SUMMARY:Meeting De Poel\\, coördinatie',
          'DTSTART:20261208T140000',
          'DTEND:20261208T153000',
          'ORGANIZER;CN=Alexander:mailto:Alex@Example.com',
          'ATTENDEE;CN="Joris: directie";PARTSTAT=ACCEPTED:mailto:joris@school.be'
        ].join('\r\n')
      )
    )
    expect(event).toEqual({
      uid: 'abc@google.com',
      title: 'Meeting De Poel, coördinatie',
      date: '2026-12-08',
      time: '14:00',
      minutes: 90,
      cancelled: false,
      recurring: false,
      emails: ['alex@example.com', 'joris@school.be']
    })
  })

  it('turns a UTC time into local time', () => {
    const [event] = events(feed('UID:u\r\nSUMMARY:x\r\nDTSTART:20261208T130000Z\r\nDURATION:PT45M'))
    const local = new Date(Date.UTC(2026, 11, 8, 13, 0, 0))
    const pad = (n: number): string => String(n).padStart(2, '0')
    expect(event.time).toBe(`${pad(local.getHours())}:${pad(local.getMinutes())}`)
    expect(event.minutes).toBe(45)
  })

  it('turns a time in a named zone into local time', () => {
    const [event] = events(
      feed(
        'UID:z\r\nSUMMARY:x\r\nDTSTART;TZID=Europe/Brussels:20261208T140000\r\nDTEND;TZID=Europe/Brussels:20261208T150000'
      )
    )
    // 14:00 in Brussels in December is 13:00 UTC.
    const local = new Date(Date.UTC(2026, 11, 8, 13, 0, 0))
    const pad = (n: number): string => String(n).padStart(2, '0')
    expect(event.time).toBe(`${pad(local.getHours())}:${pad(local.getMinutes())}`)
    expect(event.minutes).toBe(60)
  })

  it('takes a time in a zone it does not know as local time', () => {
    const [event] = events(feed('UID:q\r\nSUMMARY:x\r\nDTSTART;TZID=Nowhere/Else:20261208T090000\r\nDURATION:PT1H'))
    expect(event).toMatchObject({ date: '2026-12-08', time: '09:00', minutes: 60 })
  })

  it('reads an all-day event without a time or length', () => {
    const [event] = events(
      feed('UID:d\r\nSUMMARY:Studiedag\r\nDTSTART;VALUE=DATE:20270115\r\nDTEND;VALUE=DATE:20270116')
    )
    expect(event).toMatchObject({ date: '2027-01-15', time: '', minutes: null })
  })

  it('unfolds long lines and marks cancelled and repeating events', () => {
    const list = events(
      feed(
        'UID:c\r\nSUMMARY:Lange\r\n  titel\r\nDTSTART:20261201T100000\r\nSTATUS:CANCELLED',
        'UID:r\r\nSUMMARY:Wekelijks\r\nDTSTART:20261201T100000\r\nRRULE:FREQ=WEEKLY'
      )
    )
    expect(list[0]).toMatchObject({ title: 'Lange titel', cancelled: true, recurring: false })
    expect(list[1].recurring).toBe(true)
  })

  it('skips an event without a start', () => {
    expect(events(feed('UID:x\r\nSUMMARY:No date'))).toEqual([])
  })
})

describe('eventStamp', () => {
  const base = events(feed('UID:s\r\nSUMMARY:A\r\nDTSTART:20261208T140000\r\nDTEND:20261208T150000'))[0]

  it('stays the same for the same event, whatever the guest order', () => {
    expect(eventStamp({ ...base, emails: ['a@x', 'b@x'] })).toBe(eventStamp({ ...base, emails: ['b@x', 'a@x'] }))
  })

  it('changes when the time moves', () => {
    expect(eventStamp({ ...base, time: '15:00' })).not.toBe(eventStamp(base))
  })
})
