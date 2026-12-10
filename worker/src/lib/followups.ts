// Late clock-in checks and automatic follow-ups (decided Dec 10, 2026; rules in shared/followups.ts).
import { and, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm'
import * as schema from '../db/schema'
import { loadSettings, type DB } from './core'
import { lateFollowUpNote, lateTrigger, minutesLate, newHireFollowUps, nextRoleCheckin, nextTraineeCheckin, type FollowUpKind } from '../../../shared/followups'
import { addDays, mondayOf, todayIn, utcToZoned, zonedToUtc } from '../../../shared/dates'

/**
 * Flags late clock-ins on published shifts between two local dates. Any clock-in Crew has counts
 * (Touchpoint imports, plus older tablet punches). Each person, day and shift start is flagged once.
 */
export async function checkLateClockIns(db: DB, storeId: number, from: string, to: string) {
  const settings = await loadSettings(db)
  const store = await db.query.stores.findFirst({ where: eq(schema.stores.id, storeId) })
  if (!store) return 0
  const weeks = await db
    .select()
    .from(schema.weeks)
    .where(and(eq(schema.weeks.storeId, storeId), eq(schema.weeks.status, 'published'), gte(schema.weeks.weekStart, mondayOf(from)), lte(schema.weeks.weekStart, to)))
  const published = new Set(weeks.map((w) => w.weekStart))
  const shifts = (await db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, from), lte(schema.shifts.date, to)))).filter((s) => published.has(mondayOf(s.date)))
  if (!shifts.length) return 0
  const startMs = zonedToUtc(from, 0, store.timezone) - 3 * 3_600_000
  const endMs = zonedToUtc(addDays(to, 1), 0, store.timezone) + 6 * 3_600_000
  const ins = await db
    .select()
    .from(schema.punches)
    .where(and(eq(schema.punches.type, 'clock_in'), isNull(schema.punches.deletedAt), inArray(schema.punches.userId, [...new Set(shifts.map((s) => s.userId))]), gte(schema.punches.at, startMs), lte(schema.punches.at, endMs)))
  const grace = settings.followUps.lateGraceMinutes
  const rows: (typeof schema.attendanceFlags.$inferInsert)[] = []
  for (const s of shifts) {
    // The clock-in for this shift: the first one from 2 hours before to 4 hours after the start.
    const first = ins
      .filter((p) => p.userId === s.userId && p.at >= s.startsAt - 2 * 3_600_000 && p.at <= s.startsAt + 4 * 3_600_000)
      .sort((a, b) => a.at - b.at)[0]
    if (!first) continue
    const late = minutesLate(s.startsAt, first.at, grace)
    if (late > 0) rows.push({ storeId, userId: s.userId, date: s.date, kind: 'late', scheduledAt: s.startsAt, clockInAt: first.at, minutesLate: late, createdAt: Date.now() })
  }
  // Re-checking replaces flags nobody has reviewed yet, so a corrected import corrects them too.
  await db.delete(schema.attendanceFlags).where(and(eq(schema.attendanceFlags.storeId, storeId), eq(schema.attendanceFlags.status, 'open'), gte(schema.attendanceFlags.date, from), lte(schema.attendanceFlags.date, to)))
  for (const r of rows) await db.insert(schema.attendanceFlags).values(r).onConflictDoNothing()
  return rows.length
}

/**
 * Creates any automatic follow-ups that are due to exist for the given stores:
 *  - new team members: 2 weeks and 1 month after their hire date
 *  - Trainees: every 2 weeks
 *  - Animals, Shift Leaders, Assistant Managers: every 2 months
 *  - anyone with more than 3 late clock-ins in 30 days
 * Safe to run any number of times; it never creates the same follow-up twice.
 */
export async function syncAutoFollowUps(db: DB, storeIds?: number[]) {
  const settings = await loadSettings(db)
  const r = settings.followUps
  const stores = (await db.select().from(schema.stores).where(and(eq(schema.stores.kind, 'store'), eq(schema.stores.active, true)))).filter((s) => !storeIds || storeIds.includes(s.id))
  if (!stores.length) return 0
  const ids = stores.map((s) => s.id)
  const people = await db
    .select()
    .from(schema.users)
    .where(and(inArray(schema.users.storeId, ids), eq(schema.users.active, true), ne(schema.users.access, 'admin')))
  if (!people.length) return 0
  const existing = await db
    .select()
    .from(schema.followUps)
    .where(and(inArray(schema.followUps.storeId, ids), ne(schema.followUps.kind, 'manual')))
    .orderBy(desc(schema.followUps.createdAt))
  const tz = new Map(stores.map((s) => [s.id, s.timezone]))
  const earliest = addDays(todayIn(stores[0].timezone), -(r.lateWindowDays * 2))
  const lates = await db
    .select({ userId: schema.attendanceFlags.userId, date: schema.attendanceFlags.date })
    .from(schema.attendanceFlags)
    .where(and(inArray(schema.attendanceFlags.storeId, ids), gte(schema.attendanceFlags.date, earliest), ne(schema.attendanceFlags.status, 'disregarded')))

  const now = Date.now()
  const add: (typeof schema.followUps.$inferInsert)[] = []
  for (const p of people) {
    const today = todayIn(tz.get(p.storeId!) ?? 'America/Chicago')
    const mine = existing.filter((f) => f.userId === p.id)
    const has = (k: FollowUpKind) => mine.some((f) => f.kind === k)
    const base = { userId: p.id, storeId: p.storeId!, createdBy: null, createdAt: now }

    for (const f of newHireFollowUps(p, today, r)) if (!has(f.kind)) add.push({ ...base, kind: f.kind, note: f.note, dueDate: f.dueDate })

    const lastDoneDate = (fs: typeof mine) => {
      const d = fs.find((f) => f.doneAt != null)
      return d ? utcToZoned(d.doneAt!, tz.get(p.storeId!)!).date : null
    }
    const trainee = mine.filter((f) => f.kind === 'trainee_checkin')
    if (!trainee.some((f) => f.doneAt == null)) {
      const due = nextTraineeCheckin(p, lastDoneDate(trainee), today, r)
      if (due) add.push({ ...base, kind: 'trainee_checkin', note: 'Two-week Trainee check-in: training progress, positions learned, questions.', dueDate: due })
    }

    const checkins = mine.filter((f) => f.kind === 'role_checkin')
    if (!checkins.some((f) => f.doneAt == null)) {
      const lastDone = checkins.find((f) => f.doneAt != null)
      const due = nextRoleCheckin(p, lastDone ? utcToZoned(lastDone.doneAt!, tz.get(p.storeId!)!).date : null, today, r)
      if (due) add.push({ ...base, kind: 'role_checkin', note: 'Two-month check-in: how they are growing in their role.', dueDate: due })
    }

    const since = mine.filter((f) => f.kind === 'late').map((f) => f.triggerDate ?? '')[0] ?? null
    const hit = lateTrigger(
      lates.filter((l) => l.userId === p.id).map((l) => l.date),
      since,
      r,
    )
    if (hit) {
      const due = addDays(hit.date, r.lateDueDays)
      add.push({ ...base, kind: 'late', note: lateFollowUpNote(hit.dates, r.lateWindowDays), dueDate: due < today ? today : due, triggerDate: hit.date })
    }
  }
  for (const f of add) await db.insert(schema.followUps).values(f)
  return add.length
}

/** Daily: make sure every store's automatic follow-ups exist. */
export async function followUpJob(db: DB) {
  await syncAutoFollowUps(db)
}
