// Automatic follow-ups (late clock-in flags are found in lib/attendance.ts) (decided Dec 10, 2026; rules in shared/followups.ts).
import { and, desc, eq, gte, inArray, isNull, ne } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, loadSettings, type DB } from './core'
import { gradeSinceOf, lateFollowUpNote, lateTrigger, nextRoleCheckin, nextTraineeCheckin, raiseCheckDue, raiseCheckNote, raiseDeniedNote, raiseWaitNote, waitStreak, type RaiseDecision } from '../../../shared/followups'
import { addDays, daysBetween, fmtDate, todayIn, utcToZoned, zonedToUtc } from '../../../shared/dates'

/**
 * Creates any automatic follow-ups that are due to exist for the given stores:
 *  - Trainees: every 2 weeks
 *  - Animals, Shift Leaders, Assistant Managers: every 2 months
 *  - anyone with more than 3 late clock-ins in 30 days
 *  - raise checks: after a set time at the same role and wage, the manager decides to recommend or wait
 *    (store managers' raise checks go to their regional manager)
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
    .where(and(inArray(schema.users.storeId, ids), eq(schema.users.active, true), inArray(schema.users.access, ['crew', 'manager'])))
  if (!people.length) return 0
  const existing = await db
    .select()
    .from(schema.followUps)
    .where(and(inArray(schema.followUps.storeId, ids), ne(schema.followUps.kind, 'manual')))
    .orderBy(desc(schema.followUps.createdAt))
  const pendingRaises = new Set(
    (await db.select({ userId: schema.raiseRequests.userId }).from(schema.raiseRequests).where(and(inArray(schema.raiseRequests.storeId, ids), inArray(schema.raiseRequests.status, ['pending', 'awaiting_admin'])))).map((x) => x.userId),
  )
  const tz = new Map(stores.map((s) => [s.id, s.timezone]))
  const earliest = addDays(todayIn(stores[0].timezone), -(r.lateWindowDays * 2))
  const lates = await db
    .select({ userId: schema.attendanceFlags.userId, date: schema.attendanceFlags.date })
    .from(schema.attendanceFlags)
    .where(and(inArray(schema.attendanceFlags.storeId, ids), gte(schema.attendanceFlags.date, earliest), ne(schema.attendanceFlags.status, 'disregarded'), eq(schema.attendanceFlags.kind, 'late')))

  const now = Date.now()
  const add: (typeof schema.followUps.$inferInsert)[] = []
  const covered: number[] = [] // check-ins folded into a raise check
  for (const p of people) {
    const today = todayIn(tz.get(p.storeId!) ?? 'America/Chicago')
    const mine = existing.filter((f) => f.userId === p.id)
    const base = { userId: p.id, storeId: p.storeId!, createdBy: null, createdAt: now }


    const zone = tz.get(p.storeId!)!
    const doneDate = (f: (typeof mine)[number]) => utcToZoned(f.doneAt!, zone).date

    // Raise check first, so a check-in that falls close to it can be folded in.
    const raiseChecks = mine.filter((f) => f.kind === 'raise_check')
    let raiseDue = raiseChecks.find((f) => f.doneAt == null)?.dueDate ?? null
    if (!raiseDue && p.role && !pendingRaises.has(p.id)) {
      const since = gradeSinceOf([p.gradeSince, p.hireDate, p.lastRaiseDate])
      const sinceMs = since ? zonedToUtc(since, 0, zone) : 0
      // Once a raise check in this period is decided, the decision creates what comes next (Wait → a new raise
      // check; recommended → the regional decides; denied → a new raise check). Only the first is created here.
      if (!raiseChecks.some((f) => f.createdAt >= sinceMs)) {
        const period = p.role === 'trainee' ? settings.reviews.traineeRaiseDays : settings.reviews.raiseDays
        const due = raiseCheckDue(since, period, today, p.id, r)
        // Created once it's close; ones already past due (when raise checks start) are created now, spread out.
        if (due && since && addDays(since, period) <= addDays(today, r.raiseCheckAheadDays)) {
          add.push({ ...base, kind: 'raise_check', audience: p.access === 'manager' ? 'regional' : 'manager', note: raiseCheckNote(since, today), dueDate: due })
          raiseDue = due
        }
      }
    }
    const near = (d: string) => raiseDue != null && Math.abs(daysBetween(d, raiseDue)) <= r.raiseMergeDays
    const lastDone = (kinds: string[]) => {
      const d = mine.find((f) => f.doneAt != null && kinds.includes(f.kind))
      return d ? doneDate(d) : null
    }

    for (const kind of ['trainee_checkin', 'role_checkin'] as const) {
      const fs = mine.filter((f) => f.kind === kind)
      const openOne = fs.find((f) => f.doneAt == null)
      if (openOne) {
        if (near(openOne.dueDate)) covered.push(openOne.id)
        continue
      }
      // A finished raise check counts as a check-in for timing the next one.
      const last = lastDone([kind, 'raise_check'])
      const due = kind === 'trainee_checkin' ? nextTraineeCheckin(p, last, today, r) : nextRoleCheckin(p, last, today, r)
      if (!due || near(due)) continue
      add.push({
        ...base,
        kind,
        note: kind === 'trainee_checkin' ? 'Two-week Trainee check-in: training progress, positions learned, questions.' : 'Two-month check-in: how they are growing in their role.',
        dueDate: due,
      })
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
  if (covered.length) await db.update(schema.followUps).set({ doneAt: now, outcome: 'Covered by the raise check.' }).where(inArray(schema.followUps.id, covered))
  return add.length
}

/** Daily: make sure every store's automatic follow-ups exist. */
export async function followUpJob(db: DB) {
  await syncAutoFollowUps(db)
}

