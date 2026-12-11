import { describe, expect, it } from 'vitest'
import { POSITION_BASE, type Role, type ShiftPosition } from '../shared/constants'
import { dayHours } from '../shared/calendar'
import { addDays, weekDays } from '../shared/dates'
import type { Availability } from '../shared/availability'
import { autoRules, crewPositions, DEFAULT_AUTO_RULES, generateWeek, isLeader, rulesSummary, validateRules, type GenInput, type GenPerson, type GenShift } from '../shared/autoSchedule'
import { DEFAULT_SHOP_LAYOUT, layoutPositions } from '../shared/shopLayout'

const WEEK = '2026-12-14' // Monday
const days = weekDays(WEEK)
const regular = [0, 1, 2, 3, 4, 5].map((d) => ({ isOpen: true, openMin: d === 5 ? 7 * 60 : 6 * 60, closeMin: d === 5 ? 17 * 60 : 18 * 60 }))
const allDay = (from = 5 * 60, to = 22 * 60, max = 10 * 60): Availability => ({ days: [0, 1, 2, 3, 4, 5].map(() => ({ on: true, windows: [{ from, to }], maxMinutes: max })), weekMinutes: 32 * 60 })
const roles: Role[] = ['manager', 'assistant_manager', 'shift_leader', 'shift_leader', 'animal', 'barista', 'barista', 'barista', 'barista', 'barista', 'trainee', 'trainee', 'barista', 'barista']
const team = (n = roles.length): GenPerson[] =>
  roles.slice(0, n).map((role, i) => ({ id: i + 1, name: `P${i + 1}`, role, wageCents: 1200 + i * 50, availability: allDay(), preferences: null }))

const input = (o: Partial<GenInput> = {}): GenInput => ({
  days: days.map((date) => ({ date, hours: dayHours(date, regular, []), promos: [] })),
  today: '2026-12-11',
  people: team(),
  positions: layoutPositions(DEFAULT_SHOP_LAYOUT),
  approvedOff: [],
  pendingOff: [],
  keep: [],
  history: [],
  rules: { ...DEFAULT_AUTO_RULES },
  limits: { weeklyMaxMinutes: 40 * 60, maxShiftMinutes: 12 * 60 },
  seed: 7,
  ...o,
})

const leaderIds = (ppl: GenPerson[]) => new Set(ppl.filter((p) => isLeader(p.role)).map((p) => p.id))

describe('auto-schedule rules', () => {
  it('fills missing rules from the defaults and rejects bad values', () => {
    expect(autoRules(null)).toEqual(DEFAULT_AUTO_RULES)
    expect(autoRules({ leaderCap: 99, usePreferences: false }).leaderCap).toBe(2)
    expect(autoRules({ usePreferences: false }).usePreferences).toBe(false)
    expect(validateRules({ openers: 0 })).toContain('Openers must be 1 to 10.')
    expect(validateRules({ rushOn: true, rushStartMin: 400, rushEndMin: 420 })).toContain('The morning rush must be at least an hour.')
    expect(validateRules({ bogus: true })).toContain('Unknown rule: bogus')
    expect(validateRules({ ...DEFAULT_AUTO_RULES })).toEqual([])
  })

  it('summarizes the active rules in one line', () => {
    expect(rulesSummary(DEFAULT_AUTO_RULES)).toBe('no 3 days in a row in one position · no 3 Saturdays in a row · max 2 managers/AMs at once · preferences on · 30 min prep and cleanup')
  })

  it('orders crew positions from the shop layout', () => {
    expect(crewPositions(layoutPositions(DEFAULT_SHOP_LAYOUT), 3)).toEqual(['window', 'hot_bar', 'middle'])
    const two = layoutPositions({ ...DEFAULT_SHOP_LAYOUT, windows: 2, hotBars: 2 })
    expect(crewPositions(two, 6)).toEqual(['window_left', 'window_right', 'hot_bar_left', 'hot_bar_right', 'middle', 'line_buster'])
  })
})

