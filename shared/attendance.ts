// Attendance: late clock-ins and no clock-ins against published shifts (docs/attendance.md).
// Decided by Dustin, Dec 10, 2026: grace period 5 minutes (settings.followUps.lateGraceMinutes); no text for a
// no clock-in; crew don't see their own record in v1; early clock-outs and late returns from break aren't flagged
// yet; records are kept for good and the page shows 90 days.
import { fmtDate, fmtTimeIn } from './dates'
import { minutesLate } from './followups'

export type FlagKind = 'late' | 'no_show'
export type FlagStatus = 'open' | 'logged' | 'disregarded'
export type LogKind = FlagKind | 'note'
export type DisregardReason = 'approved_later' | 'swap' | 'clock_problem' | 'verified' | 'other'

export const FLAG_KIND_LABEL: Record<FlagKind, string> = { late: 'Late', no_show: 'No clock-in' }
export const LOG_KIND_LABEL: Record<LogKind, string> = { late: 'Late', no_show: 'No clock-in', note: 'Note' }
export const DISREGARD_REASONS: DisregardReason[] = ['approved_later', 'swap', 'clock_problem', 'verified', 'other']
export const DISREGARD_LABEL: Record<DisregardReason, string> = {
  approved_later: 'Manager approved a later start',
  swap: 'Shift swap or change not in the schedule',
  clock_problem: 'Clock problem',
  verified: 'Forgot to clock in, verified on time',
  other: 'Other',
}

/** A clock-in counts for a shift from 2 hours before to 4 hours after its start. */
export const CLOCK_IN_BEFORE_MS = 2 * 3_600_000
export const CLOCK_IN_AFTER_MS = 4 * 3_600_000
export const RECORD_DAYS = 90

export interface FlagShift {
  id: number
  userId: number
  date: string
  startsAt: number
}

export interface FoundFlag {
  userId: number
  shiftId: number
  date: string
  kind: FlagKind
  scheduledAt: number
  clockInAt: number | null
  minutesLate: number
}

/**
 * Checks published shifts against clock-ins.
 *  - Late: the first clock-in in the window is more than `grace` minutes after the start.
 *  - No clock-in: none in the window, the shift started more than `grace` minutes ago, and the day has
 *    Touchpoint timecards for the store (so a missing import doesn't flag everyone).
 * Days the store was closed and days the person has approved time off are skipped.
 */
export function findFlags(
  shifts: FlagShift[],
  clockIns: { userId: number; at: number }[],
  o: { grace: number; now: number; closedDates: Set<string>; timeOff: Set<string>; importedDates: Set<string> },
): FoundFlag[] {
  const out: FoundFlag[] = []
  for (const s of shifts) {
    if (o.closedDates.has(s.date) || o.timeOff.has(`${s.userId}:${s.date}`)) continue
    const first = clockIns
      .filter((p) => p.userId === s.userId && p.at >= s.startsAt - CLOCK_IN_BEFORE_MS && p.at <= s.startsAt + CLOCK_IN_AFTER_MS)
      .sort((a, b) => a.at - b.at)[0]
    if (first) {
      const late = minutesLate(s.startsAt, first.at, o.grace)
      if (late > 0) out.push({ userId: s.userId, shiftId: s.id, date: s.date, kind: 'late', scheduledAt: s.startsAt, clockInAt: first.at, minutesLate: late })
    } else if (o.importedDates.has(s.date) && o.now > s.startsAt + o.grace * 60_000) {
      out.push({ userId: s.userId, shiftId: s.id, date: s.date, kind: 'no_show', scheduledAt: s.startsAt, clockInAt: null, minutesLate: 0 })
    }
  }
  return out
}

/** The log entry written when a flag is logged (editable before saving). */
export function logText(f: { kind: FlagKind; date: string; scheduledAt: number; clockInAt: number | null; minutesLate: number }, tz: string): string {
  const day = fmtDate(f.date, true)
  if (f.kind === 'no_show') return `No clock-in on ${day} (scheduled ${fmtTimeIn(f.scheduledAt, tz)}).`
  return `Clocked in ${f.minutesLate} min late on ${day} (scheduled ${fmtTimeIn(f.scheduledAt, tz)}, clocked in ${fmtTimeIn(f.clockInAt!, tz)}).`
}

export function validateDisregard(reason: string, note: string): string | null {
  if (!DISREGARD_REASONS.includes(reason as DisregardReason)) return 'Pick a reason.'
  if (note.trim().length < 5) return 'Explain why (at least 5 characters).'
  return null
}

/** Reconciles a re-check with the flags already stored for the same days. */
export function reconcileFlags<T extends { id: number; userId: number; date: string; scheduledAt: number; status: FlagStatus; kind: FlagKind; clockInAt: number | null; minutesLate: number }>(existing: T[], found: FoundFlag[]) {
  const key = (x: { userId: number; date: string; scheduledAt: number }) => `${x.userId}:${x.date}:${x.scheduledAt}`
  const have = new Map(existing.map((e) => [key(e), e]))
  const seen = new Set(found.map(key))
  return {
    // New problems.
    insert: found.filter((f) => !have.has(key(f))),
    // Open flags whose details changed (a corrected clock-in): kept, so "found at" and review times stay.
    update: found.flatMap((f) => {
      const e = have.get(key(f))
      return e && e.status === 'open' && (e.kind !== f.kind || e.clockInAt !== f.clockInAt || e.minutesLate !== f.minutesLate) ? [{ id: e.id, ...f }] : []
    }),
    // Open flags that no longer apply (the import now shows an on-time clock-in). Reviewed ones are kept.
    remove: existing.filter((e) => e.status === 'open' && !seen.has(key(e))).map((e) => e.id),
  }
}
