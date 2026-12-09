import type { Settings } from './constants'
import { addDays, daysBetween } from './dates'

type PayrollSettings = Settings['payroll']

export interface PayPeriod {
  payday: string // Friday the checks go out
  start: string // first day of work paid (Monday)
  end: string // last day of work paid (Sunday)
  weeks: string[] // Mondays of the weeks in the period
  deadlineDate: string // Tuesday timesheets are due
  deadlineMinutes: number // minutes after midnight, store time
}

const floorDiv = (a: number, b: number) => Math.floor(a / b)

/** The pay period paid on `payday`. */
export function periodForPayday(payday: string, s: PayrollSettings): PayPeriod {
  const end = addDays(payday, -s.periodEndsDaysBeforePayday)
  const start = addDays(end, -(s.periodDays - 1))
  const weeks: string[] = []
  for (let w = start; w <= end; w = addDays(w, 7)) weeks.push(w)
  return { payday, start, end, weeks, deadlineDate: addDays(payday, -s.deadlineDaysBeforePayday), deadlineMinutes: s.deadlineMinutes }
}

/** The pay period whose work days include `date`. */
export function periodContaining(date: string, s: PayrollSettings): PayPeriod {
  const anchor = periodForPayday(s.anchorPayday, s)
  const n = floorDiv(daysBetween(anchor.start, date), s.periodDays)
  return periodForPayday(addDays(s.anchorPayday, n * s.periodDays), s)
}

/** The most recent period whose work is over: the one being finalized, paid, or just paid. */
export function lastEndedPeriod(today: string, s: PayrollSettings): PayPeriod {
  const p = periodContaining(today, s)
  return p.end < today ? p : periodContaining(addDays(p.start, -1), s)
}

/** Is `date` a real payday on this schedule? */
export function isPayday(date: string, s: PayrollSettings): boolean {
  return ((daysBetween(s.anchorPayday, date) % s.periodDays) + s.periodDays) % s.periodDays === 0
}

export type DeadlinePhase = 'before' | 'reminder' | 'due_today' | 'past'

/** Where `today`/`minutes` (store time) sit relative to the period's deadline. Reminders run the day before and the morning of. */
export function deadlinePhase(p: PayPeriod, today: string, minutes: number, s: PayrollSettings): DeadlinePhase {
  if (today > p.deadlineDate || (today === p.deadlineDate && minutes >= p.deadlineMinutes)) return 'past'
  if (today === p.deadlineDate) return minutes >= s.reminderMinutes ? 'due_today' : 'reminder'
  if (today === addDays(p.deadlineDate, -1) && minutes >= s.reminderMinutes) return 'reminder'
  return 'before'
}

export interface PersonWeek {
  workedMinutes: number
  approved: boolean
  approvedAt: number | null
  needsFix: boolean // missing clock-out or stray punch
}

export interface LocationStatus {
  finalized: boolean
  finalizedAt: number | null // last approval, when everything is done
  people: number // with hours in the period
  unapproved: number // person-weeks with hours not yet approved
  needsFix: number // person-weeks with a missing clock-out
}

/**
 * A store is finalized when every person-week with hours is approved and nothing needs fixing.
 * Headquarters staff approve nothing themselves, so pass `requireApproval: false`: they're done when nothing is left open.
 */
export function locationStatus(people: PersonWeek[][], requireApproval = true): LocationStatus {
  const weeks = people.flat()
  const withHours = weeks.filter((w) => w.workedMinutes > 0 || w.needsFix)
  const unapproved = withHours.filter((w) => !w.approved).length
  const needsFix = weeks.filter((w) => w.needsFix).length
  const finalized = needsFix === 0 && (!requireApproval || unapproved === 0)
  const approvals = withHours.map((w) => w.approvedAt ?? 0)
  return {
    finalized,
    finalizedAt: finalized && requireApproval && approvals.length ? Math.max(...approvals) : null,
    people: people.filter((p) => p.some((w) => w.workedMinutes > 0)).length,
    unapproved,
    needsFix,
  }
}

/** Gross pay before deductions: regular hours at the wage, overtime at time and a half. Null without a wage. */
export function estimatedPay(totalMinutes: number, overtimeMinutes: number, wageCents: number | null): number | null {
  if (wageCents == null) return null
  return Math.round(((totalMinutes - overtimeMinutes) * wageCents + overtimeMinutes * wageCents * 1.5) / 60)
}
