// Auto-schedule engine: builds a week of shifts from per-store rules, and checks any week
// (generated or hand-edited) against the same rules. Pure functions, no AI: the same input
// always gives the same schedule. Tested in test/autoschedule.test.ts.
import { POSITIONS, POSITION_LABEL, ROLE_LABEL, type Position, type Role, type Settings } from './constants'
import { addDays, dowLabel, fmtMinutesOfDay, isSunday, weekdayIndex } from './dates'
import { storeHoursFor, type Segment, type StoreHours } from './rules'

// ---------------------------------------------------------------------------
// Rules (stored per store; edited in the Rules dialog)
// ---------------------------------------------------------------------------

export interface AutoRules {
  sameDaysInRow: { on: boolean; days: number } // block N or more days in a row in one position
  saturdaysInRow: { on: boolean } // block a 3rd Saturday in a row
  maxLeadersAtOnce: { on: boolean; count: number } // managers + assistant managers overlapping
  leadersRotate: { on: boolean } // managers/AMs work every position at least once a week
  leadersFloatFirst: { on: boolean } // managers/AMs get first pick of Floater
  crews: { openers: number; closers: number } // always applied
  morningRush: { on: boolean; people: number; from: number; to: number } // minutes from midnight
  traineesNoOpenClose: { on: boolean }
  leaveTraineesOff: { on: boolean }
  leadersOnly: { on: boolean }
  coverEveryPosition: { on: boolean } // add a mid shift for any position nobody works that day
  weeklyHours: { on: boolean; hours: number } // stand-in for the labor % target until sales data exists
}

export const DEFAULT_AUTO_RULES: AutoRules = {
  sameDaysInRow: { on: true, days: 3 },
  saturdaysInRow: { on: true },
  maxLeadersAtOnce: { on: true, count: 2 },
  leadersRotate: { on: true },
  leadersFloatFirst: { on: true },
  crews: { openers: 3, closers: 3 },
  morningRush: { on: false, people: 7, from: 6 * 60 + 30, to: 9 * 60 + 30 },
  traineesNoOpenClose: { on: true },
  leaveTraineesOff: { on: false },
  leadersOnly: { on: false },
  coverEveryPosition: { on: true },
  weeklyHours: { on: false, hours: 400 },
}

/** Fills in missing fields and clamps numbers so stored or posted rules are always usable. */
export function normalizeRules(raw: unknown): AutoRules {
  const r = structuredClone(DEFAULT_AUTO_RULES) as unknown as Record<string, Record<string, unknown>>
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!(k in r) || !v || typeof v !== 'object') continue
      for (const [f, x] of Object.entries(v as Record<string, unknown>)) {
        if (!(f in r[k])) continue
        if (typeof r[k][f] === 'boolean' && typeof x === 'boolean') r[k][f] = x
        if (typeof r[k][f] === 'number' && typeof x === 'number' && Number.isFinite(x)) r[k][f] = Math.round(x)
      }
    }
  }
  const out = r as unknown as AutoRules
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
  out.sameDaysInRow.days = clamp(out.sameDaysInRow.days, 2, 6)
  out.maxLeadersAtOnce.count = clamp(out.maxLeadersAtOnce.count, 1, 10)
  out.crews.openers = clamp(out.crews.openers, 1, 10)
  out.crews.closers = clamp(out.crews.closers, 1, 10)
  out.morningRush.people = clamp(out.morningRush.people, 1, 30)
  out.morningRush.from = clamp(out.morningRush.from, 0, 24 * 60 - 15)
  out.morningRush.to = clamp(out.morningRush.to, out.morningRush.from + 15, 24 * 60)
  out.weeklyHours.hours = clamp(out.weeklyHours.hours, 1, 2000)
  return out
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface TeamMember {
  id: number
  name: string
  role: Role | null
}

export interface PlannedShift {
  userId: number
  date: string
  startMin: number
  endMin: number
  segments: Segment[]
}

export interface WeekContext {
  weekDays: string[] // Mon..Sat of the week
  hours: StoreHours
  people: TeamMember[]
  rules: AutoRules
  settings: Settings
  timeOff: { userId: number; startDate: string; endDate: string; status: 'approved' | 'pending' }[]
  /** Shifts from the weeks before (at least two Saturdays back), for days-in-a-row and Saturday rules. */
  history: { userId: number; date: string; segments: Segment[] }[]
}

export const LEADER_ROLES: readonly Role[] = ['shift_leader', 'assistant_manager', 'manager']
export const MGMT_ROLES: readonly Role[] = ['assistant_manager', 'manager']
const isLeader = (r: Role | null) => r != null && LEADER_ROLES.includes(r)
const isMgmt = (r: Role | null) => r != null && MGMT_ROLES.includes(r)

