// Automatic follow-ups (decided Dec 10, 2026). Pure rules; the API job applies them.
import type { Role } from './constants'
import { addDays, daysBetween, fmtDate, fmtDateLong } from './dates'

// new_hire_2w / new_hire_1m are no longer created (replaced by trainee_checkin, Dec 10, 2026); kept so older rows still display.
export type FollowUpKind = 'manual' | 'new_hire_2w' | 'new_hire_1m' | 'trainee_checkin' | 'role_checkin' | 'late' | 'raise_check'

export const FOLLOW_UP_KIND_LABEL: Record<FollowUpKind, string> = {
  manual: 'Follow-up',
  new_hire_2w: 'New hire · 2 weeks',
  new_hire_1m: 'New hire · 1 month',
  trainee_checkin: 'Trainee · 2 weeks',
  role_checkin: '2-month check-in',
  late: 'Late clock-ins',
  raise_check: 'Raise check',
}

export type RaiseDecision = 'wait' | 'recommended' | 'raised'

export interface FollowUpRules {
  traineeCheckinDays: number // 14: Trainees, repeating while they're a Trainee
  roleCheckinDays: number // 60: Animals, Shift Leaders, Assistant Managers, repeating
  roleCheckinRoles: Role[]
  lateCount: number // 4: "more than 3 times"
  lateWindowDays: number // 30
  lateDueDays: number // the late follow-up is due this many days after it's created
  lateGraceMinutes: number // 5: clocking in more than this after the scheduled start is late
  // Raise checks (decided Dec 10, 2026): raises are based on performance, not time. After settings.reviews
  // traineeRaiseDays / raiseDays at the same role and wage, the manager decides: recommend, or wait.
  raiseCheckAheadDays: number // created this many days before it's due
  raiseWaitChoices: number[] // the Wait options offered, in days
  raiseMaxWaitDays: number // the latest a Wait can push the next raise check
  raiseAfterDenialDays: number // a denied recommendation creates a new raise check this many days out
  raiseMergeDays: number // a Trainee or 2-month check-in due within this many days of a raise check is covered by it
  raiseWaitsFlag: number // this many Waits in a row shows on the shop report
  raiseRolloutWeeks: number // raise checks already long past due when this starts are spread over this many weeks
}

export const DEFAULT_FOLLOW_UP_RULES: FollowUpRules = {
  traineeCheckinDays: 14,
  roleCheckinDays: 60,
  roleCheckinRoles: ['animal', 'shift_leader', 'assistant_manager'],
  lateCount: 4,
  lateWindowDays: 30,
  lateDueDays: 3,
  lateGraceMinutes: 5,
  raiseCheckAheadDays: 14,
  raiseWaitChoices: [30, 60, 90],
  raiseMaxWaitDays: 180,
  raiseAfterDenialDays: 60,
  raiseMergeDays: 14,
  raiseWaitsFlag: 3,
  raiseRolloutWeeks: 4,
}

/** When someone started at their current role and wage: the latest of hire, last raise and last promotion. */
export function gradeSinceOf(dates: (string | null | undefined)[]): string | null {
  return dates.filter((d): d is string => !!d).sort().pop() ?? null
}

/**
 * Due date for a person's first raise check of a period: gradeSince + periodDays. When that's long past
 * (more than 2 weeks, e.g. when raise checks first start), it's spread over the next few weeks by person,
 * so a manager doesn't get them all on one day. Null when there's no start date.
 */
export function raiseCheckDue(gradeSince: string | null, periodDays: number, today: string, userId: number, r: FollowUpRules): string | null {
  if (!gradeSince) return null
  const due = addDays(gradeSince, periodDays)
  if (due >= today) return due
  if (daysBetween(due, today) <= 14) return today
  return addDays(today, 7 * (1 + (userId % Math.max(1, r.raiseRolloutWeeks))))
}

/** How many raise checks in a row ended in Wait (newest first), counting only those since gradeSince. */
export function waitStreak(checks: { decision: RaiseDecision | null; doneAt: number | null; createdAt: number }[], sinceMs: number): number {
  let n = 0
  for (const c of [...checks].filter((c) => c.doneAt != null && c.createdAt >= sinceMs).sort((a, b) => b.doneAt! - a.doneAt!)) {
    if (c.decision !== 'wait') break
    n++
  }
  return n
}

