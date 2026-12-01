// Auto-scheduler: builds a draft week from store hours, availability, time off, roles and preferences.
// Pure (no I/O) so the API runs it and tests can drive it. Ported from the prototype's auto-scheduler.
//
// Not wired up yet (no data in the app until Phase 4): Touchpoint demand by weekday, report-card skill
// scores, promo days, drink-mix station workload and labor % targets. `demand` and `skill` are inputs
// so those can be plugged in later without changing the algorithm.

import { POSITIONS, type Position, type Role } from './constants'
import { addDays, isSunday, weekDays, weekdayIndex } from './dates'
import { storeHoursFor, type StoreHours } from './rules'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PrefLevel = 'like' | 'ok' | 'avoid'
export type TimePref = 'am' | 'pm' | 'any'

export interface Preferences {
  positions: Partial<Record<Position, PrefLevel>>
  time: TimePref
}

export interface DayAvailability {
  on: boolean
  from: number // minutes from local midnight
  to: number
  maxMinutes: number
}

export interface Availability {
  days: DayAvailability[] // 6 entries, Monday..Saturday
  weekMinutes: number // hours they'd like per week
}

export interface AutoConfig {
  enabled: boolean
  samePos: boolean // no N days in a row in one position
  samePosN: number
  sat3: boolean // no 3 Saturdays in a row
  leaders: boolean // cap managers / assistant managers on at once
  leadersN: number
  target: boolean // aim for each person's requested weekly hours
  leadAll: boolean // managers & AMs work every position once a week
  leadFloat: boolean // managers & AMs get first pick of Floater
  prefs: boolean // favorite positions and morning / evening
  crew: boolean // fixed opener / closer counts
  openN: number
  closeN: number
  rush: boolean // minimum people on for the morning rush
  rushN: number
  rushFrom: number // minutes
  rushTo: number
  noTraineeOpenClose: boolean
  noTrainees: boolean
  leadersOnly: boolean // only Shift Leader and above; the rest is left open
}

export const DEFAULT_AUTO_CONFIG: AutoConfig = {
  enabled: false,
  samePos: true,
  samePosN: 3,
  sat3: true,
  leaders: true,
  leadersN: 2,
  target: true,
  leadAll: true,
  leadFloat: true,
  prefs: true,
  crew: false,
  openN: 3,
  closeN: 3,
  rush: false,
  rushN: 6,
  rushFrom: 6 * 60 + 30,
  rushTo: 9 * 60 + 30,
  noTraineeOpenClose: false,
  noTrainees: false,
  leadersOnly: false,
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt
}

/** Fills in defaults and clamps numbers. Returns errors for things the manager must fix. */
export function normalizeAutoConfig(raw: unknown): { config: AutoConfig; errors: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_AUTO_CONFIG
  const b = (k: keyof AutoConfig) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (d[k] as boolean))
  const config: AutoConfig = {
    enabled: b('enabled'),
    samePos: b('samePos'),
    samePosN: clampInt(r.samePosN, 2, 6, d.samePosN),
    sat3: b('sat3'),
    leaders: b('leaders'),
    leadersN: clampInt(r.leadersN, 1, 4, d.leadersN),
    target: b('target'),
    leadAll: b('leadAll'),
    leadFloat: b('leadFloat'),
    prefs: b('prefs'),
    crew: b('crew'),
    openN: clampInt(r.openN, 1, 8, d.openN),
    closeN: clampInt(r.closeN, 1, 8, d.closeN),
    rush: b('rush'),
    rushN: clampInt(r.rushN, 1, 12, d.rushN),
    rushFrom: clampInt(r.rushFrom, 0, 24 * 60, d.rushFrom),
    rushTo: clampInt(r.rushTo, 0, 24 * 60, d.rushTo),
    noTraineeOpenClose: b('noTraineeOpenClose'),
    noTrainees: b('noTrainees'),
    leadersOnly: b('leadersOnly'),
  }
  const errors: string[] = []
  if (config.rush && config.rushTo - config.rushFrom < 60) errors.push('The morning rush needs to be at least an hour long.')
  return { config, errors }
}