const SHIFT = 8 * 60 // length of a mid shift and the target for a full-day crew
const MIN_SHIFT = 6 * 60
const PREP = 30 // minutes before open / after close for the opening and closing crews

const roundUp15 = (m: number) => Math.ceil(m / 15) * 15
const overlaps = (a: { startMin: number; endMin: number }, b: { startMin: number; endMin: number }) => a.startMin < b.endMin && b.startMin < a.endMin
const minutesOf = (s: { segments: Segment[] }) => s.segments.reduce((a, x) => a + x.minutes, 0)

/** Previous / next store day (Sundays are skipped, so Saturday → Monday counts as in a row). */
const prevDay = (d: string) => addDays(d, isSunday(addDays(d, -1)) ? -2 : -1)
const nextDay = (d: string) => addDays(d, isSunday(addDays(d, 1)) ? 2 : 1)

export interface DayTimes {
  open: number
  close: number
  dayStart: number
  dayEnd: number
  /** One crew covers the whole day (short-hours stores). */
  single: boolean
  opening: { startMin: number; endMin: number }
  closing: { startMin: number; endMin: number }
  mid: { startMin: number; endMin: number }
  /** Extra shift for the morning rush window. */
  rush: { startMin: number; endMin: number }
}

/** Shift times for a day, from the store's hours. */
export function dayTimes(date: string, hours: StoreHours, rules: AutoRules, settings: Settings): DayTimes {
  const { open, close } = storeHoursFor(date, hours)
  const s = settings.scheduling
  const dayStart = open - Math.min(PREP, s.minutesBeforeOpen ?? PREP)
  const dayEnd = close + Math.min(PREP, s.minutesAfterClose ?? PREP)
  const span = dayEnd - dayStart
  const single = span <= Math.min(SHIFT + 60, s.maxShiftMinutes)
  const len = single ? span : Math.min(s.maxShiftMinutes, Math.max(MIN_SHIFT, roundUp15(span / 2 + 30)))
  const opening = { startMin: dayStart, endMin: dayStart + len }
  const closing = { startMin: dayEnd - len, endMin: dayEnd }
  // Mid shifts start after opening and end before closing, so they never count as an opener or closer.
  const midLen = Math.max(4 * 60, Math.min(SHIFT, close - open - 60))
  const midStart = Math.max(open + 30, Math.min(roundUp15(open + 120), close - 30 - midLen))
  const rushStart = rules.morningRush.from
  const rush = { startMin: rushStart, endMin: Math.min(dayEnd, Math.max(rules.morningRush.to, rushStart + SHIFT)) }
  return { open, close, dayStart, dayEnd, single, opening, closing, mid: { startMin: midStart, endMin: midStart + midLen }, rush }
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

export interface GenerateInput extends WeekContext {
  /** Days to fill. Other days of the week keep their shifts (passed in `kept`). */
  fillDays: string[]
  kept: PlannedShift[]
}

export interface GenerateResult {
  shifts: PlannedShift[]
  /** Slots the engine couldn't fill, in plain words. */
  unfilled: string[]
}

type Kind = 'open' | 'close' | 'both' | 'mid'

export function generateWeek(input: GenerateInput): GenerateResult {
  const { rules, settings } = input
  const cap = settings.scheduling.weeklyOvertimeMinutes
  const budget = rules.weeklyHours.on ? rules.weeklyHours.hours * 60 : Infinity
  const pool = input.people.filter((p) => {
    if (p.role == null) return false
    if (rules.leadersOnly.on && !isLeader(p.role)) return false
    if (rules.leaveTraineesOff.on && p.role === 'trainee') return false
    return true
  })
  const shifts: PlannedShift[] = []
  const unfilled: string[] = []
  const all = () => [...input.kept, ...shifts]
  const weekMinutes = (id: number) => all().filter((s) => s.userId === id).reduce((a, s) => a + minutesOf(s), 0)
  const usedMinutes = () => all().reduce((a, s) => a + minutesOf(s), 0)
  const positionsWorked = (id: number) => new Set(all().filter((s) => s.userId === id).flatMap((s) => s.segments.map((x) => x.position)))

  const ctx = { ...input, shifts: all }

  function pick(date: string, t: { startMin: number; endMin: number }, positions: Position[], kind: Kind, needLeader: boolean) {
    let best: { userId: number; position: Position; score: number } | null = null
    for (const p of pool) {
      if (needLeader && !isLeader(p.role)) continue
      if (kind !== 'mid' && p.role === 'trainee' && rules.traineesNoOpenClose.on) continue
      if (input.timeOff.some((o) => o.userId === p.id && o.status === 'approved' && o.startDate <= date && date <= o.endDate)) continue
      const current = all()
      if (current.some((s) => s.userId === p.id && s.date === date)) continue
      const mins = weekMinutes(p.id)
      if (mins + (t.endMin - t.startMin) > cap) continue
      if (isMgmt(p.role) && rules.maxLeadersAtOnce.on) {
        const mgmtOn = current.filter((s) => s.date === date && overlaps(s, t) && isMgmt(roleOf(input.people, s.userId))).length
        if (mgmtOn >= rules.maxLeadersAtOnce.count) continue
      }
      if (rules.saturdaysInRow.on && weekdayIndex(date) === 5 && saturdayStreak(ctx, p.id, date) >= 2) continue
      const pending = input.timeOff.some((o) => o.userId === p.id && o.status === 'pending' && o.startDate <= date && date <= o.endDate)
      const worked = positionsWorked(p.id)
      positions.forEach((pos, i) => {
        if (rules.sameDaysInRow.on && positionRun(ctx, p.id, date, pos) >= rules.sameDaysInRow.days) return
        let score = mins + i // spread hours evenly; earlier positions in the list fill first
        if (pending) score += 10_000 // avoid days someone asked off, unless nobody else can
        if (isLeader(p.role) && !needLeader) score += 300 // save leaders for the crews that need one
        if (isMgmt(p.role) && rules.leadersRotate.on && !worked.has(pos)) score -= 120
        if (isMgmt(p.role) && rules.leadersFloatFirst.on && pos === 'floater') score -= 600
        if (!best || score < best.score || (score === best.score && p.id < best.userId)) best = { userId: p.id, position: pos, score }
      })
    }
    return best as { userId: number; position: Position } | null
  }

  function place(date: string, t: { startMin: number; endMin: number }, position: Position, userId: number) {
    shifts.push({ userId, date, startMin: t.startMin, endMin: t.endMin, segments: [{ position, minutes: t.endMin - t.startMin }] })
  }

  function fillCrew(date: string, t: { startMin: number; endMin: number }, size: number, kind: Kind, label: string) {
    const remaining = crewPositions(size)
    for (let i = 0; i < size; i++) {
      const needLeader = i === 0
      const got = pick(date, t, remaining, kind, needLeader)
      if (!got) {
        unfilled.push(
          needLeader
            ? `${dowLabel(date)} ${label}: no ${ROLE_LABEL.shift_leader} or above available`
            : `${dowLabel(date)} ${label}: ${size - i} short`,
        )
        if (needLeader) continue
        break
      }
      remaining.splice(remaining.indexOf(got.position), 1)
      place(date, t, got.position, got.userId)
    }
  }

  // 1. Opening and closing crews for every day first, so early days don't use up the week's hours.
  for (const date of input.fillDays) {
    const d = dayTimes(date, input.hours, rules, settings)
    if (d.single) fillCrew(date, d.opening, Math.max(rules.crews.openers, rules.crews.closers), 'both', 'crew')
    else {
      fillCrew(date, d.opening, rules.crews.openers, 'open', 'opening crew')
      fillCrew(date, d.closing, rules.crews.closers, 'close', 'closing crew')
    }
  }

  // 2. Morning rush, then any position nobody works that day, while under the hours budget.
  const extra = (date: string, t: { startMin: number; endMin: number }, kind: Kind, positions: Position[]) => {
    if (usedMinutes() + (t.endMin - t.startMin) > budget) return false
    const got = pick(date, t, positions, kind, false)
    if (!got) return false
    place(date, t, got.position, got.userId)
    return true
  }
  if (rules.morningRush.on) {
    for (const date of input.fillDays) {
      const d = dayTimes(date, input.hours, rules, settings)
      if (rules.morningRush.from < d.dayStart || rules.morningRush.to > d.dayEnd) continue
      // Someone starting at or before opening is opening, so trainee rules apply.
      const kind: Kind = d.rush.startMin <= d.open ? 'open' : d.rush.endMin >= d.close ? 'close' : 'mid'
      while (rushCount(all(), date, rules) < rules.morningRush.people) {
        const covered = positionsDuring(all(), date, rules.morningRush)
        if (!extra(date, d.rush, kind, orderMissingFirst(covered))) {
          unfilled.push(`${dowLabel(date)} morning rush: ${rules.morningRush.people - rushCount(all(), date, rules)} short`)
          break
        }
      }
    }
  }
  if (rules.coverEveryPosition.on) {
    for (const date of input.fillDays) {
      const d = dayTimes(date, input.hours, rules, settings)
      for (const pos of POSITIONS) {
        if (all().some((s) => s.date === date && s.segments.some((x) => x.position === pos))) continue
        if (!extra(date, d.mid, 'mid', [pos])) unfilled.push(`${dowLabel(date)}: nobody available for ${POSITION_LABEL[pos]}`)
      }
    }
  }

  // 3. Managers / AMs short a position swap half a shift with a crew member on the same shift.
  if (rules.leadersRotate.on) rotateLeaders(input.people, shifts, all)

  shifts.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.userId - b.userId)
  return { shifts, unfilled }
}

