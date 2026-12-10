import { describe, expect, it } from 'vitest'
import { DEFAULT_SHOP_REPORT as T, needsAttention, pctChange, rateChange, rateMax, rateMin, score, storeChecks, summaryText, type StoreFacts } from '../shared/shopReport'

const facts = (over: Partial<StoreFacts> = {}): StoreFacts => ({
  timeOffAnswerDays: 1,
  timeOffWaiting: 0,
  lateReviewDays: null,
  lateWaiting: null,
  alertAckDays: 0.5,
  availabilityAnswerDays: 1,
  reviewsOverdue: 0,
  raisesOverdue: 0,
  followUpsOverdue: 0,
  weeksOverdue: 0,
  onTimePct: 100,
  onTimeWeeks: 6,
  avgDaysAhead: 12,
  nextDeadline: { week: '2026-12-21', at: 0, msLeft: 3 * 86_400_000, urgent: false },
  buildMinutesAvg: 45,
  outsideAvailability: 0,
  outsideHours: 0,
  over40: 0,
  missingCoreDays: 0,
  nextWeekMinutes: 236 * 60,
  typicalWeekMinutes: 240 * 60,
  weeks: [],
  timecards: true,
  missedClockOuts: 0,
  retroPunches: 0,
  lastWeekWorked: 238 * 60,
  lastWeekScheduled: 240 * 60,
  lateClockIns4w: 0,
  sales: null,
  headcount: 12,
  avgTenureMonths: 14,
  trainees: 2,
  noAvailability: 0,
  raiseRequestsWaiting: 0,
  ...over,
})

describe('ratings', () => {
  it('rates lower-is-better values against a band', () => {
    expect(rateMax(2, [2, 4])).toBe('ok')
    expect(rateMax(3.5, [2, 4])).toBe('watch')
    expect(rateMax(4.01, [2, 4])).toBe('behind')
    expect(rateMax(null, [2, 4])).toBe('none')
    expect(rateMax(1, [0, 0])).toBe('behind') // no Watch band
  })

  it('rates higher-is-better values and changes', () => {
    expect(rateMin(100, [100, 80])).toBe('ok')
    expect(rateMin(80, [100, 80])).toBe('watch')
    expect(rateMin(79, [100, 80])).toBe('behind')
    expect(rateChange(2, 5)).toBe('ok')
    expect(rateChange(-4.9, 5)).toBe('watch')
    expect(rateChange(-5, 5)).toBe('behind')
    expect(rateChange(null, 5)).toBe('none')
    expect(pctChange(0, 5)).toBeNull()
    expect(pctChange(200, 150)).toBe(-25)
  })
})

describe('storeChecks', () => {
  it('a healthy store is on track on every rated check; missing sources are No data', () => {
    const checks = storeChecks(facts(), T)
    const s = score(checks)
    expect(s.behind).toBe(0)
    expect(s.watch).toBe(0)
    expect(s.onTrack).toBe(s.rated)
    // Attendance review and sales aren't built: those checks have no data and a note.
    for (const key of ['lateReview', 'lateWaiting', 'salesWow', 'splhWow']) {
      const c = checks.find((x) => x.key === key)!
      expect(c.rating).toBe('none')
      expect(c.note).toBeTruthy()
    }
    expect(s.rated).toBe(checks.length - 4)
  })

  it('flags problems with the spec thresholds', () => {
    const checks = storeChecks(
      facts({ timeOffWaiting: 2, weeksOverdue: 1, onTimePct: 83, nextDeadline: { week: '2026-12-21', at: 0, msLeft: 20 * 3_600_000, urgent: true }, buildMinutesAvg: 130, nextWeekMinutes: 180 * 60, lastWeekWorked: 270 * 60 }),
      T,
    )
    const r = (k: string) => checks.find((c) => c.key === k)!.rating
    expect(r('timeOffWaiting')).toBe('behind')
    expect(r('weeksOverdue')).toBe('behind')
    expect(r('onTime')).toBe('watch')
    expect(r('nextDeadline')).toBe('watch')
    expect(r('buildTime')).toBe('behind')
    expect(r('hoursVsTypical')).toBe('behind') // -25%
    expect(r('workedVsScheduled')).toBe('behind') // 270h vs 240h = +12.5%, past the 12% Watch band
  })

  it('timecard checks are No data without Touchpoint timecards', () => {
    const checks = storeChecks(facts({ timecards: false, missedClockOuts: 5 }), T)
    expect(checks.filter((c) => c.section === 'timecards').every((c) => c.rating === 'none')).toBe(true)
  })
})

describe('needs attention and summary', () => {
  const good = { id: 1, name: 'Caraway Road', manager: 'Ethan Moore', checks: storeChecks(facts(), T) }
  const bad = { id: 2, name: 'Conway', manager: null, checks: storeChecks(facts({ weeksOverdue: 1, reviewsOverdue: 1 }), T) }
  it('lists Behind before Watch', () => {
    const items = needsAttention([good, bad])
    expect(items.map((i) => [i.storeName, i.rating, i.text])).toEqual([
      ['Conway', 'behind', 'schedules overdue — 1'],
      ['Conway', 'watch', 'reviews overdue — 1'],
    ])
  })

  it('writes a plain-text summary', () => {
    const text = summaryText([good, bad], 'Nathan Maddox · Dec 10, 2026')
    expect(text).toContain('Caraway Road (Ethan Moore): 19/19 on track')
    expect(text).toContain('Conway: 17/19 on track, 1 behind, 1 to watch')
    expect(text).toContain('Behind:\n- Conway: schedules overdue — 1')
  })
})