export function validateAvailability(a: unknown): { value: Availability | null; errors: string[] } {
  if (a == null) return { value: null, errors: [] }
  const r = a as Record<string, unknown>
  const days = Array.isArray(r.days) ? r.days : []
  if (days.length !== 6) return { value: null, errors: ['Availability needs Monday through Saturday.'] }
  const errors: string[] = []
  const DN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const out: DayAvailability[] = days.map((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>
    const day = { on: !!o.on, from: clampInt(o.from, 0, 1440, 360), to: clampInt(o.to, 0, 1440, 1320), maxMinutes: clampInt(o.maxMinutes, 60, 12 * 60, 480) }
    if (day.on && day.to - day.from < 60) errors.push(`${DN[i]}: the available window must be at least an hour.`)
    return day
  })
  const weekMinutes = clampInt(r.weekMinutes, 0, 60 * 60, 32 * 60)
  return { value: { days: out, weekMinutes }, errors }
}

export function validatePreferences(p: unknown): { value: Preferences | null; errors: string[] } {
  if (p == null) return { value: null, errors: [] }
  const r = p as Record<string, unknown>
  const src = (r.positions && typeof r.positions === 'object' ? r.positions : {}) as Record<string, unknown>
  const positions: Partial<Record<Position, PrefLevel>> = {}
  for (const pos of POSITIONS) {
    const v = src[pos]
    positions[pos] = v === 'like' || v === 'avoid' ? v : 'ok'
  }
  const time: TimePref = r.time === 'am' || r.time === 'pm' ? r.time : 'any'
  if (POSITIONS.every((x) => positions[x] === 'avoid')) return { value: null, errors: ['Leave at least one position as Fine or Favorite.'] }
  return { value: { positions, time }, errors: [] }
}

/** A shift as the engine sees it. Times are minutes from local midnight. */
export interface PlanSeg {
  position: Position
  start: number
  end: number
}
export interface PlanShift {
  userId: number
  date: string
  start: number
  end: number
  segs: PlanSeg[]
  note?: string | null
}

export interface AutoPerson {
  id: number
  firstName: string
  role: Role | null
  wageCents: number | null
  availability: Availability | null
  preferences: Preferences | null
}

export interface Slot {
  date: string
  start: number
  end: number
  position: Position
  lead: boolean // needs Shift Leader or above
  oc: boolean // part of an opening or closing crew
  why: string
  opt: boolean
  pri: number
  lf?: boolean // manager float
  leadOnly?: boolean
  trimmed?: boolean
  k: string
}

export interface AutoInput {
  week: string // Monday
  today: string
  hours: StoreHours
  people: AutoPerson[]
  keep: PlanShift[] // this week's shifts that stay (fill mode, or days already past)
  context: PlanShift[] // the store's shifts in nearby weeks (streaks, Saturdays)
  approvedOff: { userId: number; startDate: string; endDate: string }[]
  pendingOff: { userId: number; startDate: string; endDate: string }[]
  config: AutoConfig
  maxWeekMinutes: number
  random?: () => number
  /** 0–100 score for a person at a position (report cards later). Null = no data. */
  skill?: (userId: number, position: Position) => number | null
  /** Busy-ness by weekday index (0 = Mon), 1 = average. */
  demand?: Partial<Record<number, number>>
}

export interface LeaderSummary {
  userId: number
  firstName: string
  role: Role | null
  missing: Position[]
  swaps: number
  floaterShifts: number
}

