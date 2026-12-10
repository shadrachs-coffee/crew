import { describe, expect, it } from 'vitest'
import { DEFAULT_FOLLOW_UP_RULES as R, gradeSinceOf, raiseCheckDue, raiseCheckNote, raiseDeniedNote, raiseWaitNote, validateWait, waitStreak } from '../shared/followups'
import { DEFAULT_SHOP_REPORT as T, storeChecks } from '../shared/shopReport'
import { DEFAULT_SETTINGS } from '../shared/constants'
import { growthSchedule } from '../shared/rules'

const TODAY = '2026-12-10'

describe('raise checks: when they come due', () => {
  it('counts from the latest of hire, last raise and last promotion', () => {
    expect(gradeSinceOf(['2024-03-01', '2025-06-10', null])).toBe('2025-06-10')
    expect(gradeSinceOf([null, undefined])).toBeNull()
  })

  it('is due one period after that date', () => {
    expect(raiseCheckDue('2026-09-11', 90, TODAY, 1, R)).toBe('2026-12-10')
    expect(raiseCheckDue('2026-10-01', 90, TODAY, 1, R)).toBe('2026-12-30')
    expect(raiseCheckDue(null, 90, TODAY, 1, R)).toBeNull()
  })

  it('a check up to 2 weeks past due is due today; older ones are spread over the next 4 weeks', () => {
    expect(raiseCheckDue('2026-09-01', 90, TODAY, 1, R)).toBe(TODAY) // due Nov 30
    const spread = [0, 1, 2, 3, 4].map((id) => raiseCheckDue('2025-01-01', 365, TODAY, id, R))
    expect(spread).toEqual(['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07', '2026-12-17'])
  })

  it('the team list shows the next raise check from the same date', () => {
    const g = growthSchedule({ role: 'barista', hireDate: '2024-01-01', lastReviewDate: null, lastRaiseDate: '2025-02-01', gradeSince: '2025-08-01' }, DEFAULT_SETTINGS, TODAY)
    expect(g.nextRaise).toBe('2026-08-01')
    // A promotion recorded only as gradeSince still wins over an older raise date.
    expect(growthSchedule({ role: 'trainee', hireDate: '2026-11-01', lastReviewDate: null, lastRaiseDate: null }, DEFAULT_SETTINGS, TODAY).nextRaise).toBe('2027-01-30')
  })
})

describe('raise checks: waiting', () => {
  const day = 86_400_000
  const since = Date.UTC(2026, 0, 1)
  const c = (decision: 'wait' | 'recommended' | null, doneDay: number | null, createdDay: number) => ({ decision, doneAt: doneDay == null ? null : since + doneDay * day, createdAt: since + createdDay * day })

  it('counts Waits in a row, newest first, since the last raise or promotion', () => {
    expect(waitStreak([c('wait', 10, 5), c('wait', 70, 11), c(null, null, 71)], since)).toBe(2)
    expect(waitStreak([c('wait', 10, 5), c('recommended', 40, 11), c('wait', 70, 41)], since)).toBe(1)
    expect(waitStreak([c('wait', -10, -20)], since)).toBe(0) // before the last raise
    expect(waitStreak([], since)).toBe(0)
  })

  it('a Wait needs a note and a date after today, within 180 days', () => {
    expect(validateWait('2027-02-08', 'Learn Hot Bar', TODAY, R)).toBeNull()
    expect(validateWait('2027-02-08', '  ', TODAY, R)).toMatch(/note/)
    expect(validateWait(TODAY, 'x', TODAY, R)).toMatch(/after today/)
    expect(validateWait('2027-06-09', 'x', TODAY, R)).toMatch(/within 180 days/)
    expect(validateWait('2027-06-08', 'x', TODAY, R)).toBeNull()
  })

  it('notes carry the reason forward', () => {
    expect(raiseCheckNote('2025-12-01', TODAY)).toBe('Same role and wage since Dec 1, 2025 (12 months). Raises are based on performance: recommend a raise or promotion, or wait and look again later.')
    expect(raiseWaitNote(1, 'Learn Hot Bar.')).toBe('Waited once. Last time: “Learn Hot Bar.” Look again: recommend a raise or promotion, or wait.')
    expect(raiseWaitNote(3, 'x')).toContain('Waited 3 times in a row.')
    expect(raiseDeniedNote('Nathan Maddox', 'Not yet.')).toBe('Nathan Maddox denied the last recommendation: “Not yet.” Look again: recommend a raise or promotion, or wait.')
  })
})

describe('raise checks on the shop report', () => {
  const base = storeChecks(
    {
      timeOffAnswerDays: 1, timeOffCount: 5, timeOffWaiting: 0, lateReviewDays: null, lateReviewCount: 0, lateWaiting: null, alertAckDays: 1, alertCount: 3, availabilityAnswerDays: 1, availabilityCount: 3,
      reviewsOverdue: 0, raiseChecksOverdue: 2, repeatedWaits: 1, followUpsOverdue: 0, weeksOverdue: 0, onTimePct: 100, onTimeWeeks: 6, avgDaysAhead: 10, nextDeadline: null, buildMinutesAvg: 40,
      outsideAvailability: 0, outsideHours: 0, over40: 0, missingCoreDays: 0, nextWeekMinutes: 0, typicalWeekMinutes: null, unusualNextWeek: null, weeks: [], timecards: false, missedClockOuts: 0,
      retroPunches: 0, punches30: 0, lastWeekWorked: null, lastWeekScheduled: null, lateClockIns4w: 0, sales: null, headcount: 12, avgTenureMonths: 12, trainees: 1, noAvailability: 0,
      raiseRequestsWaiting: 0, crewSince: '2026-01-05', newToCrew: false,
    },
    T,
  )
  it('rates overdue raise checks and people told to wait 3+ times in a row', () => {
    expect(base.find((c) => c.key === 'raiseChecksOverdue')!.rating).toBe('behind')
    expect(base.find((c) => c.key === 'repeatedWaits')!.rating).toBe('watch')
    expect(base.find((c) => c.key === 'repeatedWaits')!.label).toBe('People told to wait 3+ times in a row')
  })
})
