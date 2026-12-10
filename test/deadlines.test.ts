import { describe, expect, it } from 'vitest'
import { zonedToUtc } from '../shared/dates'
import { buildMinutesFor, deadlineStatus, deadlineText, noticeDue, publishDeadline, publishedOnTime, standardText, timeLeftText } from '../shared/deadlines'

const TZ = 'America/Chicago'
const S = { publishDaysBefore: 9, publishDeadlineMinutes: 19 * 60 }
const at = (date: string, h: number, m = 0) => zonedToUtc(date, h * 60 + m, TZ)

describe('publishDeadline', () => {
  it('is the Saturday 9 days before the week, at 7 PM store time', () => {
    const d = publishDeadline('2026-12-21', S, TZ)
    expect(d.date).toBe('2026-12-12')
    expect(d.at).toBe(at('2026-12-12', 19))
    expect(deadlineText(d)).toBe('Sat, Dec 12 at 7:00 PM')
    expect(publishDeadline('2026-12-23', S, TZ).week).toBe('2026-12-21') // any day in the week
  })

  it('describes the standard from the settings', () => {
    expect(standardText(S)).toBe('Standard: 2 weeks published ahead, each new week by Saturday at 7:00 PM.')
  })
})

describe('deadlineStatus', () => {
  const now = at('2026-12-10', 14) // Thu 2 PM
  const today = '2026-12-10'
  it('lists unpublished weeks past due and the next one due', () => {
    const s = deadlineStatus([{ week: '2026-12-07', firstPublishedAt: 1 }], now, today, S, TZ, 13)
    expect(s.overdue.map((d) => d.week)).toEqual(['2026-12-14']) // due Sat Dec 5
    expect(s.next?.week).toBe('2026-12-21') // due Sat Dec 12, 7 PM
    expect(s.next?.msLeft).toBe(at('2026-12-12', 19) - now)
    expect(s.next?.urgent).toBe(false) // 53 hours left
  })

  it('turns urgent within 48 hours and skips published weeks', () => {
    const later = at('2026-12-10', 20) // 47 hours left
    const weeks = [
      { week: '2026-12-07', firstPublishedAt: 1 },
      { week: '2026-12-14', firstPublishedAt: 2 },
    ]
    const s = deadlineStatus(weeks, later, today, S, TZ, 13)
    expect(s.overdue).toEqual([])
    expect(s.next?.urgent).toBe(true)
  })

  it('counts this week as overdue if it was never published', () => {
    expect(deadlineStatus([], now, today, S, TZ, 3).overdue.map((d) => d.week)).toEqual(['2026-12-07', '2026-12-14'])
  })
})

describe('on time, build time, notices', () => {
  const d = publishDeadline('2026-12-21', S, TZ)
  it('judges on time by the first publish', () => {
    expect(publishedOnTime(null, d)).toBeNull()
    expect(publishedOnTime(d.at, d)).toBe(true)
    expect(publishedOnTime(d.at + 1, d)).toBe(false)
  })

  it('adds gaps up to 10 minutes, otherwise 1 minute', () => {
    expect(buildMinutesFor(null, 1000)).toBe(1)
    expect(buildMinutesFor(0, 30_000)).toBe(1)
    expect(buildMinutesFor(0, 4 * 60_000 + 1)).toBe(5)
    expect(buildMinutesFor(0, 10 * 60_000)).toBe(10)
    expect(buildMinutesFor(0, 10 * 60_000 + 1)).toBe(1)
  })

  it('reminds within 24 hours and logs late within a week of the deadline', () => {
    expect(noticeDue(d, d.at - 25 * 3_600_000)).toBeNull()
    expect(noticeDue(d, d.at - 23 * 3_600_000)).toBe('reminder')
    expect(noticeDue(d, d.at)).toBe('late')
    expect(noticeDue(d, d.at + 8 * 86_400_000)).toBeNull()
  })

  it('formats time left', () => {
    expect(timeLeftText((3 * 24 + 4) * 3_600_000 + 59_000)).toBe('3 days 4 hr')
    expect(timeLeftText(5 * 3_600_000 + 20 * 60_000)).toBe('5 hr 20 min')
    expect(timeLeftText(12 * 60_000)).toBe('12 min')
    expect(timeLeftText(-5)).toBe('0 min')
  })
})
