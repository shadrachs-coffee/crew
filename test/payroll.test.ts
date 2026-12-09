import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/constants'
import { deadlinePhase, estimatedPay, isPayday, lastEndedPeriod, locationStatus, periodContaining, periodForPayday, type PersonWeek } from '../shared/payroll'

const s = DEFAULT_SETTINGS.payroll

describe('pay periods', () => {
  it('Dec 11 pays Nov 23 – Dec 6, due Tue Dec 8 at noon', () => {
    expect(periodForPayday('2026-12-11', s)).toEqual({ payday: '2026-12-11', start: '2026-11-23', end: '2026-12-06', weeks: ['2026-11-23', '2026-11-30'], deadlineDate: '2026-12-08', deadlineMinutes: 720 })
  })
  it('Dec 25 pays Dec 7 – Dec 20, due Tue Dec 22', () => {
    expect(periodForPayday('2026-12-25', s)).toMatchObject({ start: '2026-12-07', end: '2026-12-20', deadlineDate: '2026-12-22' })
  })
  it('finds the period for any work day, before or after the anchor', () => {
    expect(periodContaining('2026-12-07', s).payday).toBe('2026-12-25')
    expect(periodContaining('2026-12-20', s).payday).toBe('2026-12-25')
    expect(periodContaining('2026-12-21', s).payday).toBe('2027-01-08')
    expect(periodContaining('2026-11-22', s).payday).toBe('2026-11-27')
  })
  it('the period being finalized is the last one that ended', () => {
    expect(lastEndedPeriod('2026-12-07', s).payday).toBe('2026-12-11')
    expect(lastEndedPeriod('2026-12-09', s).payday).toBe('2026-12-11')
    expect(lastEndedPeriod('2026-12-21', s).payday).toBe('2026-12-25')
  })
  it('knows paydays', () => {
    expect(isPayday('2026-12-25', s)).toBe(true)
    expect(isPayday('2026-11-27', s)).toBe(true)
    expect(isPayday('2026-12-18', s)).toBe(false)
  })
})

describe('deadlinePhase', () => {
  const p = periodForPayday('2026-12-11', s)
  it('reminds Monday and Tuesday morning, then is past at noon Tuesday', () => {
    expect(deadlinePhase(p, '2026-12-07', 7 * 60, s)).toBe('before')
    expect(deadlinePhase(p, '2026-12-07', 8 * 60, s)).toBe('reminder')
    expect(deadlinePhase(p, '2026-12-08', 9 * 60, s)).toBe('due_today')
    expect(deadlinePhase(p, '2026-12-08', 11 * 60 + 59, s)).toBe('due_today')
    expect(deadlinePhase(p, '2026-12-08', 12 * 60, s)).toBe('past')
    expect(deadlinePhase(p, '2026-12-10', 0, s)).toBe('past')
  })
})

describe('locationStatus', () => {
  const w = (workedMinutes: number, approved: boolean, needsFix = false, approvedAt: number | null = approved ? 5 : null): PersonWeek => ({ workedMinutes, approved, approvedAt, needsFix })
  it('is finalized when every week with hours is approved', () => {
    expect(locationStatus([[w(600, true), w(500, true, false, 9)], [w(0, false), w(300, true)]])).toMatchObject({ finalized: true, finalizedAt: 9, people: 2, unapproved: 0 })
  })
  it('is open with unapproved hours or a missing clock-out', () => {
    expect(locationStatus([[w(600, true), w(500, false)]])).toMatchObject({ finalized: false, unapproved: 1 })
    expect(locationStatus([[w(600, true, true)]])).toMatchObject({ finalized: false, needsFix: 1 })
  })
  it('Headquarters is done when nothing is left open, approved or not', () => {
    expect(locationStatus([[w(600, false), w(500, false)]], false)).toMatchObject({ finalized: true, unapproved: 2 })
    expect(locationStatus([[w(600, false, true)]], false).finalized).toBe(false)
  })
})

describe('estimatedPay', () => {
  it('pays overtime at time and a half', () => {
    expect(estimatedPay(45 * 60, 5 * 60, 1500)).toBe(40 * 1500 + 5 * 2250)
    expect(estimatedPay(600, 0, null)).toBeNull()
  })
})
