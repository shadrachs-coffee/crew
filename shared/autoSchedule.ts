/**
 * Auto-schedule: builds a draft week for one store (docs/auto-schedule.md).
 * Pure: the API loads everything from the database and passes it in; nothing here touches storage.
 *
 * Not built yet (needs Touchpoint sales, docs/touchpoint-import.md): report-card skill scores (everyone gets the
 * fallback), busy-day Floaters, the busier midday station (Hot Bar is used), the labor % target, manager float
 * shifts on the busiest days, and leader rotation swaps. The rules for them are stored so they work once data exists.
 */
import { addDays, weekdayIndex } from './dates'
import { POSITION_BASE, POSITION_LABEL, type Position, type Role, type ShiftPosition } from './constants'
import type { Availability, Preferences } from './availability'
import type { DayHours } from './calendar'
import type { Promo } from './promos'

// ---------------------------------------------------------------------------
// Rules (per store, Rules dialog) and scoring weights
// ---------------------------------------------------------------------------

export interface AutoRules {
  /** Openers start this many minutes before opening; closers stay this long after closing. Decided by Dustin, Dec 11, 2026. */
  prepMinutes: number
  samePosLimitOn: boolean
  samePosLimitDays: number
  noThreeSaturdays: boolean
  leaderCapOn: boolean
  leaderCap: number
  leadersRotateAll: boolean
  leadersFloatFirst: boolean
  laborTargetOn: boolean
  laborTargetPct: number
  usePreferences: boolean
  crewSizeOn: boolean
  openers: number
  closers: number
  rushOn: boolean
  rushPeople: number
  rushStartMin: number
  rushEndMin: number
  traineesNoOpenClose: boolean
  traineesOff: boolean
  leadersOnly: boolean
  promoExtra: boolean
  aimRequestedHours: boolean
}

export const DEFAULT_AUTO_RULES: AutoRules = {
  prepMinutes: 30,
  samePosLimitOn: true,
  samePosLimitDays: 3,
  noThreeSaturdays: true,
  leaderCapOn: true,
  leaderCap: 2,
  leadersRotateAll: true,
  leadersFloatFirst: true,
  laborTargetOn: false,
  laborTargetPct: 20,
  usePreferences: true,
  crewSizeOn: false,
  openers: 3,
  closers: 3,
  rushOn: false,
  rushPeople: 6,
  rushStartMin: 6 * 60 + 30,
  rushEndMin: 9 * 60 + 30,
  traineesNoOpenClose: false,
  traineesOff: false,
  leadersOnly: false,
  promoExtra: true,
  aimRequestedHours: true,
}

/** Every scoring number in one place, so they can be tuned (docs/auto-schedule.md §5). */
export const AUTO_WEIGHTS = {
  skillFallback: 68, // report card score with no data (store average = 75)
  skillFallbackTrainee: 55,
  hoursTarget: 40, // ± scaled by how far below/above requested weekly hours
  underHalfHours: 30,
  defaultWeekMinutes: 32 * 60, // requested hours when not set
  favorite: 16,
  ratherNot: -22,
  preferredTime: 16,
  oppositeTime: -22,
  pendingTimeOff: -35,
  traineeWindowOrLead: -12,
  manager: -6,
  leaderNewPosition: 24, // Manager/AM on a position they haven't worked this week
  leaderFloat: 20, // Manager/AM on Floater (first pick)
  random: 6, // ± half of this, so identical weeks don't come out the same
}

const int = (v: unknown, d: number, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : d)
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)