// ---------------------------------------------------------------------------
// Raise checks: closing them (decided Dec 10, 2026)
// ---------------------------------------------------------------------------

type Person = typeof schema.users.$inferSelect

/** Closes a person's open raise check when a raise or promotion is recommended or made. */
export async function closeRaiseCheck(db: DB, person: Person, actor: { id: number }, decision: Exclude<RaiseDecision, 'wait'>, outcome: string, raiseRequestId: number | null = null) {
  const open = await db.query.followUps.findFirst({ where: and(eq(schema.followUps.userId, person.id), eq(schema.followUps.kind, 'raise_check'), isNull(schema.followUps.doneAt)) })
  if (!open) return null
  await db.update(schema.followUps).set({ doneAt: Date.now(), doneBy: actor.id, decision, outcome, raiseRequestId }).where(eq(schema.followUps.id, open.id))
  return open.id
}

/** Wait: closes the raise check and creates the next one on the date the manager picked. */
export async function waitOnRaiseCheck(db: DB, f: typeof schema.followUps.$inferSelect, person: Person, actor: { id: number }, nextDate: string, note: string) {
  const now = Date.now()
  const store = await db.query.stores.findFirst({ where: eq(schema.stores.id, f.storeId) })
  const zone = store?.timezone ?? 'America/Chicago'
  const since = gradeSinceOf([person.gradeSince, person.hireDate, person.lastRaiseDate])
  const earlier = await db
    .select({ decision: schema.followUps.decision, doneAt: schema.followUps.doneAt, createdAt: schema.followUps.createdAt })
    .from(schema.followUps)
    .where(and(eq(schema.followUps.userId, person.id), eq(schema.followUps.kind, 'raise_check')))
  const waits = waitStreak(earlier, since ? zonedToUtc(since, 0, zone) : 0) + 1
  await db.update(schema.followUps).set({ doneAt: now, doneBy: actor.id, decision: 'wait', outcome: `Wait until ${fmtDate(nextDate)}: ${note}` }).where(eq(schema.followUps.id, f.id))
  const [next] = await db
    .insert(schema.followUps)
    .values({ userId: person.id, storeId: f.storeId, kind: 'raise_check', audience: f.audience, note: raiseWaitNote(waits, note), dueDate: nextDate, createdBy: actor.id, createdAt: now })
    .returning()
  await audit(db, actor, { action: 'raise_wait', entity: 'user', entityId: person.id, storeId: f.storeId, before: { followUpId: f.id }, after: { nextRaiseCheck: nextDate, followUpId: next.id, waitsInARow: waits }, reason: note })
  return { next, waits }
}

/** A denied recommendation: a new raise check so the conversation isn't dropped. */
export async function raiseCheckAfterDenial(db: DB, person: Person, deciderName: string, note: string) {
  if (person.storeId == null || !['crew', 'manager'].includes(person.access)) return
  const settings = await loadSettings(db)
  const store = await db.query.stores.findFirst({ where: eq(schema.stores.id, person.storeId) })
  const today = todayIn(store?.timezone ?? 'America/Chicago')
  const open = await db.query.followUps.findFirst({ where: and(eq(schema.followUps.userId, person.id), eq(schema.followUps.kind, 'raise_check'), isNull(schema.followUps.doneAt)) })
  if (open) return
  await db.insert(schema.followUps).values({
    userId: person.id,
    storeId: person.storeId,
    kind: 'raise_check',
    audience: person.access === 'manager' ? 'regional' : 'manager',
    note: raiseDeniedNote(deciderName, note),
    dueDate: addDays(today, settings.followUps.raiseAfterDenialDays),
    createdBy: null,
    createdAt: Date.now(),
  })
}
