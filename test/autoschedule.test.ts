import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, POSITIONS, type Position, type Role } from '../shared/constants'
import { addDays, weekDays, weekdayIndex } from '../shared/dates'
import {
  DEFAULT_AUTO_CONFIG,
  LEADISH,
  availabilityWarning,
  buildSlots,
  generateWeek,
  normalizeAutoConfig,
  prefScore,
  ruleWarnings,
  runLength,
  toSegments,
  validateAvailability,
  validatePreferences,
  type AutoConfig,
  type AutoInput,
  type AutoPerson,
  type Availability,
  type PlanShift,
} from '../shared/autoschedule'
import { validateShift } from '../shared/rules'

const WEEK = '2026-12-07' // Monday
const TODAY = '2026-12-01'
const HOURS = { weekdayOpen: 330, weekdayClose: 1320, saturdayOpen: 360, saturdayClose: 1320 }
const MIX: Role[] = ['manager', 'assistant_manager', 'shift_leader', 'shift_leader', 'shift_leader', 'animal', 'animal', 'barista', 'barista', 'barista', 'barista', 'barista', 'barista', 'trainee', 'trainee', 'trainee']

function seeded(seed = 7) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function team(over: Partial<AutoPerson>[] = []): AutoPerson[] {
  return MIX.map((role, i) => ({ id: i + 1, firstName: `P${i + 1}`, role, wageCents: 1500, availability: null, preferences: null, ...over[i] }))
}

function input(o: Omit<Partial<AutoInput>, 'config'> & { config?: Partial<AutoConfig> } = {}): AutoInput {
  return {
    week: WEEK,
    today: TODAY,
    hours: HOURS,
    people: team(),
    keep: [],
    context: [],
    approvedOff: [],
    pendingOff: [],
    maxWeekMinutes: 40 * 60,
    random: seeded(),
    ...o,
    config: { ...DEFAULT_AUTO_CONFIG, enabled: true, ...o.config },
  }
}

const role = (people: AutoPerson[], id: number) => people.find((p) => p.id === id)!.role

describe('auto-schedule: slots', () => {
  it('builds an opening and closing crew for every open day, led by the first slot', () => {
    const slots = buildSlots(input())
    for (const d of weekDays(WEEK)) {
      const oc = slots.filter((s) => s.date === d && s.oc)
      expect(oc.length).toBeGreaterThanOrEqual(5)
      const open = weekdayIndex(d) === 5 ? 360 : 330
      expect(oc.some((s) => s.start === open && s.lead && s.position === 'window')).toBe(true)
      expect(oc.some((s) => s.end === 1320 && s.lead)).toBe(true)
    }
  })

  it('skips days already past', () => {
    const slots = buildSlots(input({ week: '2026-11-30', today: '2026-12-02' }))
    expect(slots.some((s) => s.date < '2026-12-02')).toBe(false)
  })

  it('uses the configured opener / closer counts and morning rush', () => {
    const slots = buildSlots(input({ config: { crew: true, openN: 4, closeN: 2, rush: true, rushN: 6, leadFloat: false } }))
    const mon = slots.filter((s) => s.date === WEEK)
    expect(mon.filter((s) => s.oc && s.start === 330)).toHaveLength(4)
    expect(mon.filter((s) => s.oc && s.end === 1320)).toHaveLength(2)
    // 4 openers already cover 6:30–9:30, so 2 more for a rush of 6
    expect(mon.filter((s) => s.why.startsWith('Morning rush'))).toHaveLength(2)
  })
})