/** Stored rules with anything missing or out of range filled from the defaults. */
export function autoRules(v: unknown): AutoRules {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const d = DEFAULT_AUTO_RULES
  return {
    prepMinutes: int(o.prepMinutes, d.prepMinutes, 0, 60),
    samePosLimitOn: bool(o.samePosLimitOn, d.samePosLimitOn),
    samePosLimitDays: int(o.samePosLimitDays, d.samePosLimitDays, 2, 6),
    noThreeSaturdays: bool(o.noThreeSaturdays, d.noThreeSaturdays),
    leaderCapOn: bool(o.leaderCapOn, d.leaderCapOn),
    leaderCap: int(o.leaderCap, d.leaderCap, 1, 6),
    leadersRotateAll: bool(o.leadersRotateAll, d.leadersRotateAll),
    leadersFloatFirst: bool(o.leadersFloatFirst, d.leadersFloatFirst),
    laborTargetOn: bool(o.laborTargetOn, d.laborTargetOn),
    laborTargetPct: int(o.laborTargetPct, d.laborTargetPct, 5, 60),
    usePreferences: bool(o.usePreferences, d.usePreferences),
    crewSizeOn: bool(o.crewSizeOn, d.crewSizeOn),
    openers: int(o.openers, d.openers, 1, 10),
    closers: int(o.closers, d.closers, 1, 10),
    rushOn: bool(o.rushOn, d.rushOn),
    rushPeople: int(o.rushPeople, d.rushPeople, 1, 20),
    rushStartMin: int(o.rushStartMin, d.rushStartMin, 0, 24 * 60),
    rushEndMin: int(o.rushEndMin, d.rushEndMin, 0, 24 * 60),
    traineesNoOpenClose: bool(o.traineesNoOpenClose, d.traineesNoOpenClose),
    traineesOff: bool(o.traineesOff, d.traineesOff),
    leadersOnly: bool(o.leadersOnly, d.leadersOnly),
    promoExtra: bool(o.promoExtra, d.promoExtra),
    aimRequestedHours: bool(o.aimRequestedHours, d.aimRequestedHours),
  }
}

/** Problems with rules sent by a client (empty when fine). */
export function validateRules(v: unknown): string[] {
  if (!v || typeof v !== 'object') return ['Pick the rules.']
  const o = v as Record<string, unknown>
  const errors: string[] = []
  const num = (k: keyof AutoRules, min: number, max: number, label: string) => {
    if (o[k] !== undefined && !(Number.isInteger(o[k]) && (o[k] as number) >= min && (o[k] as number) <= max)) errors.push(`${label} must be ${min} to ${max}.`)
  }
  num('prepMinutes', 0, 60, 'Prep and cleanup minutes')
  num('samePosLimitDays', 2, 6, 'Days in a row in one position')
  num('leaderCap', 1, 6, 'Managers and assistant managers at once')
  num('laborTargetPct', 5, 60, 'Labor target')
  num('openers', 1, 10, 'Openers')
  num('closers', 1, 10, 'Closers')
  num('rushPeople', 1, 20, 'People for the morning rush')
  num('rushStartMin', 0, 24 * 60, 'Rush start')
  num('rushEndMin', 0, 24 * 60, 'Rush end')
  const r = autoRules(o)
  if (r.rushOn && r.rushEndMin - r.rushStartMin < 60) errors.push('The morning rush must be at least an hour.')
  for (const [k, val] of Object.entries(o)) if (!(k in DEFAULT_AUTO_RULES)) errors.push(`Unknown rule: ${k}`)
  else if (typeof (DEFAULT_AUTO_RULES as unknown as Record<string, unknown>)[k] === 'boolean' && typeof val !== 'boolean') errors.push(`Unknown value for ${k}.`)
  return errors
}