function crewPositions(size: number): Position[] {
  return Array.from({ length: size }, (_, i) => POSITIONS[i % POSITIONS.length])
}

function orderMissingFirst(covered: Set<string>): Position[] {
  return [...POSITIONS.filter((p) => !covered.has(p)), ...POSITIONS.filter((p) => covered.has(p))]
}

function roleOf(people: TeamMember[], id: number): Role | null {
  return people.find((p) => p.id === id)?.role ?? null
}

const SWAP_MAX = 4 * 60
const SWAP_MIN = 2 * 60

/**
 * A manager/AM short a position trades part of a shift with a crew member working that position
 * at the same time. Both shifts become hybrid shifts and coverage stays the same at every moment.
 */
function rotateLeaders(people: TeamMember[], shifts: PlannedShift[], all: () => PlannedShift[]) {
  for (const leader of people.filter((p) => isMgmt(p.role))) {
    for (const pos of POSITIONS) {
      const worked = new Set(all().filter((s) => s.userId === leader.id).flatMap((s) => s.segments.map((x) => x.position)))
      if (worked.has(pos)) continue
      let done = false
      for (const mine of shifts.filter((s) => s.userId === leader.id && s.segments.length === 1)) {
        for (const other of shifts) {
          if (other.date !== mine.date || other.segments.length !== 1 || other.segments[0].position !== pos || isMgmt(roleOf(people, other.userId))) continue
          const from = Math.max(mine.startMin, other.startMin)
          const to = Math.min(mine.endMin, other.endMin, from + SWAP_MAX)
          if (to - from < SWAP_MIN) continue
          const own = mine.segments[0].position
          mine.segments = splitAround(mine, own, pos, from, to)
          other.segments = splitAround(other, pos, own, from, to)
          done = true
          break
        }
        if (done) break
      }
    }
  }
}

