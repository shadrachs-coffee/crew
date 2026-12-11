// Pure business rules shared by the API (enforcement) and the UI (previews). Tested in test/.
import type { DayHours } from './calendar'
import { POSITION_LABEL, SHIFT_POSITIONS, type ShiftPosition, type Access, type PunchType, type Role, type Settings } from './constants'
import { addDays, daysBetween, isSunday, isValidDate, mondayOf } from './dates'

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

export interface Actor {
  id: number
  access: Access
  storeId: number | null // home store (managers, crew)
  regionalStoreIds: number[]
}

/** Stores this person oversees (manager-level or higher). */
export function managedStoreIds(actor: Actor, allStoreIds: number[]): number[] {
  switch (actor.access) {
    case 'admin':
      return allStoreIds
    case 'regional':
      return allStoreIds.filter((id) => actor.regionalStoreIds.includes(id))
    case 'manager':
      return actor.storeId != null ? [actor.storeId] : []
    default:
      return []
  }
}

export function canManageStore(actor: Actor, storeId: number): boolean {
  if (actor.access === 'admin') return true
  if (actor.access === 'regional') return actor.regionalStoreIds.includes(storeId)
  if (actor.access === 'manager') return actor.storeId === storeId
  return false
}

/** Wages: store managers (their store), regionals (their stores), admins. */
export const canSeeWages = canManageStore

/** Regional over the store, or admin. */
export function canOverseeStore(actor: Actor, storeId: number): boolean {
  if (actor.access === 'admin') return true
  return actor.access === 'regional' && actor.regionalStoreIds.includes(storeId)
}

/** Only regionals (their stores) and admins change wage, role, or access directly. */
export const canEditPayAndRole = canOverseeStore

export interface RaiseTarget {
  id: number
  storeId: number | null
  role: Role | null
  access: Access
}

/** Store managers recommend; they can't recommend themselves or another Manager. */
export function canRecommendRaise(actor: Actor, target: RaiseTarget): string | null {
  if (target.storeId == null || !canManageStore(actor, target.storeId)) return 'Not your store.'
  if (actor.access !== 'manager') return null // regionals/admins may also file a recommendation
  if (target.id === actor.id) return "You can't recommend yourself. Your regional manager handles it."
  if (target.role === 'manager' || target.access !== 'crew')
    return "Managers are handled by the regional manager."
  return null
}

export function canDecideRaise(
  actor: Actor,
  req: { storeId: number; status: string; requestedBy: number },
  settings: Settings,
): boolean {
  if (req.status === 'pending') {
    if (req.requestedBy === actor.id && actor.access !== 'admin') return false
    return canOverseeStore(actor, req.storeId)
  }
  if (req.status === 'awaiting_admin') return actor.access === 'admin' && settings.approvals.regionalChangesNeedAdmin
  return false
}