describe('auto-schedule: generate', () => {
  it('produces shifts that pass every hard scheduling rule', () => {
    const inp = input()
    const r = generateWeek(inp)
    expect(r.shifts.length).toBeGreaterThan(30)
    const perDay = new Set<string>()
    for (const s of r.shifts) {
      const key = `${s.userId}|${s.date}`
      expect(perDay.has(key)).toBe(false) // one shift per person per day, so no overlaps
      perDay.add(key)
      const errors = validateShift({
        shift: { userId: s.userId, date: s.date, startMin: s.start, endMin: s.end, segments: toSegments(s) },
        startsAt: s.start * 60_000,
        endsAt: s.end * 60_000,
        otherShifts: [],
        approvedTimeOff: [],
        hours: HOURS,
        today: TODAY,
        settings: DEFAULT_SETTINGS,
      })
      expect(errors).toEqual([])
      expect(s.start).toBeGreaterThanOrEqual(weekdayIndex(s.date) === 5 ? 360 : 330)
      expect(s.end).toBeLessThanOrEqual(1320)
    }
    for (const m of Object.values(r.minutesByPerson)) expect(m).toBeLessThanOrEqual(40 * 60)
  })

  it('puts a Shift Leader or above on every opening and closing crew', () => {
    const inp = input()
    const r = generateWeek(inp)
    for (const d of weekDays(WEEK)) {
      const open = weekdayIndex(d) === 5 ? 360 : 330
      const openers = r.shifts.filter((s) => s.date === d && s.start === open)
      const closers = r.shifts.filter((s) => s.date === d && s.end === 1320)
      expect(openers.some((s) => LEADISH.includes(role(inp.people, s.userId)!))).toBe(true)
      expect(closers.some((s) => LEADISH.includes(role(inp.people, s.userId)!))).toBe(true)
    }
  })

  it('never schedules approved time off and respects availability', () => {
    const avail: Availability = {
      weekMinutes: 20 * 60,
      days: Array.from({ length: 6 }, (_, i) => ({ on: i !== 0, from: 600, to: 1320, maxMinutes: 360 })),
    }
    const people = team([{}, {}, { availability: avail }])
    const r = generateWeek(input({ people, approvedOff: [{ userId: 4, startDate: WEEK, endDate: addDays(WEEK, 5) }] }))
    expect(r.shifts.some((s) => s.userId === 4)).toBe(false)
    for (const s of r.shifts.filter((x) => x.userId === 3)) {
      expect(s.date).not.toBe(WEEK)
      expect(s.start).toBeGreaterThanOrEqual(600)
      expect(s.end - s.start).toBeLessThanOrEqual(360)
    }
  })

  it('keeps people off a 3rd Saturday in a row', () => {
    const sat = addDays(WEEK, 5)
    const people = team()
    const context: PlanShift[] = people.flatMap((p) =>
      [addDays(sat, -7), addDays(sat, -14)].map((d) => ({ userId: p.id, date: d, start: 360, end: 840, segs: [{ position: 'window' as Position, start: 360, end: 840 }] })),
    )
    const r = generateWeek(input({ people, context }))
    expect(r.shifts.filter((s) => s.date === sat)).toHaveLength(0)
    expect(r.why.sat).toBeGreaterThan(0)
    const off = generateWeek(input({ people, context, config: { sat3: false } }))
    expect(off.shifts.filter((s) => s.date === sat).length).toBeGreaterThan(0)
  })

  it('does not put anyone on the same position N days in a row', () => {
    const r = generateWeek(input())
    const all = r.shifts
    for (const s of all)
      for (const g of s.segs) {
        // the run including this day must stay under the limit
        expect(runLength(s.userId, g.position, s.date, all.filter((x) => x !== s))).toBeLessThan(DEFAULT_AUTO_CONFIG.samePosN)
      }
  })

  it('leaders-only leaves crew shifts open', () => {
    const inp = input({ config: { leadersOnly: true } })
    const r = generateWeek(inp)
    expect(r.shifts.every((s) => LEADISH.includes(role(inp.people, s.userId)!))).toBe(true)
    expect(r.unfilled.length).toBeGreaterThan(0)
  })

  it('can leave trainees off, or off opening and closing', () => {
    const inp = input({ config: { noTrainees: true } })
    expect(generateWeek(inp).shifts.some((s) => role(inp.people, s.userId) === 'trainee')).toBe(false)
    const inp2 = input({ config: { noTraineeOpenClose: true } })
    const r2 = generateWeek(inp2)
    for (const s of r2.shifts.filter((x) => role(inp2.people, x.userId) === 'trainee')) {
      const open = weekdayIndex(s.date) === 5 ? 360 : 330
      expect(s.start === open || s.end === 1320).toBe(false)
    }
  })

  it('caps managers and assistant managers on at once', () => {
    const inp = input({ config: { leadersN: 1 } })
    const r = generateWeek(inp)
    for (const s of r.shifts.filter((x) => role(inp.people, x.userId) === 'manager' || role(inp.people, x.userId) === 'assistant_manager')) {
      const overlap = r.shifts.filter(
        (o) => o !== s && o.date === s.date && (role(inp.people, o.userId) === 'manager' || role(inp.people, o.userId) === 'assistant_manager') && o.start < s.end && s.start < o.end,
      )
      expect(overlap).toHaveLength(0)
    }
  })

  it('fill mode keeps existing shifts and only fills gaps', () => {
    const keep: PlanShift[] = [{ userId: 1, date: WEEK, start: 330, end: 870, segs: [{ position: 'window', start: 330, end: 870 }] }]
    const full = generateWeek(input())
    const r = generateWeek(input({ keep }))
    expect(r.shifts.some((s) => s.userId === 1 && s.date === WEEK)).toBe(false)
    expect(r.shifts.filter((s) => s.date === WEEK).length).toBe(full.shifts.filter((s) => s.date === WEEK).length - 1)
    expect(r.minutesByPerson[1]).toBeGreaterThanOrEqual(540)
  })

  it('rotates managers through every position when there are enough shifts', () => {
    const inp = input()
    const r = generateWeek(inp)
    const mgr = r.leaders.find((l) => l.userId === 1)!
    expect(mgr).toBeDefined()
    expect(mgr.missing.length).toBeLessThanOrEqual(1)
  })

  it('leans away from positions people would rather not work', () => {
    const avoidAll = { positions: { window: 'avoid', hot_bar: 'like', middle: 'ok', line_buster: 'ok', floater: 'ok' }, time: 'any' } as const
    const people = team(MIX.map(() => ({ preferences: { ...avoidAll, positions: { ...avoidAll.positions } } })))
    const r = generateWeek(input({ people, config: { leadAll: false } }))
    expect(r.prefStats.n).toBe(r.shifts.length)
    expect(r.prefStats.avoid).toBeLessThan(r.shifts.length * 0.3)
  })

  it('returns the same week for the same random seed', () => {
    expect(generateWeek(input()).shifts).toEqual(generateWeek(input()).shifts)
  })

  it('positions in a generated shift add up to the whole shift', () => {
    for (const s of generateWeek(input()).shifts) {
      const segs = toSegments(s)
      expect(segs.reduce((a, g) => a + g.minutes, 0)).toBe(s.end - s.start)
      expect(segs.every((g) => (POSITIONS as readonly string[]).includes(g.position) && g.minutes > 0)).toBe(true)
    }
  })
})