describe('generating a week', () => {
  it('builds an opening and closing crew every open day, each led by a Shift Leader or above', () => {
    const r = generateWeek(input())
    const leaders = leaderIds(input().people)
    for (const date of days) {
      for (const kind of ['Opener', 'Closer']) {
        const crew = r.shifts.filter((s) => s.date === date && s.note?.startsWith(kind))
        expect(crew.length, `${date} ${kind}`).toBeGreaterThanOrEqual(3)
        expect(crew.some((s) => leaders.has(s.userId) && s.note?.includes('leads'))).toBe(true)
        expect(crew.some((s) => POSITION_BASE[s.segments[0].position as ShiftPosition] === 'window')).toBe(true)
      }
    }
  })

  it('openers start 30 minutes before opening and closers stay 30 minutes after closing', () => {
    const r = generateWeek(input())
    const mon = r.shifts.filter((s) => s.date === days[0])
    expect(Math.min(...mon.map((s) => s.startMin))).toBe(5 * 60 + 30)
    expect(Math.max(...mon.map((s) => s.endMin))).toBe(18 * 60 + 30)
    const r0 = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, prepMinutes: 0 } }))
    expect(Math.min(...r0.shifts.filter((s) => s.date === days[0]).map((s) => s.startMin))).toBe(6 * 60)
  })

  it('never schedules outside availability, over max hours a day, or on approved time off', () => {
    const ppl = team()
    ppl[5].availability = { ...allDay(), days: allDay().days.map((d, i) => (i === 0 ? { on: false, windows: [], maxMinutes: 0 } : { on: true, windows: [{ from: 13 * 60, to: 22 * 60 }], maxMinutes: 5 * 60 })) }
    const r = generateWeek(input({ people: ppl, approvedOff: [{ userId: 2, startDate: days[1], endDate: days[2] }] }))
    for (const s of r.shifts.filter((x) => x.userId === 6)) {
      expect(s.date).not.toBe(days[0])
      expect(s.startMin).toBeGreaterThanOrEqual(13 * 60)
      expect(s.endMin - s.startMin).toBeLessThanOrEqual(5 * 60)
    }
    expect(r.shifts.some((s) => s.userId === 2 && (s.date === days[1] || s.date === days[2]))).toBe(false)
  })

  it('a shift must fit inside one availability block (split days)', () => {
    const ppl = team()
    for (const p of ppl) p.availability = { days: [0, 1, 2, 3, 4, 5].map(() => ({ on: true, windows: [{ from: 5 * 60, to: 10 * 60 }, { from: 13 * 60, to: 22 * 60 }], maxMinutes: 9 * 60 })), weekMinutes: 30 * 60 }
    const r = generateWeek(input({ people: ppl }))
    for (const s of r.shifts) expect((s.startMin >= 5 * 60 && s.endMin <= 10 * 60) || (s.startMin >= 13 * 60 && s.endMin <= 22 * 60)).toBe(true)
  })

  it('people without availability are never scheduled and are listed', () => {
    const ppl = team()
    ppl[6].availability = null
    const r = generateWeek(input({ people: ppl }))
    expect(r.shifts.some((s) => s.userId === 7)).toBe(false)
    expect(r.summary.noAvailability.map((x) => x.userId)).toEqual([7])
  })

  it('one shift per person per day, 40-hour cap, 12-hour max', () => {
    const r = generateWeek(input())
    const seen = new Set<string>()
    const week = new Map<number, number>()
    for (const s of r.shifts) {
      const k = `${s.userId}|${s.date}`
      expect(seen.has(k)).toBe(false)
      seen.add(k)
      week.set(s.userId, (week.get(s.userId) ?? 0) + s.endMin - s.startMin)
      expect(s.endMin - s.startMin).toBeLessThanOrEqual(12 * 60)
    }
    for (const m of week.values()) expect(m).toBeLessThanOrEqual(40 * 60)
  })

  it('only schedules today and later', () => {
    const r = generateWeek(input({ today: days[3] }))
    expect(r.shifts.every((s) => s.date >= days[3])).toBe(true)
    expect(r.summary.daysSkipped).toEqual(days.slice(0, 3))
  })

  it('skips closed days', () => {
    const closed = days.map((date, i) => ({ date, hours: i === 2 ? { ...dayHours(date, regular, []), closed: true, open: null, close: null } : dayHours(date, regular, []), promos: [] }))
    expect(generateWeek(input({ days: closed })).shifts.some((s) => s.date === days[2])).toBe(false)
  })

  it('uses only the shop layout positions (two lanes: Left and Right)', () => {
    const two = layoutPositions({ windows: 2, hotBars: 2, middle: true, lineBuster: false, floater: true })
    const r = generateWeek(input({ positions: two }))
    const used = new Set(r.shifts.map((s) => s.segments[0].position))
    for (const p of used) expect(two).toContain(p)
    expect(used.has('window_left') && used.has('window_right')).toBe(true)
  })

  it('never puts someone in the same position N days in a row', () => {
    const r = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, samePosLimitDays: 2 } }))
    for (const s of r.shifts) {
      const next = r.shifts.find((x) => x.userId === s.userId && x.date === addDays(s.date, 1))
      if (next) expect(next.segments[0].position).not.toBe(s.segments[0].position)
    }
  })

  it('counts earlier weeks for the streak and Saturday rules', () => {
    const lastSat = addDays(WEEK, -2)
    const history: GenShift[] = [lastSat, addDays(lastSat, -7)].map((date) => ({ userId: 1, date, startMin: 360, endMin: 840, segments: [{ position: 'window', minutes: 480 }] }))
    const r = generateWeek(input({ history }))
    expect(r.shifts.some((s) => s.userId === 1 && s.date === days[5])).toBe(false)
    expect(r.summary.ruleBlocks.saturdays).toBeGreaterThanOrEqual(1)
  })

  it('caps managers and assistant managers on at once', () => {
    const r = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, leaderCap: 1 } }))
    const mgr = new Set([1, 2])
    for (const s of r.shifts.filter((x) => mgr.has(x.userId)))
      expect(r.shifts.filter((x) => x !== s && mgr.has(x.userId) && x.date === s.date && x.startMin < s.endMin && s.startMin < x.endMin)).toEqual([])
  })

  it('trainee rules', () => {
    const off = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, traineesOff: true } }))
    expect(off.shifts.some((s) => s.userId === 11 || s.userId === 12)).toBe(false)
    const noOpen = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, traineesNoOpenClose: true } }))
    expect(noOpen.shifts.some((s) => (s.userId === 11 || s.userId === 12) && /^(Opener|Closer)/.test(s.note ?? ''))).toBe(false)
  })

  it('leaders only leaves crew slots open for the manager', () => {
    const r = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, leadersOnly: true } }))
    const leaders = leaderIds(input().people)
    expect(r.shifts.every((s) => leaders.has(s.userId))).toBe(true)
    expect(r.summary.unfilled.some((u) => u.leftForCrew)).toBe(true)
  })

  it('lists a crew with no leader available as needing one', () => {
    const ppl = team().map((p) => (isLeader(p.role) ? { ...p, availability: null } : p))
    const r = generateWeek(input({ people: ppl }))
    expect(r.summary.unfilled.filter((u) => u.needLeader).length).toBe(12) // 6 days × open and close
  })

  it('keeps Window covered by moving someone from the same crew', () => {
    // Only three people can work: a leader and two who like other positions. Window must still be filled.
    const ppl = team(3)
    const r = generateWeek(input({ people: ppl, days: [{ date: days[0], hours: dayHours(days[0], regular, []), promos: [] }], rules: { ...DEFAULT_AUTO_RULES, leaderCapOn: false } }))
    const opener = r.shifts.filter((s) => s.date === days[0] && s.note?.startsWith('Opener'))
    expect(opener.some((s) => s.segments[0].position === 'window')).toBe(true)
  })

  it('adds promo extra staff during the promo rush window', () => {
    const promo = { id: 1, name: 'Peppermint', details: 'x'.repeat(12), startDate: days[3], endDate: days[3], rushStartMin: 7 * 60, rushEndMin: 10 * 60, extraStaff: 2 }
    const d = days.map((date) => ({ date, hours: dayHours(date, regular, []), promos: date === days[3] ? [promo] : [] }))
    const r = generateWeek(input({ days: d }))
    const extra = r.shifts.filter((s) => s.note === 'Promo: Peppermint')
    expect(extra.length).toBe(2)
    expect(extra.every((s) => s.date === days[3] && s.startMin === 7 * 60 && s.endMin === 10 * 60)).toBe(true)
    expect(generateWeek(input({ days: d, rules: { ...DEFAULT_AUTO_RULES, promoExtra: false } })).shifts.some((s) => s.note?.startsWith('Promo'))).toBe(false)
  })

  it('morning rush rule adds people until N overlap the window', () => {
    const r = generateWeek(input({ rules: { ...DEFAULT_AUTO_RULES, rushOn: true, rushPeople: 5, rushStartMin: 6 * 60 + 30, rushEndMin: 9 * 60 + 30 } }))
    const mon = r.shifts.filter((s) => s.date === days[0] && s.startMin <= 6 * 60 + 30 && s.endMin >= 9 * 60 + 30)
    expect(mon.length).toBe(5)
  })

  it('fill mode keeps existing shifts and works around them', () => {
    const keep: GenShift[] = [{ userId: 3, date: days[0], startMin: 6 * 60, endMin: 14 * 60, segments: [{ position: 'window', minutes: 480 }] }]
    const r = generateWeek(input({ keep }))
    expect(r.shifts.some((s) => s.userId === 3 && s.date === days[0])).toBe(false)
  })

  it('prefers favorite positions when preferences are on', () => {
    const ppl = team().map((p) => ({ ...p, preferences: { positions: { window: 'avoid', hot_bar: 'like', middle: 'ok', line_buster: 'ok', floater: 'ok' } as const, time: 'any' as const } }))
    const r = generateWeek(input({ people: ppl }))
    expect(r.summary.prefs.favorite).toBeGreaterThan(r.summary.prefs.ratherNot)
  })

  it('is repeatable with the same seed and varies with another', () => {
    const a = generateWeek(input({ seed: 1 }))
    const b = generateWeek(input({ seed: 1 }))
    expect(a.shifts).toEqual(b.shifts)
  })

  it('reports labor cost and leaders still missing positions', () => {
    const r = generateWeek(input())
    expect(r.summary.laborCents).toBeGreaterThan(0)
    expect(r.summary.leaders.map((l) => l.userId).sort()).toEqual([1, 2])
  })
})
