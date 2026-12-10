// Manager admin time (docs/manager-admin-time.md): paid work a store manager does away from the shop, clocked in
// Crew from their own device. In-shop time still comes from Touchpoint. Shared by the API and the UI.
// Tested in test/adminTime.test.ts.
import type { Role } from './constants'
import { addDays, utcToZoned, zonedToUtc } from './dates'

/** Admin time can happen any day, Sunday included. */
export const ADMIN_DAYS = 7

export interface AdminTimeSettings {
  roles: Role[] // job titles that log admin time (open question 1: Assistant Managers?)
  overlapMinutes: number // overlap with in-shop (Touchpoint) time beyond this is flagged
  countsTowardOvertime: boolean // approved admin time is added to in-shop hours before the 40-hour check
}

export const DEFAULT_ADMIN_TIME: AdminTimeSettings = { roles: ['manager'], overlapMinutes: 5, countsTowardOvertime: true }

export interface EntryLike {
  id?: number
  date: string
  inAt: number
  outAt: number | null
}

export const entryEnd = (e: EntryLike, now: number) => e.outAt ?? Math.max(now, e.inAt)
export const entryMinutes = (e: EntryLike, now: number) => Math.max(0, Math.round((entryEnd(e, now) - e.inAt) / 60_000))

/** Minutes of [from, to) that overlap any of the spans. */
export function overlapMinutes(from: number, to: number, spans: { from: number; to: number }[]): number {
  let ms = 0
  for (const s of spans) ms += Math.max(0, Math.min(to, s.to) - Math.max(from, s.from))
  return Math.round(ms / 60_000)
}

/** Why an entry can't be saved, or null. `others` are the person's other entries (not deleted). */
export function validateEntry(e: EntryLike & { note: string }, others: EntryLike[], ctx: { today: string; now: number; tz: string }): string | null {
  if (!e.note.trim()) return 'Say what you worked on.'
  if (e.date > ctx.today) return "You can't add time for a future day."
  if (utcToZoned(e.inAt, ctx.tz).date !== e.date) return 'The clock-in must be on that day.'
  if (e.inAt > ctx.now + 60_000) return "The clock-in can't be later than now."
  if (e.outAt == null) {
    if (e.date !== ctx.today) return 'Add the time you finished. Only today can be left open.'
    if (others.some((o) => o.id !== e.id && o.outAt == null)) return "You're already clocked in."
  } else {
    if (e.outAt <= e.inAt) return 'The clock-out must be after the clock-in.'
    if (e.outAt > ctx.now + 60_000) return "The clock-out can't be later than now."
    if (e.outAt > zonedToUtc(addDays(e.date, 1), 0, ctx.tz)) return 'The clock-out must be on the same day (by midnight).'
  }
  const end = entryEnd(e, ctx.now)
  if (others.some((o) => o.id !== e.id && e.inAt < entryEnd(o, ctx.now) && o.inAt < end)) return 'That overlaps other admin time you have.'
  return null
}

/** Entered more than a day after it happened: the "Added Dec 10" tag. */
export function addedLater(e: { date: string; live: boolean; createdAt: number }, tz: string): boolean {
  return !e.live && utcToZoned(e.createdAt, tz).date > addDays(e.date, 1)
}

export type WeekStatus = 'none' | 'open' | 'this_week' | 'waiting' | 'approved'

export const WEEK_STATUS_LABEL: Record<WeekStatus, string> = {
  none: 'No admin time',
  open: 'Still clocked in',
  this_week: 'This week · approve after it ends',
  waiting: 'Waiting for regional manager',
  approved: 'Approved',
}

/** A week can be approved once it has ended (after Sunday) and nothing is still open. */
export function weekStatus(w: { entries: number; open: boolean; approved: boolean; weekStart: string; today: string }): WeekStatus {
  if (w.approved) return 'approved'
  if (w.entries === 0) return 'none'
  if (w.open) return 'open'
  if (w.today <= addDays(w.weekStart, 6)) return 'this_week'
  return 'waiting'
}
