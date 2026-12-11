import { describe, expect, it } from 'vitest'
import { findFlags, logText, reconcileFlags, validateDisregard, type FoundFlag } from '../shared/attendance'
import { zonedToUtc } from '../shared/dates'

const TZ = 'America/Chicago'
const at = (date: string, h: number, m = 0) => zonedToUtc(date, h * 60 + m, TZ)
const D = '2026-12-07' // a Monday
const shift = (id: number, userId: number, date = D, h = 5, m = 30) => ({ id, userId, date, startsAt: at(date, h, m) })
const base = { grace: 5, now: at('2026-12-10', 12), closedDates: new Set<string>(), timeOff: new Set<string>(), importedDates: new Set([D]) }

describe('findFlags', () => {
  it('flags a clock-in more than 5 minutes late, not one within the grace period', () => {
    const flags = findFlags([shift(1, 10), shift(2, 11)], [{ userId: 10, at: at(D, 5, 42) }, { userId: 11, at: at(D, 5, 35) }], base)
    expect(flags).toEqual([{ userId: 10, shiftId: 1, date: D, kind: 'late', scheduledAt: at(D, 5, 30), clockInAt: at(D, 5, 42), minutesLate: 12 }])
  })

  it('uses the first clock-in from 2 hours before to 4 hours after the start', () => {
    const early = findFlags([shift(1, 10)], [{ userId: 10, at: at(D, 3, 45) }, { userId: 10, at: at(D, 5, 50) }], base)
    expect(early).toEqual([]) // 3:45 counts, and it's early
    const outside = findFlags([shift(1, 10)], [{ userId: 10, at: at(D, 3, 0) }], base)
    expect(outside.map((f) => f.kind)).toEqual(['no_show']) // 3:00 is too early to count for a 5:30 shift
  })

  it('flags a no clock-in only on days with Touchpoint timecards and only after the shift has started', () => {
    expect(findFlags([shift(1, 10)], [], base).map((f) => [f.kind, f.clockInAt, f.minutesLate])).toEqual([['no_show', null, 0]])
    expect(findFlags([shift(1, 10)], [], { ...base, importedDates: new Set() })).toEqual([])
    expect(findFlags([shift(1, 10)], [], { ...base, now: at(D, 5, 34) })).toEqual([]) // still inside the grace period
  })

  it('skips closed days and approved time off', () => {
    expect(findFlags([shift(1, 10)], [], { ...base, closedDates: new Set([D]) })).toEqual([])
    expect(findFlags([shift(1, 10)], [{ userId: 10, at: at(D, 6) }], { ...base, timeOff: new Set([`10:${D}`]) })).toEqual([])
  })
})

describe('reconcileFlags', () => {
  const found = (over: Partial<FoundFlag> = {}): FoundFlag => ({ userId: 10, shiftId: 1, date: D, kind: 'late', scheduledAt: at(D, 5, 30), clockInAt: at(D, 5, 42), minutesLate: 12, ...over })
  const row = (id: number, status: 'open' | 'logged' | 'disregarded', over: Partial<FoundFlag> = {}) => ({ id, status, ...found(over) })

  it('keeps flags that still apply, so when each was found stays true', () => {
    expect(reconcileFlags([row(1, 'open')], [found()])).toEqual({ insert: [], update: [], remove: [] })
  })

  it('updates an open flag when the clock-in was corrected, and adds new ones', () => {
    const r = reconcileFlags([row(1, 'open')], [found({ clockInAt: at(D, 5, 50), minutesLate: 20 }), found({ userId: 11 })])
    expect(r.update).toEqual([{ id: 1, ...found({ clockInAt: at(D, 5, 50), minutesLate: 20 }) }])
    expect(r.insert.map((f) => f.userId)).toEqual([11])
  })

  it('removes open flags that no longer apply but never reviewed ones', () => {
    const r = reconcileFlags([row(1, 'open'), row(2, 'logged', { userId: 11 }), row(3, 'disregarded', { userId: 12 })], [])
    expect(r.remove).toEqual([1])
    expect(r.update).toEqual([])
  })

  it("doesn't change a reviewed flag even if the details changed", () => {
    expect(reconcileFlags([row(1, 'logged')], [found({ minutesLate: 30 })])).toEqual({ insert: [], update: [], remove: [] })
  })
})

describe('log text and disregard', () => {
  it('writes the log entry', () => {
    expect(logText({ kind: 'late', date: D, scheduledAt: at(D, 5, 30), clockInAt: at(D, 5, 42), minutesLate: 12 }, TZ)).toBe('Clocked in 12 min late on Mon, Dec 7 (scheduled 5:30 AM, clocked in 5:42 AM).')
    expect(logText({ kind: 'no_show', date: D, scheduledAt: at(D, 13), clockInAt: null, minutesLate: 0 }, TZ)).toBe('No clock-in on Mon, Dec 7 (scheduled 1:00 PM).')
  })

  it('a disregard needs a reason and an explanation of at least 5 characters', () => {
    expect(validateDisregard('swap', 'Swapped with Jordan')).toBeNull()
    expect(validateDisregard('', 'Swapped with Jordan')).toBe('Pick a reason.')
    expect(validateDisregard('nope', 'Swapped with Jordan')).toBe('Pick a reason.')
    expect(validateDisregard('other', ' ok ')).toMatch(/at least 5/)
  })
})
