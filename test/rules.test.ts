import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../shared/constants'
import { dayHours } from '../shared/calendar'
import { addDays, mondayOf, normalizePhone, utcToZoned, weekDays, zonedToUtc } from '../shared/dates'
import {
  allowedActions,
  buildSessions,
  canDecideRaise,
  canHavePaidTimeOff,
  canEditPayAndRole,
  canManageStore,
  canRecommendRaise,
  canSeeReportCards,
  canSeeWages,
  clockState,
  conflictingShifts,
  coverage,
  growthSchedule,
  isMissedPunch,
  lastSchedulableDate,
  managedStoreIds,
  overtimeMinutes,
  percentChange,
  validateShift,
  validateTimeOff,
  weeklyMinutes,
  type Actor,
  type PunchLike,
} from '../shared/rules'

const S: Settings = structuredClone(DEFAULT_SETTINGS)
const TZ = 'America/Chicago'
const H = 60 * 60_000
const M = 60_000

// ---------------------------------------------------------------------------
describe('dates & time zones', () => {
  it('weeks are Monday–Saturday; Sundays never appear', () => {
    expect(mondayOf('2026-12-06')).toBe('2026-11-30') // Sunday → its Monday
    expect(weekDays('2026-11-30')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
  })

  it('converts Chicago wall time to UTC across DST', () => {
    expect(new Date(zonedToUtc('2026-12-01', 6 * 60, TZ)).toISOString()).toBe('2026-12-01T12:00:00.000Z') // CST
    expect(new Date(zonedToUtc('2026-07-01', 6 * 60, TZ)).toISOString()).toBe('2026-07-01T11:00:00.000Z') // CDT
    // DST starts 2026-03-08 at 2 AM; 6 AM that day is CDT.
    expect(new Date(zonedToUtc('2026-03-08', 6 * 60, TZ)).toISOString()).toBe('2026-03-08T11:00:00.000Z')
  })

  it('round-trips UTC → local', () => {
    const ms = zonedToUtc('2026-11-03', 17 * 60 + 45, TZ)
    expect(utcToZoned(ms, TZ)).toEqual({ date: '2026-11-03', minutes: 17 * 60 + 45 })
  })

  it('normalizes US phone numbers', () => {
    expect(normalizePhone('(870) 530-3326')).toBe('+18705303326')
    expect(normalizePhone('1-870-530-3326')).toBe('+18705303326')
    expect(normalizePhone('530-3326')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
describe('permissions', () => {
  const admin: Actor = { id: 1, access: 'admin', storeId: null, regionalStoreIds: [] }
  const regional: Actor = { id: 2, access: 'regional', storeId: null, regionalStoreIds: [1, 2] }
  const manager: Actor = { id: 3, access: 'manager', storeId: 1, regionalStoreIds: [] }
  const crew: Actor = { id: 4, access: 'crew', storeId: 1, regionalStoreIds: [] }

  it('limits each access level to its stores', () => {
    expect(managedStoreIds(admin, [1, 2, 3])).toEqual([1, 2, 3])
    expect(managedStoreIds(regional, [1, 2, 3])).toEqual([1, 2])
    expect(managedStoreIds(manager, [1, 2, 3])).toEqual([1])
    expect(managedStoreIds(crew, [1, 2, 3])).toEqual([])
    expect(canManageStore(manager, 2)).toBe(false)
    expect(canManageStore(regional, 3)).toBe(false)
    expect(canManageStore(crew, 1)).toBe(false)
  })

  it('shows wages only to managers of the store and above', () => {
    expect(canSeeWages(manager, 1)).toBe(true)
    expect(canSeeWages(manager, 2)).toBe(false)
    expect(canSeeWages(crew, 1)).toBe(false)
    expect(canSeeWages(regional, 2)).toBe(true)
  })

  it('store managers cannot change pay or role directly', () => {
    expect(canEditPayAndRole(manager, 1)).toBe(false)
    expect(canEditPayAndRole(regional, 1)).toBe(true)
    expect(canEditPayAndRole(regional, 3)).toBe(false)
    expect(canEditPayAndRole(admin, 3)).toBe(true)
  })

  it('managers recommend raises for crew, not themselves or other managers', () => {
    expect(canRecommendRaise(manager, { id: 9, storeId: 1, role: 'barista', access: 'crew' })).toBeNull()
    expect(canRecommendRaise(manager, { id: 3, storeId: 1, role: 'manager', access: 'manager' })).toMatch(/yourself/)
    expect(canRecommendRaise(manager, { id: 8, storeId: 1, role: 'manager', access: 'manager' })).toMatch(/regional/)
    expect(canRecommendRaise(manager, { id: 9, storeId: 2, role: 'barista', access: 'crew' })).toMatch(/store/)
  })

  it('regionals decide raise requests for their stores; admins only when the setting is on', () => {
    const req = { storeId: 1, status: 'pending', requestedBy: 3 }
    expect(canDecideRaise(regional, req, S)).toBe(true)
    expect(canDecideRaise(manager, req, S)).toBe(false)
    expect(canDecideRaise(regional, { ...req, storeId: 3 }, S)).toBe(false)
    expect(canDecideRaise(regional, { ...req, requestedBy: 2 }, S)).toBe(false) // not your own
    const awaiting = { ...req, status: 'awaiting_admin' }
    expect(canDecideRaise(admin, awaiting, S)).toBe(false)
    expect(canDecideRaise(admin, awaiting, { ...S, approvals: { regionalChangesNeedAdmin: true } })).toBe(true)
    expect(canDecideRaise(regional, awaiting, { ...S, approvals: { regionalChangesNeedAdmin: true } })).toBe(false)
  })

  it('report cards are a permission setting, off for crew by default', () => {
    expect(canSeeReportCards(crew, S)).toBe(false)
    expect(canSeeReportCards(manager, S)).toBe(true)
    expect(canSeeReportCards(crew, { ...S, permissions: { crewSeeReportCards: true } })).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('scheduling rules', () => {
  const regular = [0, 1, 2, 3, 4, 5].map((d) => ({ isOpen: true, openMin: d === 5 ? 7 * 60 : 6 * 60, closeMin: d === 5 ? 17 * 60 : 18 * 60 }))
  const today = '2026-12-01' // Tuesday
  const base = (o: Partial<Parameters<typeof validateShift>[0]['shift']> = {}) => {
    const shift = { userId: 5, date: '2026-12-02', startMin: 6 * 60, endMin: 14 * 60, segments: [{ position: 'window', minutes: 480 }], ...o }
    return {
      shift,
      startsAt: zonedToUtc(shift.date, shift.startMin, TZ),
      endsAt: zonedToUtc(shift.date, shift.endMin, TZ),
      otherShifts: [],
      approvedTimeOff: [],
      day: dayHours(shift.date, regular, []),
      today,
      settings: S,
    }
  }

  it('accepts a normal shift', () => {
    expect(validateShift(base())).toEqual([])
  })

  it('rejects Sundays', () => {
    expect(validateShift(base({ date: '2026-12-06' }))).toContain('Stores are closed Sundays.')
  })

  it('allows 13 weeks ahead and no further', () => {
    const last = lastSchedulableDate(today, 13)
    expect(last).toBe(addDays('2026-11-30', 13 * 7 - 2)) // Saturday of week 13
    expect(validateShift(base({ date: last }))).toEqual([])
    expect(validateShift(base({ date: addDays(last, 2) })).join()).toMatch(/13 weeks/)
  })

  it('rejects past weeks', () => {
    expect(validateShift(base({ date: '2026-11-28' })).join()).toMatch(/Past weeks/)
  })

  it('caps shifts at 12 hours', () => {
    expect(validateShift(base({ startMin: 5 * 60, endMin: 17 * 60, segments: [{ position: 'window', minutes: 720 }] }))).toEqual([])
    expect(validateShift(base({ startMin: 5 * 60, endMin: 17 * 60 + 15, segments: [{ position: 'window', minutes: 735 }] })).join()).toMatch(/12 hours/)
  })

  it('requires hybrid segments to add up to the shift', () => {
    const ok = base({ segments: [{ position: 'window', minutes: 180 }, { position: 'hot_bar', minutes: 300 }] })
    expect(validateShift(ok)).toEqual([])
    const bad = base({ segments: [{ position: 'window', minutes: 180 }, { position: 'hot_bar', minutes: 200 }] })
    expect(validateShift(bad).join()).toMatch(/add up/)
    expect(validateShift(base({ segments: [{ position: 'barista', minutes: 480 }] })).join()).toMatch(/Unknown position/)
  })

  it('rejects overlapping shifts for the same person (any store)', () => {
    const args = base()
    const other = { id: 99, userId: 5, startsAt: args.startsAt + 7 * H, endsAt: args.startsAt + 10 * H }
    expect(validateShift({ ...args, otherShifts: [other] }).join()).toMatch(/Overlaps/)
    // Back-to-back is fine.
    const after = { id: 99, userId: 5, startsAt: args.endsAt, endsAt: args.endsAt + 2 * H }
    expect(validateShift({ ...args, otherShifts: [after] })).toEqual([])
    // Editing a shift doesn't collide with itself.
    expect(validateShift({ ...args, otherShifts: [{ id: 7, userId: 5, startsAt: args.startsAt, endsAt: args.endsAt }], ignoreShiftId: 7 })).toEqual([])
  })

  it('rejects shifts on approved time off', () => {
    expect(validateShift({ ...base(), approvedTimeOff: [{ startDate: '2026-12-01', endDate: '2026-12-03' }] }).join()).toMatch(/time off/)
  })

  it('blocks shifts on a closed day, but going outside store hours is only a warning', () => {
    const christmas = { id: 1, name: 'Christmas Day', type: 'closed' as const, startDate: '2026-12-02', endDate: '2026-12-02', openMin: null, closeMin: null, note: null, createdAt: 1 }
    expect(validateShift({ ...base(), day: dayHours('2026-12-02', regular, [christmas]) })).toEqual(['The store is closed that day (Christmas Day).'])
    // A regular day closed (no name) is blocked too.
    const closedWed = regular.map((r, i) => (i === 2 ? { ...r, isOpen: false } : r))
    expect(validateShift({ ...base(), day: dayHours('2026-12-02', closedWed, []) })).toEqual(['The store is closed that day.'])
    // Far outside store hours still saves; the editor warns instead.
    expect(validateShift(base({ startMin: 3 * 60, endMin: 11 * 60 }))).toEqual([])
  })

  it('totals weekly hours and flags positions with nobody', () => {
    const shifts = [
      { userId: 1, date: '2026-12-02', segments: [{ position: 'window', minutes: 480 }] },
      { userId: 1, date: '2026-12-03', segments: [{ position: 'window', minutes: 180 }, { position: 'hot_bar', minutes: 300 }] },
      { userId: 2, date: '2026-12-02', segments: [{ position: 'window', minutes: 240 }] },
    ]
    expect(weeklyMinutes(shifts).get(1)).toBe(960)
    const cov = coverage(shifts)
    // Only positions someone works are listed; the page treats a missing one as nobody (the shop layout decides which matter).
    expect(cov.get('2026-12-02')).toEqual({ window: 2 })
    expect(cov.get('2026-12-03')).toMatchObject({ window: 1, hot_bar: 1 })
  })

  it('finds shifts that conflict with a time-off request', () => {
    const shifts = [
      { id: 1, userId: 5, date: '2026-12-02' },
      { id: 2, userId: 5, date: '2026-12-05' },
      { id: 3, userId: 6, date: '2026-12-02' },
    ]
    expect(conflictingShifts({ userId: 5, startDate: '2026-12-01', endDate: '2026-12-03' }, shifts).map((s) => s.id)).toEqual([1])
  })

  it('validates time-off requests', () => {
    expect(validateTimeOff({ startDate: '2026-12-03', endDate: '2026-12-02', type: 'paid' }).join()).toMatch(/on or after/)
    expect(validateTimeOff({ startDate: '2026-12-03', endDate: '2026-12-03', type: 'vacation' }).join()).toMatch(/paid or unpaid/)
    expect(validateTimeOff({ startDate: '2026-12-03', endDate: '2026-12-04', type: 'unpaid' })).toEqual([])
  })
})

// ---------------------------------------------------------------------------
describe('punch math', () => {
  const t0 = Date.UTC(2026, 11, 1, 12, 0) // 6:00 AM CST
  const p = (type: PunchLike['type'], minutes: number, breakPaid?: boolean): PunchLike => ({ type, at: t0 + minutes * M, breakPaid })

  it('walks the clock state machine', () => {
    expect(clockState([])).toBe('out')
    expect(allowedActions('out')).toEqual(['clock_in'])
    expect(clockState([p('clock_in', 0)])).toBe('in')
    expect(allowedActions('in')).toEqual(['break_start', 'clock_out'])
    expect(clockState([p('clock_in', 0), p('break_start', 60)])).toBe('break')
    expect(allowedActions('break')).toEqual(['break_end', 'clock_out'])
    expect(clockState([p('clock_in', 0), p('clock_out', 60)])).toBe('out')
  })

  it('subtracts unpaid breaks but not paid ones', () => {
    const { sessions } = buildSessions([p('clock_in', 0), p('break_start', 240, false), p('break_end', 270), p('break_start', 360, true), p('break_end', 375), p('clock_out', 480)], t0 + 600 * M)
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({ workedMinutes: 450, unpaidBreakMinutes: 30, paidBreakMinutes: 15, open: false, issues: [] })
  })

  it('sorts punches before pairing them', () => {
    const { sessions } = buildSessions([p('clock_out', 480), p('clock_in', 0)], t0 + 600 * M)
    expect(sessions[0].workedMinutes).toBe(480)
  })

  it('counts an open shift up to now and flags it once it is too old', () => {
    const { sessions } = buildSessions([p('clock_in', 0)], t0 + 300 * M)
    expect(sessions[0]).toMatchObject({ open: true, workedMinutes: 300 })
    expect(isMissedPunch(sessions[0], t0 + 300 * M, S)).toBe(false)
    expect(isMissedPunch(sessions[0], t0 + 15 * H, S)).toBe(true)
  })

  it('an open break keeps counting as break time', () => {
    const { sessions } = buildSessions([p('clock_in', 0), p('break_start', 120)], t0 + 150 * M)
    expect(sessions[0]).toMatchObject({ workedMinutes: 120, unpaidBreakMinutes: 30 })
  })

  it('clocking out mid-break closes the break', () => {
    const { sessions } = buildSessions([p('clock_in', 0), p('break_start', 120), p('clock_out', 150)], t0 + 600 * M)
    expect(sessions[0]).toMatchObject({ workedMinutes: 120, unpaidBreakMinutes: 30, open: false })
  })

  it('flags a second clock-in without a clock-out and counts nothing for the broken session', () => {
    const { sessions } = buildSessions([p('clock_in', 0), p('clock_in', 600), p('clock_out', 840)], t0 + 900 * M)
    expect(sessions).toHaveLength(2)
    expect(sessions[0].issues[0]).toMatch(/without clocking out/)
    expect(sessions[0].workedMinutes).toBe(0)
    expect(isMissedPunch(sessions[0], t0 + 900 * M, S)).toBe(true)
    expect(sessions[1].workedMinutes).toBe(240)
  })

  it('reports orphan punches', () => {
    const { sessions, orphans } = buildSessions([p('clock_out', 60), p('break_end', 70)], t0 + 100 * M)
    expect(sessions).toHaveLength(0)
    expect(orphans).toHaveLength(2)
  })

  it('splits a day with two separate shifts', () => {
    const { sessions } = buildSessions([p('clock_in', 0), p('clock_out', 240), p('clock_in', 480), p('clock_out', 600)], t0 + 700 * M)
    expect(sessions.map((s) => s.workedMinutes)).toEqual([240, 120])
  })

  it('overtime starts after 40 hours', () => {
    expect(overtimeMinutes(40 * 60, S)).toBe(0)
    expect(overtimeMinutes(42 * 60 + 30, S)).toBe(150)
  })
})

// ---------------------------------------------------------------------------
describe('reviews & raises', () => {
  it('trainees are due at 90 days', () => {
    const g = growthSchedule({ role: 'trainee', hireDate: '2026-09-10', lastReviewDate: null, lastRaiseDate: null }, S, '2026-12-01')
    expect(g.nextReview).toBe('2026-12-09')
    expect(g.reviewDue).toBe('due') // within 14 days
    expect(g.raiseDue).toBe('due')
  })

  it('everyone else: review every 180 days, raise every 365', () => {
    const g = growthSchedule({ role: 'barista', hireDate: '2025-01-01', lastReviewDate: '2026-06-01', lastRaiseDate: '2025-11-20' }, S, '2026-12-01')
    expect(g.nextReview).toBe('2026-11-28')
    expect(g.reviewDue).toBe('overdue')
    expect(g.nextRaise).toBe('2026-11-20')
    expect(g.raiseDue).toBe('overdue')
    const later = growthSchedule({ role: 'barista', hireDate: '2025-01-01', lastReviewDate: '2026-11-01', lastRaiseDate: '2026-10-01' }, S, '2026-12-01')
    expect(later.reviewDue).toBeNull()
    expect(later.raiseDue).toBeNull()
  })

  it('uses configured timing', () => {
    const custom = { ...S, reviews: { ...S.reviews, reviewDays: 90 } }
    expect(growthSchedule({ role: 'barista', hireDate: '2026-01-01', lastReviewDate: '2026-10-01', lastRaiseDate: null }, custom, '2026-12-01').nextReview).toBe('2026-12-30')
  })

  it('computes percent increase', () => {
    expect(percentChange(1500, 1575)).toBe(5)
    expect(percentChange(null, 1500)).toBeNull()
  })
})

describe('canHavePaidTimeOff', () => {
  it('allows Store Managers and above', () => {
    expect(canHavePaidTimeOff({ access: 'admin', role: null })).toBe(true)
    expect(canHavePaidTimeOff({ access: 'regional', role: null })).toBe(true)
    expect(canHavePaidTimeOff({ access: 'manager', role: 'manager' })).toBe(true)
    expect(canHavePaidTimeOff({ access: 'crew', role: 'manager' })).toBe(true)
  })
  it('keeps everyone else to unpaid', () => {
    for (const role of ['trainee', 'barista', 'animal', 'shift_leader', 'assistant_manager'] as const) expect(canHavePaidTimeOff({ access: 'crew', role })).toBe(false)
    expect(canHavePaidTimeOff({ access: 'crew', role: null })).toBe(false)
  })
})