/** Segments for a shift working `base`, except `swap` from `from` to `to`. */
function splitAround(s: { startMin: number; endMin: number }, base: string, swap: string, from: number, to: number): Segment[] {
  return [
    { position: base, minutes: from - s.startMin },
    { position: swap, minutes: to - from },
    { position: base, minutes: s.endMin - to },
  ].filter((x) => x.minutes > 0)
}

// ---------------------------------------------------------------------------
// Rule helpers shared by the generator and the checker
// ---------------------------------------------------------------------------

type Ctx = WeekContext & { shifts: () => PlannedShift[] }

function primaryOn(ctx: Ctx, userId: number, date: string): string | null {
  const s = ctx.shifts().find((x) => x.userId === userId && x.date === date) ?? ctx.history.find((x) => x.userId === userId && x.date === date)
  return s?.segments[0]?.position ?? null
}

/** Length of the run of days in a row this person would work `pos`, counting `date`. */
function positionRun(ctx: Ctx, userId: number, date: string, pos: string): number {
  let n = 1
  for (let d = prevDay(date); primaryOn(ctx, userId, d) === pos; d = prevDay(d)) n++
  for (let d = nextDay(date); primaryOn(ctx, userId, d) === pos; d = nextDay(d)) n++
  return n
}

/** How many Saturdays in a row this person has worked right before `saturday`. */
function saturdayStreak(ctx: Ctx, userId: number, saturday: string): number {
  let n = 0
  for (let d = addDays(saturday, -7); n < 5; d = addDays(d, -7)) {
    const worked = ctx.shifts().some((s) => s.userId === userId && s.date === d) || ctx.history.some((s) => s.userId === userId && s.date === d)
    if (!worked) break
    n++
  }
  return n
}

function rushCount(shifts: PlannedShift[], date: string, rules: AutoRules): number {
  return shifts.filter((s) => s.date === date && s.startMin <= rules.morningRush.from && s.endMin >= rules.morningRush.to).length
}