export function canSeeReportCards(actor: Actor, settings: Settings): boolean {
  return actor.access !== 'crew' || settings.permissions.crewSeeReportCards
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

export interface Segment {
  position: string
  minutes: number
}

export interface ShiftDraft {
  userId: number
  date: string
  startMin: number // minutes from local midnight
  endMin: number
  segments: Segment[]
}

export interface ExistingShift {
  id: number
  userId: number
  startsAt: number // UTC ms
  endsAt: number
}

export interface TimeOffRange {
  startDate: string
  endDate: string
}

/** Last day that may be scheduled: the Saturday of week N (current week = week 1). */
export function lastSchedulableDate(today: string, weeksAhead: number): string {
  return addDays(mondayOf(today), weeksAhead * 7 - 2)
}

export function validateShift(args: {
  shift: ShiftDraft
  startsAt: number
  endsAt: number
  ignoreShiftId?: number
  otherShifts: ExistingShift[] // the same person's shifts, any store
  approvedTimeOff: TimeOffRange[]
  day: DayHours // the store's hours that date (shared/calendar dayHours)
  today: string
  settings: Settings
  /** The store's positions (shared/shopLayout.ts layoutPositions). Omit to allow any known position. */
  positions?: readonly string[]
}): string[] {
  const { shift, settings } = args
  const errors: string[] = []
  if (!isValidDate(shift.date)) return ['Pick a valid date.']
  if (isSunday(shift.date)) errors.push('Stores are closed Sundays.')
  if (shift.date < mondayOf(args.today)) errors.push("Past weeks can't be changed.")
  if (shift.date > lastSchedulableDate(args.today, settings.scheduling.weeksAhead))
    errors.push(`Schedules can only be built ${settings.scheduling.weeksAhead} weeks ahead.`)

  const length = shift.endMin - shift.startMin
  if (!Number.isInteger(shift.startMin) || !Number.isInteger(shift.endMin) || shift.startMin < 0 || shift.endMin > 24 * 60)
    errors.push('Shift times must fall within the day.')
  else if (length <= 0) errors.push('Shift must end after it starts.')
  else if (length > settings.scheduling.maxShiftMinutes)
    errors.push(`Shifts can't be longer than ${settings.scheduling.maxShiftMinutes / 60} hours.`)

  if (shift.segments.length === 0) errors.push('Pick a position.')
  for (const s of shift.segments) {
    if (!(SHIFT_POSITIONS as readonly string[]).includes(s.position)) errors.push('Unknown position.')
    else if (args.positions && !args.positions.includes(s.position))
      errors.push(`${POSITION_LABEL[s.position as ShiftPosition]} isn’t part of this shop’s layout. Pick another position, or change it in Store settings → Shop layout.`)
    if (!Number.isInteger(s.minutes) || s.minutes <= 0) errors.push('Each position needs some time.')
  }
  const segTotal = shift.segments.reduce((a, s) => a + s.minutes, 0)
  if (shift.segments.length > 0 && length > 0 && segTotal !== length)
    errors.push('Position times must add up to the whole shift.')

  // Closed days are a hard rule. Going too far outside store hours is only a warning (storeHoursWarning).
  if (args.day.closed && args.day.kind !== 'sunday')
    errors.push(args.day.name ? `The store is closed that day (${args.day.name}).` : 'The store is closed that day.')

  for (const o of args.otherShifts) {
    if (o.id === args.ignoreShiftId || o.userId !== shift.userId) continue
    if (o.startsAt < args.endsAt && args.startsAt < o.endsAt) {
      errors.push('Overlaps another shift for this person.')
      break
    }
  }
  if (args.approvedTimeOff.some((t) => t.startDate <= shift.date && shift.date <= t.endDate))
    errors.push('This person has approved time off that day.')
  return errors
}

export function shiftMinutes(s: { segments: Segment[] }): number {
  return s.segments.reduce((a, x) => a + x.minutes, 0)
}

export function weeklyMinutes(shifts: { userId: number; segments: Segment[] }[]): Map<number, number> {
  const m = new Map<number, number>()
  for (const s of shifts) m.set(s.userId, (m.get(s.userId) ?? 0) + shiftMinutes(s))
  return m
}

/** Number of people covering each position on each date. */
export function coverage(shifts: { date: string; userId: number; segments: Segment[] }[]): Map<string, Record<string, number>> {
  const seen = new Map<string, Set<string>>()
  const out = new Map<string, Record<string, number>>()
  for (const s of shifts) {
    const row = out.get(s.date) ?? {}
    for (const seg of s.segments) {
      const key = `${s.date}|${seg.position}`
      const set = seen.get(key) ?? new Set()
      if (!set.has(String(s.userId))) {
        set.add(String(s.userId))
        row[seg.position] = (row[seg.position] ?? 0) + 1
      }
      seen.set(key, set)
    }
    out.set(s.date, row)
  }
  return out
}

/** Shifts of a person that fall on a time-off range (for conflict display and "approve & remove"). */
export function conflictingShifts<T extends { userId: number; date: string }>(
  req: { userId: number; startDate: string; endDate: string },
  shifts: T[],
): T[] {
  return shifts.filter((s) => s.userId === req.userId && s.date >= req.startDate && s.date <= req.endDate)
}

/** Paid time off is for Store Managers and above (Regional Managers, Admins) and everyone at Headquarters. Everyone else requests unpaid. */
export function canHavePaidTimeOff(p: { access: Access; role: Role | null }, atHq = false): boolean {
  return atHq || p.access !== 'crew' || p.role === 'manager'
}

export function validateTimeOff(r: { startDate: string; endDate: string; type: string }): string[] {
  const e: string[] = []
  if (!isValidDate(r.startDate) || !isValidDate(r.endDate)) return ['Pick valid dates.']
  if (r.endDate < r.startDate) e.push('End date must be on or after the start date.')
  if (daysBetween(r.startDate, r.endDate) > 60) e.push('Requests are limited to 60 days.')
  if (r.type !== 'paid' && r.type !== 'unpaid') e.push('Pick paid or unpaid.')
  return e
}

// ---------------------------------------------------------------------------
// Time clock
// ---------------------------------------------------------------------------

export type ClockState = 'out' | 'in' | 'break'

export interface PunchLike {
  id?: number
  type: PunchType
  at: number
  breakPaid?: boolean | null
}

export function clockState(punches: PunchLike[]): ClockState {
  const last = [...punches].sort((a, b) => a.at - b.at).at(-1)
  if (!last || last.type === 'clock_out') return 'out'
  if (last.type === 'break_start') return 'break'
  return 'in'
}

export function allowedActions(state: ClockState): PunchType[] {
  if (state === 'out') return ['clock_in']
  if (state === 'in') return ['break_start', 'clock_out']
  return ['break_end', 'clock_out']
}

export interface WorkSession {
  clockIn: number
  clockOut: number | null
  breaks: { start: number; end: number | null; paid: boolean }[]
  workedMinutes: number // excludes unpaid breaks
  unpaidBreakMinutes: number
  paidBreakMinutes: number
  open: boolean
  issues: string[]
}

const min = (ms: number) => ms / 60_000

/**
 * Turns a person's punches into work sessions. Open sessions are counted up to `now`.
 * Out-of-order or orphan punches are reported as issues rather than thrown away.
 */
export function buildSessions(punches: PunchLike[], now: number): { sessions: WorkSession[]; orphans: PunchLike[] } {
  const sorted = [...punches].sort((a, b) => a.at - b.at)
  const sessions: WorkSession[] = []
  const orphans: PunchLike[] = []
  let cur: WorkSession | null = null

  const close = (s: WorkSession, end: number | null) => {
    s.clockOut = end
    s.open = end == null
    const stop = end ?? now
    for (const b of s.breaks) {
      if (b.end == null) {
        if (end != null) b.end = end
        else continue
      }
    }
    let unpaid = 0
    let paid = 0
    for (const b of s.breaks) {
      const bm = min((b.end ?? stop) - b.start)
      if (b.paid) paid += bm
      else unpaid += bm
    }
    s.unpaidBreakMinutes = Math.round(unpaid)
    s.paidBreakMinutes = Math.round(paid)
    s.workedMinutes = Math.max(0, Math.round(min(stop - s.clockIn) - unpaid))
    sessions.push(s)
  }

  for (const p of sorted) {
    if (p.type === 'clock_in') {
      if (cur) {
        cur.issues.push('Clocked in again without clocking out')
        close(cur, null)
        cur.open = false
        cur.workedMinutes = 0
      }
      cur = { clockIn: p.at, clockOut: null, breaks: [], workedMinutes: 0, unpaidBreakMinutes: 0, paidBreakMinutes: 0, open: true, issues: [] }
    } else if (!cur) {
      orphans.push(p)
    } else if (p.type === 'break_start') {
      const openBreak = cur.breaks.find((b) => b.end == null)
      if (openBreak) cur.issues.push('Started a break while already on break')
      else cur.breaks.push({ start: p.at, end: null, paid: !!p.breakPaid })
    } else if (p.type === 'break_end') {
      const openBreak = cur.breaks.find((b) => b.end == null)
      if (openBreak) openBreak.end = p.at
      else cur.issues.push('Ended a break that never started')
    } else if (p.type === 'clock_out') {
      close(cur, p.at)
      cur = null
    }
  }
  if (cur) close(cur, null)
  return { sessions, orphans }
}

/** Open sessions older than the threshold, or any session with issues, need a manager. */
export function isMissedPunch(s: WorkSession, now: number, settings: Settings): boolean {
  if (s.issues.length > 0) return true
  if (!s.open) return false
  return now - s.clockIn > settings.timeclock.missedPunchAfterMinutes * 60_000
}

export function overtimeMinutes(weekMinutes: number, settings: Settings): number {
  return Math.max(0, weekMinutes - settings.scheduling.weeklyOvertimeMinutes)
}

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin)
}