const clock = (m: number) => {
  const h = Math.floor(m / 60) % 24
  const mm = m % 60
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''}${h < 12 ? 'a' : 'p'}`
}

/** One-line summary of the active rules, for the auto-schedule bar. */
export function rulesSummary(r: AutoRules): string {
  const parts: string[] = []
  if (r.samePosLimitOn) parts.push(`no ${r.samePosLimitDays} days in a row in one position`)
  if (r.noThreeSaturdays) parts.push('no 3 Saturdays in a row')
  if (r.leaderCapOn) parts.push(`max ${r.leaderCap} managers/AMs at once`)
  if (r.crewSizeOn) parts.push(`${r.openers} openers, ${r.closers} closers`)
  if (r.rushOn) parts.push(`${r.rushPeople} on for the rush ${clock(r.rushStartMin)}–${clock(r.rushEndMin)}`)
  if (r.leadersOnly) parts.push('leaders only')
  else if (r.traineesOff) parts.push('no trainees')
  else if (r.traineesNoOpenClose) parts.push("trainees don't open or close")
  if (r.usePreferences) parts.push('preferences on')
  parts.push(r.prepMinutes ? `${r.prepMinutes} min prep and cleanup` : 'no prep time')
  return parts.join(' · ')
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

export interface GenPerson {
  id: number
  name: string
  role: Role | null
  wageCents: number | null
  availability: Availability | null
  preferences: Preferences | null
}

export interface GenShift {
  userId: number
  date: string
  startMin: number
  endMin: number
  segments: { position: string; minutes: number }[]
  note?: string | null
}

export interface GenDay {
  date: string
  hours: DayHours
  promos: Promo[]
}

export interface GenInput {
  days: GenDay[] // the week's Mon–Sat
  today: string
  people: GenPerson[]
  positions: readonly ShiftPosition[] // the shop layout
  approvedOff: { userId: number; startDate: string; endDate: string }[]
  pendingOff: { userId: number; startDate: string; endDate: string }[]
  keep: GenShift[] // shifts already this week that stay
  history: GenShift[] // earlier weeks (streak and Saturday rules)
  rules: AutoRules
  limits: { weeklyMaxMinutes: number; maxShiftMinutes: number }
  seed: number
}

export type SlotKind = 'open' | 'close' | 'rush' | 'midday' | 'promo'
export const SLOT_NOTE: Record<SlotKind, string> = { open: 'Opener', close: 'Closer', rush: 'Morning rush', midday: 'Midday', promo: 'Promo' }

export interface Unfilled {
  date: string
  startMin: number
  endMin: number
  position: ShiftPosition
  needLeader: boolean
  kind: SlotKind
  leftForCrew: boolean // leaders-only rule: a crew slot left for the manager to fill
}

export type RuleKey = 'samePos' | 'saturdays' | 'leaderCap' | 'trainees' | 'leadersOnly'
export const RULE_BLOCK_TEXT: Record<RuleKey, (n: number) => string> = {
  samePos: (n) => `${n} kept off a position they'd have worked too many days in a row`,
  saturdays: (n) => `${n} kept off a 3rd Saturday in a row`,
  leaderCap: (n) => `${n} kept off to cap managers and assistant managers on at once`,
  trainees: (n) => `${n} trainee${n === 1 ? '' : 's'} kept off by the trainee rules`,
  leadersOnly: (n) => `${n} crew member${n === 1 ? '' : 's'} left off (leaders only)`,
}

export interface GenSummary {
  created: number
  minutes: number
  laborCents: number // wages × hours of the new shifts (people without a wage count as 0)
  unfilled: Unfilled[]
  leaders: { userId: number; name: string; missing: Position[]; floaters: number }[]
  ruleBlocks: Partial<Record<RuleKey, number>>
  prefs: { favorite: number; ratherNot: number; preferredTime: number }
  belowRequested: { userId: number; name: string; minutes: number; target: number }[]
  noAvailability: { userId: number; name: string }[]
  daysSkipped: string[] // past days in this week, not scheduled
}

export interface GenResult {
  shifts: GenShift[]
  summary: GenSummary
}

const LEADER_ROLES: Role[] = ['shift_leader', 'assistant_manager', 'manager']
const MGR_ROLES: Role[] = ['assistant_manager', 'manager']
export const isLeader = (r: Role | null) => !!r && LEADER_ROLES.includes(r)
const isMgr = (r: Role | null) => !!r && MGR_ROLES.includes(r)

/** Small seeded random number generator (mulberry32), so a run can be repeated in tests. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Slot {
  date: string
  start: number
  end: number
  position: ShiftPosition
  kind: SlotKind
  note: string
}

/** Opening/closing crew positions in order, from the shop layout. */
export function crewPositions(positions: readonly ShiftPosition[], n: number): ShiftPosition[] {
  const has = (p: ShiftPosition) => positions.includes(p)
  const windows = positions.filter((p) => POSITION_BASE[p] === 'window')
  const hotBars = positions.filter((p) => POSITION_BASE[p] === 'hot_bar')
  const core = [...windows, ...hotBars, ...(has('middle') ? (['middle'] as const) : [])]
  const extra = [...(has('line_buster') ? (['line_buster'] as const) : []), ...(has('floater') ? (['floater'] as const) : []), ...hotBars, ...(has('middle') ? (['middle'] as const) : []), ...(has('floater') ? (['floater'] as const) : [])]
  const order: ShiftPosition[] = [...core, ...extra]
  const out: ShiftPosition[] = []
  for (let i = 0; out.length < n && order.length; i++) out.push(order[i % order.length])
  return out
}