function positionsDuring(shifts: PlannedShift[], date: string, w: { from: number; to: number }): Set<string> {
  const out = new Set<string>()
  for (const s of shifts) {
    if (s.date !== date) continue
    let t = s.startMin
    for (const seg of s.segments) {
      if (t < w.to && w.from < t + seg.minutes) out.add(seg.position)
      t += seg.minutes
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Checker: warnings for a week as it stands (also used after hand edits)
// ---------------------------------------------------------------------------

export function checkWeek(ctx: WeekContext, shifts: PlannedShift[]): string[] {
  const { rules, settings } = ctx
  const c: Ctx = { ...ctx, shifts: () => shifts }
  const warnings: string[] = []
  const name = (id: number) => ctx.people.find((p) => p.id === id)?.name ?? 'Someone'
  const role = (id: number) => roleOf(ctx.people, id)

  for (const date of ctx.weekDays) {
    const day = shifts.filter((s) => s.date === date)
    if (day.length === 0) continue
    const d = dayTimes(date, ctx.hours, rules, settings)
    const dow = dowLabel(date)
    const openers = day.filter((s) => s.startMin <= d.open)
    const closers = day.filter((s) => s.endMin >= d.close)
    if (openers.length < rules.crews.openers) warnings.push(`${dow}: ${openers.length} of ${rules.crews.openers} openers`)
    if (closers.length < rules.crews.closers) warnings.push(`${dow}: ${closers.length} of ${rules.crews.closers} closers`)
    if (openers.length && !openers.some((s) => isLeader(role(s.userId)))) warnings.push(`${dow}: no ${ROLE_LABEL.shift_leader} or above opening`)
    if (closers.length && !closers.some((s) => isLeader(role(s.userId)))) warnings.push(`${dow}: no ${ROLE_LABEL.shift_leader} or above closing`)
    if (rules.traineesNoOpenClose.on) {
      for (const s of day) {
        if (role(s.userId) !== 'trainee') continue
        if (s.startMin <= d.open) warnings.push(`${dow}: ${name(s.userId)} is a trainee and is opening`)
        else if (s.endMin >= d.close) warnings.push(`${dow}: ${name(s.userId)} is a trainee and is closing`)
      }
    }
    if (rules.maxLeadersAtOnce.on) {
      const mgmt = day.filter((s) => isMgmt(role(s.userId)))
      // Peak overlap happens at some shift's start time.
      const peak = Math.max(0, ...mgmt.map((s) => mgmt.filter((o) => o.startMin <= s.startMin && s.startMin < o.endMin).length))
      if (peak > rules.maxLeadersAtOnce.count) warnings.push(`${dow}: ${peak} managers / assistant managers on at once (max ${rules.maxLeadersAtOnce.count})`)
    }
    if (rules.morningRush.on && rules.morningRush.from >= d.dayStart && rules.morningRush.to <= d.dayEnd) {
      const n = rushCount(shifts, date, rules)
      if (n < rules.morningRush.people)
        warnings.push(`${dow}: ${n} of ${rules.morningRush.people} on the floor ${fmtMinutesOfDay(rules.morningRush.from, true)}–${fmtMinutesOfDay(rules.morningRush.to, true)}`)
    }
    if (rules.sameDaysInRow.on) {
      for (const s of day) {
        const pos = s.segments[0]?.position
        if (!pos) continue
        // Report once, on the last day of the run.
        const run = positionRun(c, s.userId, date, pos)
        if (run >= rules.sameDaysInRow.days && primaryOn(c, s.userId, nextDay(date)) !== pos)
          warnings.push(`${name(s.userId)}: ${run} days in a row on ${POSITION_LABEL[pos as Position] ?? pos}`)
      }
    }
    if (rules.saturdaysInRow.on && weekdayIndex(date) === 5) {
      for (const s of day) if (saturdayStreak(c, s.userId, date) >= 2) warnings.push(`${name(s.userId)}: 3rd Saturday in a row`)
    }
  }

  if (rules.leadersRotate.on) {
    for (const p of ctx.people.filter((x) => isMgmt(x.role))) {
      const mine = shifts.filter((s) => s.userId === p.id)
      if (mine.length === 0) continue
      const worked = new Set(mine.flatMap((s) => s.segments.map((x) => x.position)))
      const missing = POSITIONS.filter((pos) => !worked.has(pos))
      if (missing.length) warnings.push(`${p.name}: no ${missing.map((x) => POSITION_LABEL[x]).join(', ')} this week`)
    }
  }

  const total = shifts.reduce((a, s) => a + minutesOf(s), 0)
  if (rules.weeklyHours.on && total > rules.weeklyHours.hours * 60) warnings.push(`Week is ${Math.round(total / 60)} hours (target ${rules.weeklyHours.hours})`)
  return warnings
}