// ---------------------------------------------------------------------------
// Reviews & raises
// ---------------------------------------------------------------------------

export interface GrowthDates {
  role: Role | null
  hireDate: string | null
  lastReviewDate: string | null
  lastRaiseDate: string | null
  gradeSince?: string | null // same role and wage since (hire, last raise or promotion)
}

export type DueState = 'overdue' | 'due' | null

export function dueState(next: string | null, today: string, soonDays: number): DueState {
  if (!next) return null
  if (next <= today) return 'overdue'
  if (daysBetween(today, next) <= soonDays) return 'due'
  return null
}

export function growthSchedule(p: GrowthDates, settings: Settings, today: string) {
  const r = settings.reviews
  const trainee = p.role === 'trainee'
  const reviewBase = p.lastReviewDate ?? p.hireDate
  // Raises are based on performance, not time: this is when the next raise check (a follow-up) comes due,
  // counted from when they started at their current role and wage.
  const raiseBase = [p.gradeSince, p.lastRaiseDate, p.hireDate].filter((d): d is string => !!d).sort().pop() ?? null
  const nextReview = reviewBase ? addDays(reviewBase, trainee ? r.traineeReviewDays : r.reviewDays) : null
  const nextRaise = raiseBase ? addDays(raiseBase, trainee ? r.traineeRaiseDays : r.raiseDays) : null
  return {
    nextReview,
    nextRaise,
    reviewDue: dueState(nextReview, today, r.dueSoonDays),
    raiseDue: dueState(nextRaise, today, r.dueSoonDays),
  }
}

export function percentChange(fromCents: number | null, toCents: number | null): number | null {
  if (fromCents == null || toCents == null || fromCents === 0) return null
  return Math.round(((toCents - fromCents) / fromCents) * 1000) / 10
}
