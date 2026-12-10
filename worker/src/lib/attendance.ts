// Attendance checks after each Touchpoint timecard import (docs/attendance.md; rules in shared/attendance.ts).
import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { loadSettings, type DB } from './core'
import { calendarDays } from '../routes/calendar'
import { findFlags, reconcileFlags } from '../../../shared/attendance'
import { addDays, mondayOf, utcToZoned, zonedToUtc } from '../../../shared/dates'

/**
 * Flags late clock-ins and no clock-ins on published shifts between two local dates. Re-checking the same days
 * (a re-import) keeps flags that still apply, so when each was found and how long it has waited stay true;
 * open flags that no longer apply are removed; reviewed ones are never touched.
 */
export async function checkAttendance(db: DB, storeId: number, from: string, to: string, now = Date.now()) {
  const settings = await loadSettings(db)
  const store = await db.query.stores.findFirst({ where: eq(schema.stores.id, storeId) })
  if (!store) return { late: 0, noShow: 0, added: 0 }
  const tz = store.timezone
  const weeks = await db
    .select()
    .from(schema.weeks)
    .where(and(eq(schema.weeks.storeId, storeId), eq(schema.weeks.status, 'published'), gte(schema.weeks.weekStart, mondayOf(from)), lte(schema.weeks.weekStart, to)))
  const published = new Set(weeks.map((w) => w.weekStart))
  const startMs = zonedToUtc(from, 0, tz) - 3 * 3_600_000
  const endMs = zonedToUtc(addDays(to, 1), 0, tz) + 6 * 3_600_000
  const dates: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d)
  const [allShifts, clockIns, timeOff, existing, days] = await Promise.all([
    db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, from), lte(schema.shifts.date, to))),
    db
      .select({ userId: schema.punches.userId, at: schema.punches.at, source: schema.punches.source, deletedAt: schema.punches.deletedAt })
      .from(schema.punches)
      .where(and(eq(schema.punches.storeId, storeId), eq(schema.punches.type, 'clock_in'), gte(schema.punches.at, startMs), lte(schema.punches.at, endMs))),
    db.select().from(schema.timeOff).where(and(eq(schema.timeOff.storeId, storeId), eq(schema.timeOff.status, 'approved'), lte(schema.timeOff.startDate, to), gte(schema.timeOff.endDate, from))),
    db.select().from(schema.attendanceFlags).where(and(eq(schema.attendanceFlags.storeId, storeId), gte(schema.attendanceFlags.date, from), lte(schema.attendanceFlags.date, to))),
    calendarDays(db, storeId, dates),
  ])
  const ins = clockIns.filter((p) => p.deletedAt == null)
  const shifts = allShifts.filter((s) => published.has(mondayOf(s.date)))
  const off = new Set<string>()
  for (const t of timeOff) for (let d = t.startDate; d <= t.endDate; d = addDays(d, 1)) off.add(`${t.userId}:${d}`)
  const found = findFlags(shifts, ins, {
    grace: settings.followUps.lateGraceMinutes,
    now,
    closedDates: new Set(dates.filter((d) => days[d]?.closed)),
    timeOff: off,
    // A no clock-in needs Touchpoint timecards for that day, so a missing import doesn't flag everyone.
    importedDates: new Set(ins.filter((p) => p.source === 'touchpoint').map((p) => utcToZoned(p.at, tz).date)),
  })
  const r = reconcileFlags(existing, found)
  const stmts = [
    ...(r.remove.length ? [db.delete(schema.attendanceFlags).where(inArray(schema.attendanceFlags.id, r.remove))] : []),
    ...r.update.map((u) => db.update(schema.attendanceFlags).set({ kind: u.kind, clockInAt: u.clockInAt, minutesLate: u.minutesLate, shiftId: u.shiftId }).where(eq(schema.attendanceFlags.id, u.id))),
    ...r.insert.map((f) => db.insert(schema.attendanceFlags).values({ storeId, ...f, status: 'open', createdAt: now }).onConflictDoNothing()),
  ]
  if (stmts.length) await db.batch(stmts as unknown as Parameters<typeof db.batch>[0])
  return { late: found.filter((f) => f.kind === 'late').length, noShow: found.filter((f) => f.kind === 'no_show').length, added: r.insert.length }
}
