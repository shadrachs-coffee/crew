import { addDays, fmtDate, fmtMinutesOfDay, mondayOf, zonedToUtc } from './dates'

// Schedule publishing deadline (docs/schedule-deadlines.md).
// Decided by Dustin, Dec 10, 2026: every store publishes each week by Saturday 7 PM, 9 days before it starts,
// so two weeks are always out. Late weeks are logged and reported (no text to the regional). Publishing is never blocked.

export interface DeadlineSettings {
  publishDaysBefore: number // 9: the Saturday 9 days before the week's Monday
  publishDeadlineMinutes: number // 19 * 60 = 7:00 PM store time
}

/** Gaps between schedule edits longer than this don't count as build time. */
export const BUILD_GAP_MINUTES = 10
/** The manager gets a reminder text this long before the deadline if the week isn't published. */
export const REMINDER_HOURS = 24
/** The banner turns strong (red border) this long before the deadline. */
export const URGENT_HOURS = 48
/** A missed deadline is logged as late only if it passed within this many days (so turning the feature on doesn't log old weeks). */
export const LATE_LOOKBACK_DAYS = 7

export interface Deadline {
  week: string // Monday
  date: string // store-local date the week is due
  minutes: number // store-local time it is due
  at: number // UTC ms
}

export function publishDeadline(weekStart: string, s: DeadlineSettings, tz: string): Deadline {
  const week = mondayOf(weekStart)
  const date = addDays(week, -s.publishDaysBefore)
  return { week, date, minutes: s.publishDeadlineMinutes, at: zonedToUtc(date, s.publishDeadlineMinutes, tz) }
}

/** "Sat, Dec 12 at 7pm" */
export function deadlineText(d: Pick<Deadline, 'date' | 'minutes'>): string {
  return `${fmtDate(d.date, true)} at ${fmtMinutesOfDay(d.minutes)}`
}

/** "3 days 4 hr", "5 hr 20 min", "12 min" */
export function timeLeftText(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000))
  const days = Math.floor(min / 1440)
  const hr = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (days) return `${days} day${days === 1 ? '' : 's'}${hr ? ` ${hr} hr` : ''}`
  if (hr) return `${hr} hr${m ? ` ${m} min` : ''}`
  return `${m} min`
}

/** The standard, as shown on the banners. */
export function standardText(s: DeadlineSettings): string {
  const weeks = Math.max(1, Math.round((s.publishDaysBefore + 5) / 7))
  return `Standard: ${weeks} week${weeks === 1 ? '' : 's'} published ahead, each new week by ${dowOf(s.publishDaysBefore)} at ${fmtMinutesOfDay(s.publishDeadlineMinutes)}.`
}

const dowOf = (daysBefore: number) => ['Monday', 'Sunday', 'Saturday', 'Friday', 'Thursday', 'Wednesday', 'Tuesday'][((daysBefore % 7) + 7) % 7]

export interface WeekPublishState {
  week: string
  firstPublishedAt: number | null
}

export interface DeadlineStatus {
  overdue: Deadline[] // not yet published and past due (this week and later)
  next: (Deadline & { msLeft: number; urgent: boolean }) | null // the earliest week not yet due and not published
}

/**
 * Overdue weeks and the next one due, for one store.
 * Looks at the current week through `weeksAhead` weeks out. A week counts as published once it has ever been published.
 */
export function deadlineStatus(weeks: WeekPublishState[], now: number, today: string, s: DeadlineSettings, tz: string, weeksAhead: number): DeadlineStatus {
  const published = new Set(weeks.filter((w) => w.firstPublishedAt != null).map((w) => w.week))
  const first = mondayOf(today)
  const overdue: Deadline[] = []
  let next: DeadlineStatus['next'] = null
  for (let i = 0; i < weeksAhead; i++) {
    const d = publishDeadline(addDays(first, i * 7), s, tz)
    if (published.has(d.week)) continue
    if (d.at < now) overdue.push(d)
    else if (!next) next = { ...d, msLeft: d.at - now, urgent: d.at - now <= URGENT_HOURS * 3_600_000 }
  }
  return { overdue, next }
}

/** On time when first published at or before the deadline. Null when never published. */
export function publishedOnTime(firstPublishedAt: number | null, deadline: Deadline): boolean | null {
  return firstPublishedAt == null ? null : firstPublishedAt <= deadline.at
}

/**
 * Minutes to add to a week's build time for an edit at `now`: the time since the last edit when that was
 * within BUILD_GAP_MINUTES (rounded up to a whole minute), otherwise 1 minute for the edit itself.
 */
export function buildMinutesFor(lastEditAt: number | null, now: number): number {
  if (lastEditAt == null || now < lastEditAt) return 1
  const gap = now - lastEditAt
  return gap <= BUILD_GAP_MINUTES * 60_000 ? Math.max(1, Math.ceil(gap / 60_000)) : 1
}

export type NoticeKind = 'reminder' | 'late'

/** Which notice (if any) is due for an unpublished week at `now`. */
export function noticeDue(d: Deadline, now: number): NoticeKind | null {
  if (now >= d.at) return now - d.at <= LATE_LOOKBACK_DAYS * 86_400_000 ? 'late' : null
  return d.at - now <= REMINDER_HOURS * 3_600_000 ? 'reminder' : null
}