export interface AutoResult {
  shifts: PlanShift[]
  unfilled: Slot[]
  why: { samePos: number; sat: number; leaders: number }
  minutesByPerson: Record<number, number>
  leaders: LeaderSummary[]
  prefStats: { n: number; like: number; avoid: number; timeN: number; timeOk: number; timeBad: number }
  wageCents: number
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const LEAD: Role[] = ['manager', 'assistant_manager']
export const LEADISH: Role[] = ['manager', 'assistant_manager', 'shift_leader']
const CREW_POS: Position[] = ['window', 'hot_bar', 'middle', 'line_buster', 'floater', 'hot_bar', 'middle', 'floater']

const isLead = (r: Role | null) => r != null && LEAD.includes(r)
const isLeadish = (r: Role | null) => r != null && LEADISH.includes(r)
const round15 = (m: number) => Math.round(m / 15) * 15

/** Next / previous working day (skips Sundays). */
function stepWorkDay(d: string, dir: 1 | -1): string {
  let x = addDays(d, dir)
  if (isSunday(x)) x = addDays(x, dir)
  return x
}

/** Morning, evening or midday, for preferences. */
export function shiftTime(start: number, end: number): 'am' | 'pm' | 'mid' {
  return start < 11 * 60 ? 'am' : end >= 17 * 60 ? 'pm' : 'mid'
}

export function prefScore(p: Preferences | null, position: Position, start: number, end: number): number {
  if (!p) return 0
  let v = 0
  const lv = p.positions[position]
  if (lv === 'like') v += 16
  else if (lv === 'avoid') v -= 22
  if (p.time === 'am' || p.time === 'pm') {
    const t = shiftTime(start, end)
    if (t === p.time) v += 16
    else if (t !== 'mid') v -= 22
  }
  return v
}

/** Length of the run of consecutive working days on `position` that `date` would be part of. */
export function runLength(userId: number, position: Position, date: string, list: PlanShift[]): number {
  const has = (x: string) => list.some((s) => s.userId === userId && s.date === x && s.segs.some((g) => g.position === position))
  let n = 1
  for (let x = stepWorkDay(date, -1), i = 0; i < 12 && has(x); x = stepWorkDay(x, -1), i++) n++
  for (let x = stepWorkDay(date, 1), i = 0; i < 12 && has(x); x = stepWorkDay(x, 1), i++) n++
  return n
}

/** Worked the two Saturdays before this one. */
export function twoSaturdays(userId: number, date: string, list: PlanShift[]): boolean {
  return [addDays(date, -7), addDays(date, -14)].every((x) => list.some((s) => s.userId === userId && s.date === x))
}

function leadersAt(date: string, start: number, end: number, list: PlanShift[], roles: Map<number, Role | null>): number {
  return list.filter((s) => s.date === date && isLead(roles.get(s.userId) ?? null) && s.start < end && start < s.end).length
}

function positionsWorked(userId: number, week: string, list: PlanShift[]): Set<Position> {
  const end = addDays(week, 5)
  const out = new Set<Position>()
  for (const s of list) if (s.userId === userId && s.date >= week && s.date <= end) for (const g of s.segs) out.add(g.position)
  return out
}

function mergeSegs(segs: PlanSeg[]): PlanSeg[] {
  const m: PlanSeg[] = []
  for (const x of segs) {
    const l = m.at(-1)
    if (l && l.position === x.position && l.end === x.start) l.end = x.end
    else m.push({ ...x })
  }
  return m
}

/** Puts `position` on [i1, i2) of a shift, splitting segments as needed. */
function setPosition(sh: PlanShift, i1: number, i2: number, position: Position) {
  const ns: PlanSeg[] = []
  for (const x of sh.segs) {
    if (x.end <= i1 || x.start >= i2) {
      ns.push(x)
      continue
    }
    if (x.start < i1) ns.push({ position: x.position, start: x.start, end: i1 })
    ns.push({ position, start: Math.max(x.start, i1), end: Math.min(x.end, i2) })
    if (x.end > i2) ns.push({ position: x.position, start: i2, end: x.end })
  }
  sh.segs = mergeSegs(ns)
}

export function toSegments(sh: PlanShift): { position: Position; minutes: number }[] {
  return mergeSegs(sh.segs).map((g) => ({ position: g.position, minutes: g.end - g.start }))
}

export function fromSegments(date: string, userId: number, start: number, segments: { position: string; minutes: number }[]): PlanShift {
  let t = start
  const segs = segments.map((g) => {
    const s = { position: g.position as Position, start: t, end: t + g.minutes }
    t += g.minutes
    return s
  })
  return { userId, date, start, end: t, segs }
}

// ---------------------------------------------------------------------------
// Slots: the shifts a day needs
// ---------------------------------------------------------------------------

export function buildSlots(input: Pick<AutoInput, 'week' | 'today' | 'hours' | 'config' | 'demand' | 'people'>): Slot[] {
  const { config: cfg } = input
  const dem = (d: string) => input.demand?.[weekdayIndex(d)] ?? 1
  const slots: Omit<Slot, 'k'>[] = []
  const days = weekDays(input.week).filter((d) => d >= input.today)

  for (const d of days) {
    const { open: o, close: c } = storeHoursFor(d, input.hours)
    if (!(c > o)) continue
    const f = dem(d)
    const add = (st: number, en: number, position: Position, lead: boolean, why: string, pri: number, oc = false) => {
      st = Math.max(o, round15(st))
      en = Math.min(c, round15(en))
      if (en - st >= 180) slots.push({ date: d, start: st, end: en, position, lead, oc, why, opt: pri > 0, pri })
    }
    const nO = cfg.crew ? cfg.openN : 3
    const nC = cfg.crew ? cfg.closeN : f >= 0.9 ? 3 : 2
    if (c - o <= 8 * 60) {
      CREW_POS.slice(0, nO).forEach((p, k) => add(o, o + 480, p, k === 0, cfg.crew ? 'Opener' : '', 0, true))
      continue
    }
    const oe = Math.min(o + 540, Math.max(o + 480, c - 480))
    CREW_POS.slice(0, nO).forEach((p, k) => add(o, oe, p, k === 0, cfg.crew ? 'Opener' : '', 0, true))
    CREW_POS.slice(0, nC).forEach((p, k) => add(c - 480, c, p, k === 0, cfg.crew ? 'Closer' : '', !cfg.crew && k === 2 ? 3 : 0, true))
    if (cfg.rush) {
      const rf = Math.max(o, cfg.rushFrom)
      const rt = Math.min(c, cfg.rushTo)
      if (rt - rf >= 60) {
        const have = slots.filter((x) => x.date === d && !x.opt && x.start <= rf && x.end >= rt).length
        const need = Math.max(0, Math.min(10, cfg.rushN) - have)
        const rp: Position[] = ['line_buster', 'floater', 'middle', 'hot_bar', 'floater', 'line_buster']
        for (let k = 0; k < need; k++)
          slots.push({ date: d, start: round15(rf), end: round15(rt), position: rp[k % rp.length], lead: false, oc: false, why: `Morning rush (${cfg.rushN} on the floor)`, opt: false, pri: 0 })
      }
    } else {
      add(o + 30, o + 390, 'line_buster', false, 'Morning rush', 2)
      add(o + 60, o + 420, 'floater', false, 'Morning rush', 2)
    }
    add(o + 240, o + 600, 'hot_bar', false, 'Midday', 3)
    if (f >= 1.08) add(Math.max(o, 600), Math.max(o, 600) + 300, 'floater', false, 'Busy day', 4)
  }

  if (cfg.leadFloat) {
    const nL = input.people.filter((p) => isLead(p.role)).length
    days
      .filter((d) => !slots.some((s) => s.date === d && s.position === 'floater'))
      .sort((a, b) => dem(b) - dem(a))
      .slice(0, nL)
      .forEach((d) => {
        const { open: o, close: c } = storeHoursFor(d, input.hours)
        const st = Math.max(o, 600)
        const en = Math.min(c, st + 360)
        if (en - st >= 180) slots.push({ date: d, start: st, end: en, position: 'floater', lead: false, oc: false, why: 'Manager float', opt: true, pri: 1.5, lf: true })
      })
  }
  return slots.map((s, i) => ({ ...s, k: 's' + i }))
}

// ---------------------------------------------------------------------------
// Generate a week
// ---------------------------------------------------------------------------

export function generateWeek(input: AutoInput): AutoResult {
  const cfg = input.config
  const rnd = input.random ?? Math.random
  const { week } = input
  const roles = new Map(input.people.map((p) => [p.id, p.role]))
  const keep = input.keep.map((s) => ({ ...s, segs: s.segs.map((g) => ({ ...g })) }))
  const base = input.context.filter((s) => s.date < week || s.date > addDays(week, 5))
  const out: PlanShift[] = []
  const all = () => base.concat(keep, out)

  const mins = new Map<number, number>(input.people.map((p) => [p.id, 0]))
  for (const s of keep) mins.set(s.userId, (mins.get(s.userId) ?? 0) + (s.end - s.start))

  let slots = buildSlots(input)
  // Slots already covered by a kept shift on the same day and position (2+ hours of overlap).
  const used = new Set<PlanShift>()
  slots = slots.filter((sl) => {
    const k = keep.find((s) => !used.has(s) && s.date === sl.date && s.segs.some((g) => g.position === sl.position) && Math.min(s.end, sl.end) - Math.max(s.start, sl.start) >= 120)
    if (k) used.add(k)
    return !k
  })
  slots.sort((a, b) => Number(a.opt) - Number(b.opt) || Number(b.lead) - Number(a.lead) || a.pri - b.pri || a.date.localeCompare(b.date) || a.start - b.start)

  const hasLeads = input.people.some((p) => isLead(p.role))
  if (cfg.leadFloat && hasLeads) {
    const lf = slots.filter((s) => s.lf)
    const fl = slots.filter((s) => s.position === 'floater' && !s.lf)
    slots = [...lf.map((s) => ({ ...s, leadOnly: true })), ...fl.map((s) => ({ ...s, leadOnly: true })), ...slots.filter((s) => s.position !== 'floater'), ...fl]
  } else slots = slots.filter((s) => !s.lf)

  const offOn = (list: AutoInput['approvedOff'], id: number, d: string) => list.some((t) => t.userId === id && t.startDate <= d && d <= t.endDate)
  const skill = (id: number, p: Position) => input.skill?.(id, p) ?? (roles.get(id) === 'trainee' ? 55 : 68)
  const done = new Set<string>()
  const unfilled: Slot[] = []
  const why = { samePos: new Set<number>(), sat: new Set<number>(), leaders: new Set<number>() }

  const run = (sl: Slot): void => {
    if (done.has(sl.k)) return
    const len = sl.end - sl.start
    const list = all()
    let best: AutoPerson | null = null
    let bv = -1e9
    let bp = sl.position
    // A leader opening or closing may take any position on that crew.
    const grp = sl.lead && sl.oc ? slots.filter((g) => g !== sl && g.oc && g.date === sl.date && g.start === sl.start && g.end === sl.end && !done.has(g.k)) : []
    const P = [...new Set([sl.position, ...grp.map((g) => g.position)])]

    for (const e of input.people) {
      if (sl.leadOnly && !isLead(e.role)) continue
      if (cfg.leadersOnly && !isLeadish(e.role)) continue
      if (e.role === 'trainee' && (cfg.noTrainees || (cfg.noTraineeOpenClose && sl.oc))) continue
      if (sl.lead && !isLeadish(e.role)) continue
      if (offOn(input.approvedOff, e.id, sl.date)) continue
      const a = e.availability?.days[weekdayIndex(sl.date)]
      if (e.availability && (!a || !a.on || sl.start < a.from || sl.end > a.to || len > a.maxMinutes)) continue
      if (list.some((s) => s.userId === e.id && s.date === sl.date)) continue
      const have = mins.get(e.id) ?? 0
      if (have + len > input.maxWeekMinutes) continue
      if (cfg.sat3 && weekdayIndex(sl.date) === 5 && twoSaturdays(e.id, sl.date, list)) {
        why.sat.add(e.id)
        continue
      }
      if (cfg.leaders && isLead(e.role) && leadersAt(sl.date, sl.start, sl.end, list, roles) >= cfg.leadersN) {
        why.leaders.add(e.id)
        continue
      }
      let bonus = 0
      const target = e.availability?.weekMinutes || 32 * 60
      if (cfg.target) {
        bonus += Math.max(-40, Math.min(40, ((target - have - len) / 60) * 2.5))
        if (have < target * 0.5) bonus += 30
      }
      if (offOn(input.pendingOff, e.id, sl.date)) bonus -= 35
      if (e.role === 'manager') bonus -= 6
      const pw = isLead(e.role) ? positionsWorked(e.id, week, list) : null
      const jitter = rnd() * 4
      for (const pos of P) {
        if (cfg.samePos && runLength(e.id, pos, sl.date, list) >= cfg.samePosN) {
          why.samePos.add(e.id)
          continue
        }
        let v = bonus + skill(e.id, pos) + jitter
        if (e.role === 'trainee' && (pos === 'window' || sl.lead)) v -= 12
        if (pw) {
          if (cfg.leadAll) v += pw.has(pos) ? -12 : 35
          if (cfg.leadFloat && pos === 'floater') v += 50
        }
        if (cfg.prefs) v += prefScore(e.preferences, pos, sl.start, sl.end)
        if (pos !== sl.position) v -= 1
        if (v > bv) {
          bv = v
          best = e
          bp = pos
        }
      }
    }
    if (best && bp !== sl.position) {
      const g = grp.find((x) => x.position === bp)
      if (g) {
        g.position = sl.position
        sl = { ...sl, position: bp }
      }
    }
    if (!best && len > 480 && !sl.trimmed) return run({ ...sl, end: sl.start + 480, trimmed: true })
    if (!best) {
      if (!sl.leadOnly) unfilled.push(sl)
      return
    }
    done.add(sl.k)
    mins.set(best.id, (mins.get(best.id) ?? 0) + len)
    out.push({ userId: best.id, date: sl.date, start: sl.start, end: sl.end, segs: [{ position: sl.position, start: sl.start, end: sl.end }], note: sl.why || null })
  }
  for (const sl of slots) run(sl)

  // Window must be covered: move a crew member on the same opening/closing shift over to Window.
  for (const u of unfilled.filter((x) => x.oc && x.position === 'window')) {
    const crew = out.filter((x) => x.date === u.date && x.start === u.start && x.end === u.end && x.segs.length === 1)
    for (const p of ['floater', 'line_buster', 'middle', 'hot_bar'] as Position[]) {
      const x = crew.find((c) => c.segs[0].position === p)
      if (x) {
        x.segs[0].position = 'window'
        u.position = p
        break
      }
    }
  }

  // Rotation: swap so each Manager / AM works every position at least once.
  const leaders: LeaderSummary[] = []
  for (const e of input.people.filter((p) => isLead(p.role))) {
    const mine = out.filter((s) => s.userId === e.id)
    if (!mine.length && !keep.some((s) => s.userId === e.id)) continue
    let swaps = 0
    if (cfg.leadAll)
      for (const p of POSITIONS) {
        if (positionsWorked(e.id, week, keep.concat(out)).has(p)) continue
        let ok = false
        for (const A of mine) {
          for (const B of out) {
            if (B === A || B.date !== A.date || isLead(roles.get(B.userId) ?? null)) continue
            for (const g of B.segs.filter((x) => x.position === p)) {
              for (const ag of A.segs) {
                if (ag.position === p) continue
                let i1 = Math.max(g.start, ag.start)
                const i2 = Math.min(g.end, ag.end)
                if (i2 - i1 < 120) continue
                // If this is their only time on ag.position, keep half of it so they don't lose that position.
                const others = positionsWorked(e.id, week, keep.concat(out.filter((s) => s !== A))).has(ag.position) || A.segs.some((x) => x !== ag && x.position === ag.position)
                if (!others && i1 <= ag.start && i2 >= ag.end) {
                  const h = Math.round((i1 + i2) / 60) * 30
                  if (i2 - h < 120) continue
                  i1 = h
                }
                const short = (x: number, y: number) => y - x > 0 && y - x < 60
                if (short(ag.start, i1) || short(i2, ag.end) || short(g.start, i1) || short(i2, g.end)) continue
                if (ag.position === 'window' && roles.get(B.userId) === 'trainee') continue
                if (cfg.samePos) {
                  const lst = base.concat(keep, out)
                  if (runLength(e.id, p, A.date, lst) >= cfg.samePosN || runLength(B.userId, ag.position, B.date, lst) >= cfg.samePosN) continue
                }
                const X = ag.position
                setPosition(A, i1, i2, p)
                setPosition(B, i1, i2, X)
                A.note = A.note?.includes('Rotation') ? A.note : A.note ? `${A.note} · Rotation` : 'Rotation'
                swaps++
                ok = true
                break
              }
              if (ok) break
            }
            if (ok) break
          }
          if (ok) break
        }
      }
    const have = positionsWorked(e.id, week, keep.concat(out))
    leaders.push({
      userId: e.id,
      firstName: e.firstName,
      role: e.role,
      missing: POSITIONS.filter((p) => !have.has(p)),
      swaps,
      floaterShifts: out.filter((s) => s.userId === e.id && s.segs.some((g) => g.position === 'floater')).length,
    })
  }

  const prefStats = { n: 0, like: 0, avoid: 0, timeN: 0, timeOk: 0, timeBad: 0 }
  const byId = new Map(input.people.map((p) => [p.id, p]))
  for (const x of out) {
    const pr = byId.get(x.userId)?.preferences
    if (!pr) continue
    prefStats.n++
    if (pr.positions[x.segs[0].position] === 'like') prefStats.like++
    if (x.segs.some((g) => pr.positions[g.position] === 'avoid')) prefStats.avoid++
    if (pr.time === 'am' || pr.time === 'pm') {
      prefStats.timeN++
      const t = shiftTime(x.start, x.end)
      if (t === pr.time) prefStats.timeOk++
      else if (t !== 'mid') prefStats.timeBad++
    }
  }
  const wageCents = out.reduce((a, s) => a + Math.round(((s.end - s.start) / 60) * (byId.get(s.userId)?.wageCents ?? 0)), 0)

  return {
    shifts: out,
    unfilled,
    why: { samePos: why.samePos.size, sat: why.sat.size, leaders: why.leaders.size },
    minutesByPerson: Object.fromEntries(mins),
    leaders,
    prefStats,
    wageCents,
  }
}

// ---------------------------------------------------------------------------
// Warnings while editing by hand (when auto-schedule is on)
// ---------------------------------------------------------------------------

const ordinal = (n: number) => n + (n % 10 > 3 || [11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10])

export function ruleWarnings(args: {
  config: AutoConfig
  shift: PlanShift
  firstName: string
  role: Role | null
  others: PlanShift[] // the store's other shifts nearby (not this one)
  roles: Map<number, Role | null>
  positionLabel: (p: Position) => string
}): string[] {
  const { config: cfg, shift: s, firstName: n } = args
  const w: string[] = []
  if (!cfg.enabled) return w
  for (const p of new Set(s.segs.map((g) => g.position)))
    if (cfg.samePos && runLength(s.userId, p, s.date, args.others) >= cfg.samePosN)
      w.push(`This would be ${n}'s ${ordinal(cfg.samePosN)} day in a row on ${args.positionLabel(p)}.`)
  if (cfg.sat3 && weekdayIndex(s.date) === 5 && twoSaturdays(s.userId, s.date, args.others)) w.push(`This would be ${n}'s 3rd Saturday in a row.`)
  if (cfg.leaders && isLead(args.role) && leadersAt(s.date, s.start, s.end, args.others, args.roles) >= cfg.leadersN)
    w.push(`There would be more than ${cfg.leadersN} managers / assistant managers on at the same time.`)
  return w
}

/** Shown whenever a shift falls outside what the person said they can work (auto-schedule on or off). */
export function availabilityWarning(a: Availability | null, firstName: string, date: string, start: number, end: number, fmt: (m: number) => string): string | null {
  if (!a) return null
  const DN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const i = weekdayIndex(date)
  const d = a.days[i]
  if (!d) return null
  if (!d.on) return `${firstName} marked ${DN[i]} as unavailable.`
  if (start < d.from || end > d.to) return `This is outside ${firstName}'s ${DN[i]} availability (${fmt(d.from)}–${fmt(d.to)}).`
  if (end - start > d.maxMinutes) return `${firstName} asked for at most ${d.maxMinutes / 60} hours on ${DN[i]}.`
  return null
}