/** Default crew size: one per Window and Hot Bar, plus Middle (3 at a one-lane shop, 5 at a two-lane shop). */
export const defaultCrewSize = (positions: readonly ShiftPosition[]) => positions.filter((p) => ['window', 'hot_bar', 'middle'].includes(POSITION_BASE[p])).length

const overlaps = (a: { startMin: number; endMin: number }, s: number, e: number) => a.startMin < e && s < a.endMin
const prevStoreDay = (d: string) => (weekdayIndex(d) === 0 ? addDays(d, -2) : addDays(d, -1)) // Monday → Saturday (Sundays closed)
const nextStoreDay = (d: string) => (weekdayIndex(d) === 5 ? addDays(d, 2) : addDays(d, 1))

export function generateWeek(input: GenInput): GenResult {
  const { rules, positions } = input
  const W = AUTO_WEIGHTS
  const random = rng(input.seed)
  const P = rules.prepMinutes
  const people = input.people.filter((p) => p.role != null)
  const byId = new Map(people.map((p) => [p.id, p]))
  const created: GenShift[] = []
  const all = () => [...input.keep, ...created]
  const ruleBlocks: Partial<Record<RuleKey, Set<string>>> = {}
  const block = (k: RuleKey, who: number, date: string) => (ruleBlocks[k] ??= new Set()).add(`${who}|${date}`)

  // ---- Step 1: slots per open day, today on ----
  const groups: { kind: 'open' | 'close'; date: string; start: number; end: number; positions: ShiftPosition[] }[] = []
  const singles: Slot[] = []
  const daysSkipped: string[] = []
  for (const day of input.days) {
    const h = day.hours
    if (day.date < input.today) {
      daysSkipped.push(day.date)
      continue
    }
    if (h.closed || h.open == null || h.close == null) continue
    const open = h.open
    const close = h.close
    const dayStart = Math.max(0, open - P)
    const dayEnd = Math.min(24 * 60, close + P)
    const short = close - open <= 8 * 60
    const nOpen = rules.crewSizeOn ? rules.openers : defaultCrewSize(positions)
    const nClose = rules.crewSizeOn ? rules.closers : defaultCrewSize(positions)
    if (short) {
      groups.push({ kind: 'open', date: day.date, start: dayStart, end: dayEnd, positions: crewPositions(positions, nOpen) })
    } else {
      groups.push({ kind: 'open', date: day.date, start: dayStart, end: Math.min(dayStart + 8 * 60, dayEnd), positions: crewPositions(positions, nOpen) })
      groups.push({ kind: 'close', date: day.date, start: Math.max(dayEnd - 8 * 60, dayStart), end: dayEnd, positions: crewPositions(positions, nClose) })
    }
    const has = (p: ShiftPosition) => positions.includes(p)
    const firstHot = positions.find((p) => POSITION_BASE[p] === 'hot_bar') ?? positions[0]
    // Morning rush
    if (rules.rushOn) {
      const rs = Math.max(rules.rushStartMin, dayStart)
      const re = Math.min(rules.rushEndMin, dayEnd)
      if (re - rs >= 60) {
        const onAlready = groups.filter((g) => g.date === day.date && g.start <= rs && g.end >= re).reduce((a, g) => a + g.positions.length, 0)
        const order = [...(has('line_buster') ? (['line_buster'] as const) : []), ...(has('floater') ? (['floater'] as const) : []), firstHot, ...(has('middle') ? (['middle'] as const) : []), ...(has('floater') ? (['floater'] as const) : []), ...(has('line_buster') ? (['line_buster'] as const) : [])]
        for (let i = 0; i < rules.rushPeople - onAlready; i++) singles.push({ date: day.date, start: rs, end: re, position: order[i % order.length], kind: 'rush', note: SLOT_NOTE.rush })
      }
    } else if (!short) {
      if (has('line_buster')) singles.push({ date: day.date, start: open + 30, end: Math.min(open + 30 + 6 * 60, dayEnd), position: 'line_buster', kind: 'rush', note: SLOT_NOTE.rush })
      if (has('floater')) singles.push({ date: day.date, start: open + 60, end: Math.min(open + 60 + 6 * 60, dayEnd), position: 'floater', kind: 'rush', note: SLOT_NOTE.rush })
    }
    // Midday: 6 hours from 4 hours after opening at the busier station (Hot Bar until Touchpoint drink mix exists)
    if (!short && open + 4 * 60 + 6 * 60 <= dayEnd) singles.push({ date: day.date, start: open + 4 * 60, end: open + 10 * 60, position: firstHot, kind: 'midday', note: SLOT_NOTE.midday })
    // Promos: extra people during the promo's rush window (or 4 hours from an hour after opening)
    if (rules.promoExtra)
      for (const pr of day.promos) {
        if (!pr.extraStaff) continue
        const ps = Math.max(pr.rushStartMin ?? open + 60, dayStart)
        const pe = Math.min(pr.rushEndMin ?? ps + 4 * 60, dayEnd)
        if (pe - ps < 60) continue
        const order = [...(has('floater') ? (['floater'] as const) : []), ...(has('line_buster') ? (['line_buster'] as const) : []), firstHot, ...(has('middle') ? (['middle'] as const) : [])]
        for (let i = 0; i < pr.extraStaff; i++) singles.push({ date: day.date, start: ps, end: pe, position: order[i % order.length], kind: 'promo', note: `Promo: ${pr.name}` })
      }
  }

  // ---- Eligibility ----
  const weekMinutes = (id: number) => all().filter((s) => s.userId === id).reduce((a, s) => a + (s.endMin - s.startMin), 0)
  const onDay = (id: number, date: string) => [...all(), ...input.history].find((s) => s.userId === id && s.date === date)
  const worksPos = (id: number, date: string, pos: string) => onDay(id, date)?.segments.some((x) => x.position === pos) ?? false
  const offOn = (list: GenInput['approvedOff'], id: number, date: string) => list.some((t) => t.userId === id && t.startDate <= date && date <= t.endDate)

  /** Why someone can't take a slot: 'hard' for always-applied rules, a rule key for store rules, null when they can. */
  function blocked(p: GenPerson, date: string, start: number, end: number, pos: ShiftPosition, kind: SlotKind): 'hard' | RuleKey | null {
    const len = end - start
    const a = p.availability
    if (!a) return 'hard'
    const d = a.days[weekdayIndex(date)]
    if (!d?.on || !d.windows.some((w) => w.from <= start && end <= w.to) || len > d.maxMinutes) return 'hard'
    if (offOn(input.approvedOff, p.id, date)) return 'hard'
    if (onDay(p.id, date)) return 'hard'
    if (len > input.limits.maxShiftMinutes || weekMinutes(p.id) + len > input.limits.weeklyMaxMinutes) return 'hard'
    if (rules.leadersOnly && !isLeader(p.role)) return 'leadersOnly'
    if (p.role === 'trainee' && (rules.traineesOff || (rules.traineesNoOpenClose && (kind === 'open' || kind === 'close')))) return 'trainees'
    if (rules.samePosLimitOn) {
      let run = 1
      for (let x = prevStoreDay(date); worksPos(p.id, x, pos); x = prevStoreDay(x)) run++
      for (let x = nextStoreDay(date); worksPos(p.id, x, pos); x = nextStoreDay(x)) run++
      if (run >= rules.samePosLimitDays) return 'samePos'
    }
    if (rules.noThreeSaturdays && weekdayIndex(date) === 5 && onDay(p.id, addDays(date, -7)) && onDay(p.id, addDays(date, -14))) return 'saturdays'
    if (rules.leaderCapOn && isMgr(p.role)) {
      const on = all().filter((s) => s.date === date && isMgr(byId.get(s.userId)?.role ?? null) && overlaps(s, start, end)).length
      if (on >= rules.leaderCap) return 'leaderCap'
    }
    return null
  }

  const workedBaseThisWeek = (id: number, base: Position) => all().some((s) => s.userId === id && s.segments.some((x) => POSITION_BASE[x.position as ShiftPosition] === base))

  function score(p: GenPerson, date: string, start: number, end: number, pos: ShiftPosition, leadSlot: boolean): number {
    const base = POSITION_BASE[pos]
    let s = p.role === 'trainee' ? W.skillFallbackTrainee : W.skillFallback
    if (rules.aimRequestedHours) {
      const target = p.availability?.weekMinutes || W.defaultWeekMinutes
      const have = weekMinutes(p.id)
      s += Math.max(-1, Math.min(1, (target - have) / target)) * W.hoursTarget
      if (have < target / 2) s += W.underHalfHours
    }
    if (rules.usePreferences && p.preferences) {
      const pref = p.preferences.positions[base]
      if (pref === 'like') s += W.favorite
      if (pref === 'avoid') s += W.ratherNot
      const am = (start + end) / 2 < 13 * 60
      if (p.preferences.time === 'am') s += am ? W.preferredTime : W.oppositeTime
      if (p.preferences.time === 'pm') s += am ? W.oppositeTime : W.preferredTime
    }
    if (offOn(input.pendingOff, p.id, date)) s += W.pendingTimeOff
    if (p.role === 'trainee' && (base === 'window' || leadSlot)) s += W.traineeWindowOrLead
    if (p.role === 'manager') s += W.manager
    if (isMgr(p.role)) {
      if (rules.leadersRotateAll && !workedBaseThisWeek(p.id, base)) s += W.leaderNewPosition
      if (rules.leadersFloatFirst && base === 'floater') s += W.leaderFloat
    }
    return s + (random() - 0.5) * W.random
  }

  /** Best person for a slot, or null. `need` limits candidates (e.g. leaders). Records store rules that blocked someone. */
  function pick(date: string, start: number, end: number, pos: ShiftPosition, kind: SlotKind, need: (p: GenPerson) => boolean = () => true, leadSlot = false): GenPerson | null {
    let best: GenPerson | null = null
    let bestScore = -Infinity
    for (const p of people) {
      if (!need(p)) continue
      const why = blocked(p, date, start, end, pos, kind)
      if (why === 'hard') continue
      if (why) {
        block(why, p.id, date)
        continue
      }
      const sc = score(p, date, start, end, pos, leadSlot)
      if (sc > bestScore) {
        best = p
        bestScore = sc
      }
    }
    return best
  }

  const place = (p: GenPerson, date: string, start: number, end: number, pos: ShiftPosition, note: string) =>
    created.push({ userId: p.id, date, startMin: start, endMin: end, segments: [{ position: pos, minutes: end - start }], note })

  const unfilled: Unfilled[] = []
  /** Try the slot as given; a slot over 8 hours that nobody can take is retried as 8 hours (keeping the open or close end). */
  function fillOne(date: string, start: number, end: number, pos: ShiftPosition, kind: SlotKind, note: string, need?: (p: GenPerson) => boolean, leadSlot = false): GenPerson | null {
    let p = pick(date, start, end, pos, kind, need, leadSlot)
    let s = start
    let e = end
    if (!p && end - start > 8 * 60) {
      if (kind === 'close') s = end - 8 * 60
      else e = start + 8 * 60
      p = pick(date, s, e, pos, kind, need, leadSlot)
    }
    if (p) place(p, date, s, e, pos, note)
    return p
  }

  // ---- Step 2: fill. Crews first (leader slot first), then promo, morning rush, midday; by date and time ----
  for (const g of groups.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)) {
    const note = SLOT_NOTE[g.kind]
    const open = [...g.positions]
    // The leader takes whichever crew position suits them best.
    let leader: GenPerson | null = null
    let leaderPos: ShiftPosition | null = null
    let bestScore = -Infinity
    for (const pos of new Set(open)) {
      for (const p of people) {
        if (!isLeader(p.role)) continue
        const why = blocked(p, g.date, g.start, g.end, pos, g.kind)
        if (why === 'hard') continue
        if (why) {
          block(why, p.id, g.date)
          continue
        }
        const sc = score(p, g.date, g.start, g.end, pos, true)
        if (sc > bestScore) {
          leader = p
          leaderPos = pos
          bestScore = sc
        }
      }
    }
    if (leader && leaderPos) {
      place(leader, g.date, g.start, g.end, leaderPos, `${note} · leads the crew`)
      open.splice(open.indexOf(leaderPos), 1)
    } else if (open.length) {
      // No leader available: the crew is one short and the manager fills it.
      const pos = open.pop()!
      unfilled.push({ date: g.date, startMin: g.start, endMin: g.end, position: pos, needLeader: true, kind: g.kind, leftForCrew: false })
    }
    const crewStart = created.length
    const missing: ShiftPosition[] = []
    for (const pos of open) if (!fillOne(g.date, g.start, g.end, pos, g.kind, note)) missing.push(pos)
    // Window is always covered: move someone on this crew from Floater, Line Buster, Middle or Hot Bar.
    for (const w of missing.filter((p) => POSITION_BASE[p] === 'window')) {
      const crew = created.slice(crewStart)
      const from = (['floater', 'line_buster', 'middle', 'hot_bar'] as Position[])
        .map((b) => crew.find((s) => POSITION_BASE[s.segments[0].position as ShiftPosition] === b && byId.get(s.userId)?.role !== 'trainee') ?? crew.find((s) => POSITION_BASE[s.segments[0].position as ShiftPosition] === b))
        .find(Boolean)
      if (from) {
        const vacated = from.segments[0].position as ShiftPosition
        from.segments = [{ position: w, minutes: from.endMin - from.startMin }]
        missing.splice(missing.indexOf(w), 1, vacated)
      }
    }
    for (const pos of missing) unfilled.push({ date: g.date, startMin: g.start, endMin: g.end, position: pos, needLeader: false, kind: g.kind, leftForCrew: rules.leadersOnly })
  }
  const order: SlotKind[] = ['promo', 'rush', 'midday']
  for (const s of singles.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.date.localeCompare(b.date) || a.start - b.start)) {
    if (!fillOne(s.date, s.start, s.end, s.position, s.kind, s.note)) unfilled.push({ date: s.date, startMin: s.start, endMin: s.end, position: s.position, needLeader: false, kind: s.kind, leftForCrew: rules.leadersOnly })
  }

  // ---- Summary ----
  const minutes = created.reduce((a, s) => a + (s.endMin - s.startMin), 0)
  const laborCents = Math.round(created.reduce((a, s) => a + ((byId.get(s.userId)?.wageCents ?? 0) * (s.endMin - s.startMin)) / 60, 0))
  const prefs = { favorite: 0, ratherNot: 0, preferredTime: 0 }
  for (const s of created) {
    const pr = byId.get(s.userId)?.preferences
    if (!pr) continue
    const v = pr.positions[POSITION_BASE[s.segments[0].position as ShiftPosition]]
    if (v === 'like') prefs.favorite++
    if (v === 'avoid') prefs.ratherNot++
    const am = (s.startMin + s.endMin) / 2 < 13 * 60
    if ((pr.time === 'am' && am) || (pr.time === 'pm' && !am)) prefs.preferredTime++
  }
  const leaders = people
    .filter((p) => isMgr(p.role) && all().some((s) => s.userId === p.id))
    .map((p) => ({
      userId: p.id,
      name: p.name,
      missing: (['window', 'hot_bar', 'middle', 'line_buster', 'floater'] as Position[]).filter((b) => positions.some((x) => POSITION_BASE[x] === b) && !workedBaseThisWeek(p.id, b)),
      floaters: all().filter((s) => s.userId === p.id && s.segments.some((x) => POSITION_BASE[x.position as ShiftPosition] === 'floater')).length,
    }))
  const belowRequested = people
    .filter((p) => p.availability && rules.aimRequestedHours)
    .map((p) => ({ userId: p.id, name: p.name, minutes: weekMinutes(p.id), target: p.availability!.weekMinutes || W.defaultWeekMinutes }))
    .filter((x) => x.target - x.minutes > 8 * 60)
  return {
    shifts: created,
    summary: {
      created: created.length,
      minutes,
      laborCents,
      unfilled: unfilled.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin),
      leaders,
      ruleBlocks: Object.fromEntries(Object.entries(ruleBlocks).map(([k, v]) => [k, v!.size])),
      prefs,
      belowRequested,
      noAvailability: people.filter((p) => !p.availability).map((p) => ({ userId: p.id, name: p.name })),
      daysSkipped,
    },
  }
}

export const unfilledLabel = (u: Unfilled) => (u.needLeader ? `Shift Leader or above (${POSITION_LABEL[u.position]})` : POSITION_LABEL[u.position])
