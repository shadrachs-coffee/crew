// Automatic follow-ups (decided Dec 10, 2026). Pure rules; the API job applies them.
import type { Role } from './constants'
import { addDays, daysBetween, fmtDate } from './dates'

export type FollowUpKind = 'manual' | 'new_hire_2w' | 'new_hire_1m' | 'trainee_checkin' | 'role_checkin' | 'late'

export const FOLLOW_UP_KIND_LABEL: Record<FollowUpKind, string> = {
  manual: 'Follow-up',
  new_hire_2w: 'New hire · 2 weeks',
  new_hire_1m: 'New hire · 1 month',
  trainee_checkin: 'Trainee · 2 weeks',
  role_checkin: '2-month check-in',
  late: 'Late clock-ins',
}

export interface FollowUpRules {
  newHire2wDays: number // 14
  newHire1mDays: number // 30
  traineeCheckinDays: number // 14: Trainees, repeating while they're a Trainee
  roleCheckinDays: number // 60: Animals, Shift Leaders, Assistant Managers, repeating
  roleCheckinRoles: Role[]
  lateCount: number // 4: "more than 3 times"
  lateWindowDays: number // 30
  lateDueDays: number // the late follow-up is due this many days after it's created
  lateGraceMinutes: number // 5: clocking in more than this after the scheduled start is late
}

export const DEFAULT_FOLLOW_UP_RULES: FollowUpRules = {
  newHire2wDays: 14,
  newHire1mDays: 30,
  traineeCheckinDays: 14,
  roleCheckinDays: 60,
  roleCheckinRoles: ['animal', 'shift_leader', 'assistant_manager'],
  lateCount: 4,
  lateWindowDays: 30,
  lateDueDays: 3,
  lateGraceMinutes: 5,
}

/** Minutes late, or 0 when on time (within the grace period). */
export function minutesLate(scheduledStartMs: number, clockInMs: number, graceMinutes: number): number {
  const late = Math.floor((clockInMs - scheduledStartMs) / 60_000)
  return late > graceMinutes ? late : 0
}

/** New team members (any role but Trainee or Manager) get a 2-week and a 1-month follow-up from their hire date. Trainees get the repeating trainee check-in instead. */
export function newHireFollowUps(person: { role: Role | null; hireDate: string | null }, today: string, r: FollowUpRules): { kind: FollowUpKind; dueDate: string; note: string }[] {
  if (!person.hireDate || person.role === 'manager' || person.role === 'trainee') return []
  // Only people still in their first month. People hired long ago aren't "new".
  if (daysBetween(person.hireDate, today) > r.newHire1mDays) return []
  return [
    { kind: 'new_hire_2w', dueDate: addDays(person.hireDate, r.newHire2wDays), note: 'Two-week check-in with a new team member.' },
    { kind: 'new_hire_1m', dueDate: addDays(person.hireDate, r.newHire1mDays), note: 'One-month check-in with a new team member.' },
  ]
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