describe('auto-schedule: settings & warnings', () => {
  it('normalizes and validates rules', () => {
    const { config, errors } = normalizeAutoConfig({ samePosN: 99, leadersN: 0, rush: true, rushFrom: 600, rushTo: 630 })
    expect(config.samePosN).toBe(6)
    expect(config.leadersN).toBe(1)
    expect(errors).toHaveLength(1)
    expect(normalizeAutoConfig(null).config).toEqual(DEFAULT_AUTO_CONFIG)
  })

  it('validates availability and preferences', () => {
    expect(validateAvailability({ days: [], weekMinutes: 1 }).errors).toHaveLength(1)
    const days = Array.from({ length: 6 }, () => ({ on: true, from: 600, to: 630, maxMinutes: 480 }))
    expect(validateAvailability({ days, weekMinutes: 1200 }).errors).toHaveLength(6)
    expect(validatePreferences({ positions: Object.fromEntries(POSITIONS.map((p) => [p, 'avoid'])), time: 'am' }).errors).toHaveLength(1)
    expect(validatePreferences({ positions: { window: 'like', nonsense: 'like' }, time: 'x' }).value).toEqual({
      positions: { window: 'like', hot_bar: 'ok', middle: 'ok', line_buster: 'ok', floater: 'ok' },
      time: 'any',
    })
  })

  it('scores preferences', () => {
    const p = { positions: { window: 'like' as const, middle: 'avoid' as const }, time: 'am' as const }
    expect(prefScore(p, 'window', 330, 840)).toBe(32)
    expect(prefScore(p, 'middle', 840, 1320)).toBe(-44)
    expect(prefScore(null, 'window', 330, 840)).toBe(0)
  })

  it('warns when a hand-made shift breaks a rule', () => {
    const cfg = { ...DEFAULT_AUTO_CONFIG, enabled: true }
    const w = (d: string, pos: Position, userId = 5): PlanShift => ({ userId, date: d, start: 360, end: 840, segs: [{ position: pos, start: 360, end: 840 }] })
    const others = [w(addDays(WEEK, 1), 'window'), w(addDays(WEEK, 2), 'window'), w(addDays(WEEK, -2), 'hot_bar'), w(addDays(WEEK, -9), 'hot_bar')]
    const label = (p: Position) => p
    const roles = new Map<number, Role | null>([[5, 'barista']])
    expect(ruleWarnings({ config: cfg, shift: w(WEEK, 'window'), firstName: 'Jo', role: 'barista', others, roles, positionLabel: label })).toEqual(["This would be Jo's 3rd day in a row on window."])
    expect(ruleWarnings({ config: cfg, shift: w(addDays(WEEK, 5), 'middle'), firstName: 'Jo', role: 'barista', others, roles, positionLabel: label })).toEqual(["This would be Jo's 3rd Saturday in a row."])
    expect(ruleWarnings({ config: { ...cfg, enabled: false }, shift: w(WEEK, 'window'), firstName: 'Jo', role: 'barista', others, roles, positionLabel: label })).toEqual([])
  })

  it('warns about availability', () => {
    const a: Availability = { weekMinutes: 1200, days: Array.from({ length: 6 }, (_, i) => ({ on: i !== 1, from: 600, to: 1200, maxMinutes: 300 })) }
    const f = (m: number) => String(m)
    expect(availabilityWarning(a, 'Jo', addDays(WEEK, 1), 600, 900, f)).toMatch(/unavailable/)
    expect(availabilityWarning(a, 'Jo', WEEK, 500, 700, f)).toMatch(/outside/)
    expect(availabilityWarning(a, 'Jo', WEEK, 600, 960, f)).toMatch(/at most 5 hours/)
    expect(availabilityWarning(a, 'Jo', WEEK, 600, 900, f)).toBeNull()
  })
})
