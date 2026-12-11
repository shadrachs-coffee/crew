import { describe, expect, it } from 'vitest'
import { DEFAULT_SHOP_REPORT as T, needsAttention, pctChange, rateChange, rateMax, rateMin, score, storeChecks, summaryText, type StoreFacts } from '../shared/shopReport'

const facts = (over: Partial<StoreFacts> = {}): StoreFacts => ({
  timeOffAnswerDays: 1,
  timeOffCount: 5,
  timeOffWaiting: 0,
  lateReviewDays: null,
  lateReviewCount: 0,
  lateWaiting: 0,
  alertAckDays: 0.5,
  alertCount: 4,
  availabilityAnswerDays: 1,
  availabilityCount: 3,
  reviewsOverdue: 0,
  raiseChecksOverdue: 0,
  repeatedWaits: 0,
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
  unusualNextWeek: null,
  weeks: [],
  timecards: true,
  missedClockOuts: 0,
  retroPunches: 0,
  punches30: 400,
  lastWeekWorked: 238 * 60,
  lastWeekScheduled: 240 * 60,
  lateClockIns4w: 0,
  sales: null,
  headcount: 12,
  avgTenureMonths: 14,
  trainees: 2,
  noAvailability: 0,
  raiseRequestsWaiting: 0,
  crewSince: '2026-09-07',
  newToCrew: false,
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
    expect(rateChange(2, [3, 10])).toBe('ok')
    expect(rateChange(-3, [3, 10])).toBe('ok')
    expect(rateChange(-9.9, [3, 10])).toBe('watch')
    expect(rateChange(-10.1, [3, 10])).toBe('behind')
    expect(rateChange(null, [3, 10])).toBe('none')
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
    // No attendance flags yet, sales not built, build time never rated: no rating, with a note.
    for (const key of ['lateReview', 'salesWow', 'splhWow', 'buildTime']) {
      const c = checks.find((x) => x.key === key)!
      expect(c.rating).toBe('none')
      expect(c.note).toBeTruthy()
    }
    expect(checks.find((x) => x.key === 'buildTime')!.info).toBe(true)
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
    expect(r('buildTime')).toBe('none') // shown, never rated
    expect(r('hoursVsTypical')).toBe('watch') // -25%: the Watch band runs to 25
    expect(r('workedVsScheduled')).toBe('behind') // 270h vs 240h = +12.5%, past the 10% Watch band
  })

  it('rates response times only once there are enough items', () => {
    const slow = { timeOffAnswerDays: 9, alertAckDays: 9, availabilityAnswerDays: 9 }
    const r = (f: Partial<StoreFacts>, k: string) => storeChecks(facts({ ...slow, ...f }), T).find((c) => c.key === k)!
    expect(r({}, 'timeOffAnswer').rating).toBe('behind')
    expect(r({ timeOffCount: 2 }, 'timeOffAnswer').rating).toBe('none')
    expect(r({ timeOffCount: 2 }, 'timeOffAnswer').note).toBe('Only 2 requests in 90 days; rated from 3.')
    expect(r({ alertCount: 0 }, 'alertAck').note).toBe('No updates in 90 days.')
    expect(r({ availabilityCount: 3 }, 'availabilityAnswer').rating).toBe('behind')
  })

  it('rates overtime per 15 team members and hand-added punches as a share of punches', () => {
    const r = (f: Partial<StoreFacts>, k: string) => storeChecks(facts(f), T).find((c) => c.key === k)!
    expect(r({ over40: 1, headcount: 30 }, 'over40').rating).toBe('watch') // 0.5 per 15
    expect(r({ over40: 2, headcount: 30 }, 'over40').rating).toBe('watch') // 1 per 15
    expect(r({ over40: 2, headcount: 12 }, 'over40').rating).toBe('behind') // 2.5 per 15
    expect(r({ over40: 2, headcount: 12 }, 'over40').value).toBe('2 (2.5 per 15 people)')
    expect(r({ retroPunches: 8, punches30: 400 }, 'retroPunches').rating).toBe('ok') // 2%
    expect(r({ retroPunches: 12, punches30: 400 }, 'retroPunches').rating).toBe('watch') // 3%
    expect(r({ retroPunches: 21, punches30: 400 }, 'retroPunches').rating).toBe('behind') // 5.25%
    expect(r({ retroPunches: 0, punches30: 0 }, 'retroPunches').rating).toBe('none')
  })

  it('allows one shift outside availability', () => {
    const r = (v: number) => storeChecks(facts({ outsideAvailability: v }), T).find((c) => c.key === 'outsideAvailability')!.rating
    expect([r(1), r(2), r(4), r(5)]).toEqual(['ok', 'watch', 'watch', 'behind'])
  })

  it("doesn't compare a holiday or promo week with a typical week", () => {
    const c = storeChecks(facts({ nextWeekMinutes: 120 * 60, unusualNextWeek: 'a promo (Double rewards)' }), T).find((x) => x.key === 'hoursVsTypical')!
    expect(c.rating).toBe('none')
    expect(c.note).toBe('Not rated: next week has a promo (Double rewards).')
  })

  it('shows a store new to Crew as New, with nothing rated', () => {
    const checks = storeChecks(facts({ newToCrew: true, crewSince: '2026-11-30', weeksOverdue: 2 }), T)
    expect(score(checks).rated).toBe(0)
    expect(checks.find((c) => c.key === 'weeksOverdue')!.note).toBe('New to Crew (since the week of 2026-11-30); rated after 4 weeks.')
    const text = summaryText([{ id: 3, name: 'Paragould', manager: null, checks, newToCrew: true }], 'x')
    expect(text).toContain('Paragould: new to Crew, not rated yet')
  })

  it('rates attendance review once there are enough flags', () => {
    const r = (f: Partial<StoreFacts>, k: string) => storeChecks(facts(f), T).find((c) => c.key === k)!
    expect(r({ lateReviewDays: 1.5, lateReviewCount: 4 }, 'lateReview').rating).toBe('ok')
    expect(r({ lateReviewDays: 5, lateReviewCount: 4 }, 'lateReview').rating).toBe('behind')
    expect(r({ lateReviewDays: 5, lateReviewCount: 2 }, 'lateReview').note).toBe('Only 2 flags in 90 days; rated from 3.')
    expect(r({ lateWaiting: 3 }, 'lateWaiting').rating).toBe('behind')
    expect(r({ lateWaiting: null, timecards: false }, 'lateWaiting').note).toMatch(/No Touchpoint timecards/)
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
    expect(text).toContain('Caraway Road (Ethan Moore): 20/20 on track')
    expect(text).toContain('Conway: 18/20 on track, 1 behind, 1 to watch')
    expect(text).toContain('Behind:\n- Conway: schedules overdue — 1')
  })
})