const months = (from: string, to: string) => {
  const d = daysBetween(from, to)
  return d < 60 ? `${d} days` : `${Math.round(d / 30.44)} months`
}

export function raiseCheckNote(gradeSince: string | null, today: string): string {
  return `${gradeSince ? `Same role and wage since ${fmtDateLong(gradeSince)} (${months(gradeSince, today)}). ` : ''}Raises are based on performance: recommend a raise or promotion, or wait and look again later.`
}

export function raiseWaitNote(waits: number, note: string): string {
  return `Waited ${waits === 1 ? 'once' : `${waits} times in a row`}. Last time: “${note}” Look again: recommend a raise or promotion, or wait.`
}

export function raiseDeniedNote(by: string, note: string): string {
  return `${by} denied the last recommendation: “${note}” Look again: recommend a raise or promotion, or wait.`
}

/** Validates a Wait: a note, and a date after today and no later than raiseMaxWaitDays out. */
export function validateWait(nextDate: string, note: string, today: string, r: FollowUpRules): string | null {
  if (!note.trim()) return 'Add a note: what needs to happen before a raise?'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate <= today) return 'Pick a date after today.'
  if (daysBetween(today, nextDate) > r.raiseMaxWaitDays) return `Pick a date within ${r.raiseMaxWaitDays} days.`
  return null
}

/** Minutes late, or 0 when on time (within the grace period). */
export function minutesLate(scheduledStartMs: number, clockInMs: number, graceMinutes: number): number {
  const late = Math.floor((clockInMs - scheduledStartMs) / 60_000)
  return late > graceMinutes ? late : 0
}

/**
 * Next 2-week check-in for a Trainee. Repeats: due traineeCheckinDays after the last one was done.
 * The first is due 2 weeks after hire (even if that's just passed, for anyone hired in the last 4 weeks).
 * Trainees hired longer ago with no check-ins yet start at the next 2-week mark from their hire date.
 */
export function nextTraineeCheckin(person: { role: Role | null; hireDate: string | null }, lastDone: string | null, today: string, r: FollowUpRules): string | null {
  if (person.role !== 'trainee') return null
  if (lastDone) return addDays(lastDone, r.traineeCheckinDays)
  const start = person.hireDate ?? today
  if (daysBetween(start, today) <= r.traineeCheckinDays * 2) return addDays(start, r.traineeCheckinDays)
  const passed = Math.max(0, daysBetween(start, today))
  return addDays(start, Math.max(1, Math.ceil(passed / r.traineeCheckinDays)) * r.traineeCheckinDays)
}

/**
 * Next 2-month check-in for Animals, Shift Leaders and Assistant Managers. Repeats: the next one is
 * due roleCheckinDays after the last one was done. The first is due roleCheckinDays after they
 * started (hire or last promotion), or in two weeks if that's already past.
 */
export function nextRoleCheckin(person: { role: Role | null; hireDate: string | null; lastRaiseDate: string | null }, lastDone: string | null, today: string, r: FollowUpRules): string | null {
  if (!person.role || !r.roleCheckinRoles.includes(person.role)) return null
  if (lastDone) return addDays(lastDone, r.roleCheckinDays)
  const start = [person.hireDate, person.lastRaiseDate].filter(Boolean).sort().pop() ?? today
  const due = addDays(start, r.roleCheckinDays)
  return due < today ? addDays(today, 14) : due
}

/**
 * "More than 3 late clock-ins in any 30 days": the first date on which the lateCount-th late clock-in
 * falls within lateWindowDays of the first, counting only lates after `since` (the last late follow-up),
 * so the same lates never trigger twice. Returns that date and the lates it covers.
 */
export function lateTrigger(lateDates: string[], since: string | null, r: FollowUpRules): { date: string; dates: string[] } | null {
  const d = lateDates.filter((x) => !since || x > since).sort()
  for (let i = 0; i + r.lateCount - 1 < d.length; i++) {
    const last = d[i + r.lateCount - 1]
    if (daysBetween(d[i], last) < r.lateWindowDays) return { date: last, dates: d.slice(i, i + r.lateCount) }
  }
  return null
}

export function lateFollowUpNote(dates: string[], windowDays: number): string {
  return `${dates.length} late clock-ins within ${windowDays} days: ${dates.map((x) => fmtDate(x, true)).join(', ')}. Talk about being on time.`
}
