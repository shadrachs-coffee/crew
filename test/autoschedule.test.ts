import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Role } from '../shared/constants'
import { addDays, weekDays } from '../shared/dates'
import { checkWeek, dayTimes, DEFAULT_AUTO_RULES, generateWeek, normalizeRules, type AutoRules, type GenerateInput, type PlannedShift } from '../shared/autoschedule'

const WEEK = '2026-12-07' // a Monday
const DAYS = weekDays(WEEK)
// Hilltop-style long day: 5:30a–10p weekdays, 6:30a–10p Saturday.
const LONG = { weekdayOpen: 330, weekdayClose: 1320, saturdayOpen: 390, saturdayClose: 1320 }
// Downtown-style short day: 6:30a–2p.
const SHORT = { weekdayOpen: 390, weekdayClose: 840, saturdayOpen: 390, saturdayClose: 840 }

const ROSTER: Role[] = ['manager', 'assistant_manager', 'shift_leader', 'shift_leader', 'animal', 'barista', 'barista', 'barista', 'barista', 'barista', 'trainee', 'trainee']
const TEAM = ROSTER.map((role, i) => ({ id: i + 1, name: `P${i + 1}`, role }))

function input(over: Partial<GenerateInput> & { rules?: AutoRules } = {}): GenerateInput {
  return {
    weekDays: DAYS,
    fillDays: DAYS,
    hours: LONG,
    people: TEAM,
    rules: DEFAULT_AUTO_RULES,
    settings: DEFAULT_SETTINGS,
    timeOff: [],
    history: [],
    kept: [],
    ...over,
  }
}

function rules(patch: (r: AutoRules) => void): AutoRules {
  const r = structuredClone(DEFAULT_AUTO_RULES)
  patch(r)
  return r
}

const mins = (s: PlannedShift) => s.segments.reduce((a, x) => a + x.minutes, 0)
const hoursBy = (shifts: PlannedShift[]) => {
  const m = new Map<number, number>()
  for (const s of shifts) m.set(s.userId, (m.get(s.userId) ?? 0) + mins(s))
  return m
}
const roleOf = (id: number) => TEAM.find((p) => p.id === id)!.role

describe('dayTimes', () => {
  it('splits a long day into overlapping opening and closing shifts with 30 min prep', () => {
    const d = dayTimes(DAYS[0], LONG, DEFAULT_AUTO_RULES, DEFAULT_SETTINGS)
    expect(d.single).toBe(false)
    expect(d.opening.startMin).toBe(300) // 5:00a
    expect(d.closing.endMin).toBe(1350) // 10:30p
    expect(d.opening.endMin).toBeGreaterThan(d.closing.startMin)
    expect(d.opening.endMin - d.opening.startMin).toBeLessThanOrEqual(DEFAULT_SETTINGS.scheduling.maxShiftMinutes)
  })

  it('uses one all-day crew on short days', () => {
    const d = dayTimes(DAYS[0], SHORT, DEFAULT_AUTO_RULES, DEFAULT_SETTINGS)
    expect(d.single).toBe(true)
    expect(d.opening).toEqual({ startMin: 360, endMin: 870 })
  })
})

describe('generateWeek', () => {
  it('builds a full week for a 12-person team that passes every rule', () => {
    const inp = input()
    const { shifts, unfilled } = generateWeek(inp)
    expect(unfilled).toEqual([])
    expect(checkWeek(inp, shifts)).toEqual([])
    expect(new Set(shifts.map((s) => s.date))).toEqual(new Set(DAYS))
  })

  it('is deterministic', () => {
    expect(generateWeek(input())).toEqual(generateWeek(input()))
  })

  it('never goes over 40 hours, 12 hours per shift, or one shift a day', () => {
    const { shifts } = generateWeek(input())
    for (const [, m] of hoursBy(shifts)) expect(m).toBeLessThanOrEqual(40 * 60)
    for (const s of shifts) expect(s.endMin - s.startMin).toBeLessThanOrEqual(12 * 60)
    const keys = shifts.map((s) => `${s.userId}|${s.date}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('segments always add up to the shift length', () => {
    for (const s of generateWeek(input()).shifts) expect(mins(s)).toBe(s.endMin - s.startMin)
  })

  it('puts a Shift Leader or above on every opening and closing crew', () => {
    const { shifts } = generateWeek(input())
    for (const date of DAYS) {
      const d = dayTimes(date, LONG, DEFAULT_AUTO_RULES, DEFAULT_SETTINGS)
      const day = shifts.filter((s) => s.date === date)
      const openers = day.filter((s) => s.startMin <= d.open)
      const closers = day.filter((s) => s.endMin >= d.close)
      expect(openers.length).toBeGreaterThanOrEqual(3)
      expect(closers.length).toBeGreaterThanOrEqual(3)
      expect(openers.some((s) => ['shift_leader', 'assistant_manager', 'manager'].includes(roleOf(s.userId)))).toBe(true)
      expect(closers.some((s) => ['shift_leader', 'assistant_manager', 'manager'].includes(roleOf(s.userId)))).toBe(true)
    }
  })

  it('keeps trainees off opening and closing crews', () => {
    const { shifts } = generateWeek(input())
    const trainee = shifts.filter((s) => roleOf(s.userId) === 'trainee')
    for (const s of trainee) {
      const d = dayTimes(s.date, LONG, DEFAULT_AUTO_RULES, DEFAULT_SETTINGS)
      expect(s.startMin).toBeGreaterThan(d.open)
      expect(s.endMin).toBeLessThan(d.close)
    }
  })

  it('leaves trainees off entirely when asked', () => {
    const { shifts } = generateWeek(input({ rules: rules((r) => (r.leaveTraineesOff.on = true)) }))
    expect(shifts.some((s) => roleOf(s.userId) === 'trainee')).toBe(false)
  })

  it('schedules only leaders and reports the rest as open when asked', () => {
    const { shifts, unfilled } = generateWeek(input({ rules: rules((r) => (r.leadersOnly.on = true)) }))
    expect(shifts.every((s) => ['shift_leader', 'assistant_manager', 'manager'].includes(roleOf(s.userId)))).toBe(true)
    expect(unfilled.length).toBeGreaterThan(0)
  })

  it('skips approved time off and avoids pending requests when it can', () => {
    const timeOff = [
      { userId: 3, startDate: DAYS[0], endDate: DAYS[5], status: 'approved' as const },
      { userId: 6, startDate: DAYS[2], endDate: DAYS[2], status: 'pending' as const },
    ]
    const { shifts } = generateWeek(input({ timeOff }))
    expect(shifts.some((s) => s.userId === 3)).toBe(false)
    expect(shifts.some((s) => s.userId === 6 && s.date === DAYS[2])).toBe(false)
  })

  it('never has more than the allowed managers / AMs on at once', () => {
    const r = rules((x) => (x.maxLeadersAtOnce.count = 1))
    const { shifts } = generateWeek(input({ rules: r }))
    for (const date of DAYS) {
      const mgmt = shifts.filter((s) => s.date === date && ['manager', 'assistant_manager'].includes(roleOf(s.userId)))
      for (const a of mgmt) for (const b of mgmt) if (a !== b) expect(a.startMin < b.endMin && b.startMin < a.endMin).toBe(false)
    }
  })

  it('does not put anyone on the same position 3 days in a row', () => {
    const inp = input()
    const { shifts } = generateWeek(inp)
    expect(checkWeek(inp, shifts).filter((w) => w.includes('in a row'))).toEqual([])
  })

  it('counts last week when checking days in a row', () => {
    // P5 worked Window Fri and Sat last week; Monday can't be Window too.
    const history = [
      { userId: 5, date: addDays(WEEK, -3), segments: [{ position: 'window', minutes: 480 }] },
      { userId: 5, date: addDays(WEEK, -2), segments: [{ position: 'window', minutes: 480 }] },
    ]
    const { shifts } = generateWeek(input({ history }))
    const mon = shifts.find((s) => s.userId === 5 && s.date === DAYS[0])
    if (mon) expect(mon.segments[0].position).not.toBe('window')
  })

  it('does not schedule a 3rd Saturday in a row', () => {
    const history = TEAM.flatMap((p) => [addDays(DAYS[5], -7), addDays(DAYS[5], -14)].map((date) => ({ userId: p.id, date, segments: [{ position: 'window', minutes: 480 }] })))
    // Everyone worked the last two Saturdays except P4 and P7.
    const h = history.filter((x) => x.userId !== 4 && x.userId !== 7)
    const { shifts } = generateWeek(input({ history: h }))
    const sat = shifts.filter((s) => s.date === DAYS[5])
    expect(sat.every((s) => s.userId === 4 || s.userId === 7)).toBe(true)
  })

  it('rotates managers and AMs through every position with hybrid swaps', () => {
    const inp = input()
    const { shifts } = generateWeek(inp)
    for (const id of [1, 2]) {
      const worked = new Set(shifts.filter((s) => s.userId === id).flatMap((s) => s.segments.map((x) => x.position)))
      expect(worked.size).toBe(5)
    }
    expect(shifts.some((s) => s.segments.length > 1)).toBe(true)
  })

  it('stops adding extra shifts at the weekly hours target but keeps the minimum crews', () => {
    const r = rules((x) => (x.weeklyHours = { on: true, hours: 100 }))
    const { shifts } = generateWeek(input({ rules: r }))
    // 6 days × (3 openers + 3 closers) are always scheduled.
    expect(shifts.length).toBe(36)
  })

  it('adds people for the morning rush', () => {
    const r = rules((x) => (x.morningRush = { on: true, people: 5, from: 390, to: 570 }))
    const inp = input({ rules: r })
    const { shifts } = generateWeek(inp)
    for (const date of DAYS.slice(0, 5)) expect(shifts.filter((s) => s.date === date && s.startMin <= 390 && s.endMin >= 570).length).toBeGreaterThanOrEqual(5)
  })

  it('covers every position each day', () => {
    const { shifts } = generateWeek(input())
    for (const date of DAYS) {
      const pos = new Set(shifts.filter((s) => s.date === date).flatMap((s) => s.segments.map((x) => x.position)))
      expect(pos.size).toBe(5)
    }
  })

  it('fills only the days asked and counts kept shifts toward hours', () => {
    const kept: PlannedShift[] = [0, 1, 2].map((i) => ({ userId: 1, date: DAYS[i], startMin: 300, endMin: 900, segments: [{ position: 'window', minutes: 600 }] }))
    const { shifts } = generateWeek(input({ fillDays: DAYS.slice(3), kept }))
    expect(shifts.every((s) => s.date >= DAYS[3])).toBe(true)
    const p1 = shifts.filter((s) => s.userId === 1).reduce((a, s) => a + mins(s), 0)
    expect(p1 + 1800).toBeLessThanOrEqual(40 * 60)
  })

  it('works for a short-hours store with one crew a day', () => {
    const inp = input({ hours: SHORT })
    const { shifts, unfilled } = generateWeek(inp)
    expect(unfilled).toEqual([])
    expect(checkWeek(inp, shifts)).toEqual([])
  })

  it('reports a crew with no leader available', () => {
    const team = TEAM.map((p) => (['shift_leader', 'assistant_manager', 'manager'].includes(p.role) ? { ...p, role: 'barista' as Role } : p))
    const { unfilled } = generateWeek(input({ people: team }))
    expect(unfilled.some((u) => u.includes('Shift Leader or above'))).toBe(true)
  })
})

describe('checkWeek', () => {
  it('flags hand edits that break rules', () => {
    const inp = input()
    const { shifts } = generateWeek(inp)
    const trainee = TEAM.find((p) => p.role === 'trainee')!
    const edited = shifts.filter((s) => !(s.date === DAYS[0] && s.userId === trainee.id))
    edited.push({ userId: trainee.id, date: DAYS[0], startMin: 300, endMin: 840, segments: [{ position: 'window', minutes: 540 }] })
    expect(checkWeek(inp, edited).some((w) => w.includes('trainee and is opening'))).toBe(true)
  })

  it('flags a missing opener', () => {
    const inp = input()
    const { shifts } = generateWeek(inp)
    const d = dayTimes(DAYS[1], LONG, DEFAULT_AUTO_RULES, DEFAULT_SETTINGS)
    const firstOpener = shifts.find((s) => s.date === DAYS[1] && s.startMin <= d.open)!
    expect(checkWeek(inp, shifts.filter((s) => s !== firstOpener)).some((w) => w.startsWith('Tue') && w.includes('openers'))).toBe(true)
  })
})

describe('normalizeRules', () => {
  it('fills defaults, ignores junk and clamps numbers', () => {
    const r = normalizeRules({ crews: { openers: 99, closers: 'x' }, sameDaysInRow: { on: false }, bogus: { on: true } })
    expect(r.crews).toEqual({ openers: 10, closers: 3 })
    expect(r.sameDaysInRow).toEqual({ on: false, days: 3 })
    expect('bogus' in r).toBe(false)
  })
})
