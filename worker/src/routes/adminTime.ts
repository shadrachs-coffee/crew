// Manager admin time (docs/manager-admin-time.md). Store managers clock paid work away from the shop from their own
// device; their regional manager approves each week; approved time goes to payroll. In-shop time comes from
// Touchpoint, and admin time that overlaps it is flagged.
import { Hono } from 'hono'
import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { allStores, audit, auditRow, body, displayName, fail, intParam, loadSettings, storeById, usersByIds, type AppEnv, type CurrentUser, type DB } from '../lib/core'
import { ADMIN_DAYS, addedLater, entryMinutes, overlapMinutes, validateEntry, weekStatus } from '../../../shared/adminTime'
import type { Settings } from '../../../shared/constants'
import { addDays, isValidDate, mondayOf, todayIn, utcToZoned, zonedToUtc } from '../../../shared/dates'
import { buildTimesheet } from './timeclock'

type User = typeof schema.users.$inferSelect
type Store = typeof schema.stores.$inferSelect
type Entry = typeof schema.adminTime.$inferSelect

export const adminTimeRoutes = new Hono<AppEnv>()

const canLog = (p: User, settings: Settings) => p.active && p.storeId != null && p.role != null && settings.adminTime.roles.includes(p.role)

/** The signed-in person, if their job title logs admin time at a store. */
async function requireLogger(db: DB, user: CurrentUser) {
  const settings = await loadSettings(db)
  const me = (await usersByIds(db, [user.id]))[0]
  if (!me || !canLog(me, settings)) fail(403, 'Admin time is for store managers.')
  const store = await storeById(db, me.storeId!)
  if (store.kind !== 'store') fail(403, 'Admin time is for store managers.')
  return { me, store, settings }
}

/** Regional managers (their stores) and admins review; nobody approves their own. */
function canReview(user: CurrentUser, p: User) {
  if (p.id === user.id) return false
  if (user.access === 'admin') return true
  return user.access === 'regional' && p.storeId != null && user.regionalStoreIds.includes(p.storeId)
}

function weekParam(w: string | undefined, tz: string) {
  if (w == null || w === '') return mondayOf(todayIn(tz))
  if (!isValidDate(w)) fail(400, 'Invalid week.')
  return mondayOf(w)
}

const entriesBetween = (db: DB, userIds: number[], from: string, to: string) =>
  userIds.length
    ? db
        .select()
        .from(schema.adminTime)
        .where(and(inArray(schema.adminTime.userId, userIds), gte(schema.adminTime.date, from), lte(schema.adminTime.date, to), isNull(schema.adminTime.deletedAt)))
        .orderBy(asc(schema.adminTime.inAt))
    : Promise.resolve([] as Entry[])

/** One manager's week: entries with tags, totals next to Touchpoint in-shop hours, and approval status. */
export async function adminWeek(db: DB, p: User, store: Store, week: string, settings: Settings, now = Date.now()) {
  const tz = store.timezone
  const days = Array.from({ length: ADMIN_DAYS }, (_, i) => addDays(week, i))
  const today = todayIn(tz, now)
  const [entries, ts, lastImport, approval] = await Promise.all([
    entriesBetween(db, [p.id], days[0], days[6]),
    buildTimesheet(db, store, week, p.id),
    db.query.touchpointImports.findFirst({ where: and(eq(schema.touchpointImports.storeId, store.id), eq(schema.touchpointImports.kind, 'timecards')), orderBy: desc(schema.touchpointImports.toDate) }),
    db.query.adminTimeWeeks.findFirst({ where: and(eq(schema.adminTimeWeeks.userId, p.id), eq(schema.adminTimeWeeks.weekStart, week)) }),
  ])
  const inShop = (ts.rows[0]?.sessions ?? []).map((s) => ({ from: s.clockIn, to: s.clockOut ?? now }))
  const approver = approval ? (await usersByIds(db, [approval.approvedBy]))[0] : null
  const out = entries.map((e) => {
    const minutes = entryMinutes(e, now)
    const overlap = overlapMinutes(e.inAt, e.outAt ?? now, inShop)
    return {
      id: e.id,
      date: e.date,
      inAt: e.inAt,
      outAt: e.outAt,
      minutes,
      note: e.note,
      live: e.live,
      open: e.outAt == null,
      overlapMinutes: overlap,
      overlaps: overlap > settings.adminTime.overlapMinutes,
      addedLater: addedLater(e, tz),
      createdAt: e.createdAt,
    }
  })
  const adminMinutes = out.reduce((a, e) => a + e.minutes, 0)
  // In-shop hours only once Touchpoint timecards cover some of the week.
  const importedThrough = lastImport?.toDate ?? null
  const inShopMinutes = importedThrough && importedThrough >= days[0] ? (ts.rows[0]?.workedMinutes ?? 0) : null
  const status = weekStatus({ entries: out.length, open: out.some((e) => e.open), approved: !!approval, weekStart: week, today })
  return {
    person: { id: p.id, name: displayName(p), storeId: store.id, storeName: store.name },
    timezone: tz,
    week,
    days,
    today,
    entries: out,
    totals: {
      adminMinutes,
      days: new Set(out.map((e) => e.date)).size,
      inShopMinutes,
      importedThrough,
      importCoversWeek: !!importedThrough && importedThrough >= addDays(week, 5),
      combinedMinutes: inShopMinutes == null ? null : inShopMinutes + adminMinutes,
      overlaps: out.filter((e) => e.overlaps).length,
    },
    status,
    approval: approval ? { at: approval.approvedAt, minutes: approval.minutes, by: approver ? displayName(approver) : null } : null,
  }
}

/** Changing an approved week sends it back to the regional manager. Returns the batch statements and whether it reopened. */
async function reopenIfApproved(db: DB, userId: number, date: string) {
  const week = mondayOf(date)
  const a = await db.query.adminTimeWeeks.findFirst({ where: and(eq(schema.adminTimeWeeks.userId, userId), eq(schema.adminTimeWeeks.weekStart, week)) })
  if (!a) return false
  await db.delete(schema.adminTimeWeeks).where(and(eq(schema.adminTimeWeeks.userId, userId), eq(schema.adminTimeWeeks.weekStart, week)))
  return true
}

async function myOthers(db: DB, userId: number, date: string) {
  return entriesBetween(db, [userId], addDays(date, -1), addDays(date, 1))
}

// ---------------------------------------------------------------------------
// The store manager's own admin time
// ---------------------------------------------------------------------------

adminTimeRoutes.get('/me', async (c) => {
  const db = c.get('db')
  const { me, store, settings } = await requireLogger(db, c.get('user'))
  const now = Date.now()
  const week = weekParam(c.req.query('week'), store.timezone)
  const data = await adminWeek(db, me, store, week, settings, now)
  // Live state, and anything left open on an earlier day (needs the real finish time).
  const open = await db.query.adminTime.findFirst({ where: and(eq(schema.adminTime.userId, me.id), isNull(schema.adminTime.outAt), isNull(schema.adminTime.deletedAt)), orderBy: desc(schema.adminTime.inAt) })
  return c.json({
    ...data,
    clockedIn: open && open.date === data.today ? { id: open.id, since: open.inAt, note: open.note } : null,
    forgotten: open && open.date !== data.today ? { id: open.id, date: open.date, inAt: open.inAt, note: open.note } : null,
  })
})

adminTimeRoutes.post('/clock-in', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const { me, store } = await requireLogger(db, user)
  const b = await body<{ note: string }>(c)
  const now = Date.now()
  const date = todayIn(store.timezone, now)
  const open = await db.query.adminTime.findFirst({ where: and(eq(schema.adminTime.userId, me.id), isNull(schema.adminTime.outAt), isNull(schema.adminTime.deletedAt)) })
  if (open) fail(409, open.date === date ? "You're already clocked in." : 'Set when you finished your earlier admin time first.')
  const e = { date, inAt: now, outAt: null, note: b.note ?? '' }
  const why = validateEntry(e, await myOthers(db, me.id, date), { today: date, now, tz: store.timezone })
  if (why) fail(422, why)
  const reopened = await reopenIfApproved(db, me.id, date)
  const [row] = await db.insert(schema.adminTime).values({ userId: me.id, storeId: store.id, date, inAt: now, outAt: null, note: e.note.trim(), live: true, createdAt: now, updatedAt: now }).returning()
  await audit(db, user, { action: 'clock_in', entity: 'admin_time', entityId: row.id, storeId: store.id, after: row })
  return c.json({ ok: true, id: row.id, reopened })
})

adminTimeRoutes.post('/clock-out', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const { me, store } = await requireLogger(db, user)
  const now = Date.now()
  const open = await db.query.adminTime.findFirst({ where: and(eq(schema.adminTime.userId, me.id), isNull(schema.adminTime.outAt), isNull(schema.adminTime.deletedAt)) })
  if (!open) fail(409, "You're not clocked in.")
  if (open.date !== todayIn(store.timezone, now)) fail(409, 'You were clocked in on an earlier day. Set the time you actually finished.')
  const reopened = await reopenIfApproved(db, me.id, open.date)
  await db.batch([
    db.update(schema.adminTime).set({ outAt: now, updatedAt: now }).where(eq(schema.adminTime.id, open.id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'clock_out', entity: 'admin_time', entityId: open.id, storeId: store.id, before: { outAt: null }, after: { outAt: now } })),
  ])
  return c.json({ ok: true, reopened })
})

/** Add time afterwards (inMinutes/outMinutes are minutes after midnight that day; outMinutes null = still working, today only). */
adminTimeRoutes.post('/entries', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const { me, store } = await requireLogger(db, user)
  const b = await body<{ date: string; inMinutes: number; outMinutes: number | null; note: string }>(c)
  if (!isValidDate(b.date)) fail(422, 'Pick a valid day.')
  const tz = store.timezone
  const now = Date.now()
  const e = toEntry(b.date, b.inMinutes, b.outMinutes, b.note, tz)
  const why = validateEntry(e, await myOthers(db, me.id, b.date), { today: todayIn(tz, now), now, tz })
  if (why) fail(422, why)
  const reopened = await reopenIfApproved(db, me.id, b.date)
  const [row] = await db.insert(schema.adminTime).values({ userId: me.id, storeId: store.id, ...e, note: e.note.trim(), live: false, createdAt: now, updatedAt: now }).returning()
  await audit(db, user, { action: 'create', entity: 'admin_time', entityId: row.id, storeId: store.id, after: row, reason: reopened ? 'Approved week sent back for approval' : null })
  return c.json({ ok: true, id: row.id, reopened })
})

function toEntry(date: string, inMinutes: number, outMinutes: number | null, note: string, tz: string) {
  const ok = (m: unknown) => Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 1440
  if (!ok(inMinutes) || (outMinutes != null && !ok(outMinutes))) fail(422, 'Pick valid times.')
  return { date, inAt: zonedToUtc(date, inMinutes, tz), outAt: outMinutes == null ? null : zonedToUtc(date, outMinutes, tz), note: note ?? '' }
}

async function myEntry(db: DB, userId: number, id: number) {
  const e = await db.query.adminTime.findFirst({ where: and(eq(schema.adminTime.id, id), eq(schema.adminTime.userId, userId), isNull(schema.adminTime.deletedAt)) })
  if (!e) fail(404, 'Admin time not found.')
  return e
}

/** Edit times or the note (also how a forgotten clock-out gets its finish time). */
adminTimeRoutes.patch('/entries/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const { me, store } = await requireLogger(db, user)
  const old = await myEntry(db, me.id, intParam(c.req.param('id')))
  const b = await body<{ inMinutes?: number; outMinutes?: number | null; note?: string }>(c)
  const tz = store.timezone
  const now = Date.now()
  const cur = utcToZoned(old.inAt, tz).minutes
  const curOut = old.outAt == null ? null : old.outAt >= zonedToUtc(addDays(old.date, 1), 0, tz) ? 1440 : utcToZoned(old.outAt, tz).minutes
  const e = toEntry(old.date, b.inMinutes ?? cur, b.outMinutes === undefined ? curOut : b.outMinutes, b.note ?? old.note, tz)
  const why = validateEntry({ ...e, id: old.id }, await myOthers(db, me.id, old.date), { today: todayIn(tz, now), now, tz })
  if (why) fail(422, why)
  const timesChanged = e.inAt !== old.inAt || e.outAt !== old.outAt
  const reopened = timesChanged ? await reopenIfApproved(db, me.id, old.date) : false
  await db.batch([
    db.update(schema.adminTime).set({ inAt: e.inAt, outAt: e.outAt, note: e.note.trim(), updatedAt: now }).where(eq(schema.adminTime.id, old.id)),
    db.insert(schema.auditLog).values(
      auditRow(user, { action: 'update', entity: 'admin_time', entityId: old.id, storeId: store.id, before: { inAt: old.inAt, outAt: old.outAt, note: old.note }, after: { inAt: e.inAt, outAt: e.outAt, note: e.note.trim() }, reason: reopened ? 'Approved week sent back for approval' : null }),
    ),
  ])
  return c.json({ ok: true, reopened })
})

adminTimeRoutes.delete('/entries/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const { me, store } = await requireLogger(db, user)
  const old = await myEntry(db, me.id, intParam(c.req.param('id')))
  const now = Date.now()
  const reopened = await reopenIfApproved(db, me.id, old.date)
  await db.batch([
    db.update(schema.adminTime).set({ deletedAt: now, updatedAt: now }).where(eq(schema.adminTime.id, old.id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'delete', entity: 'admin_time', entityId: old.id, storeId: store.id, before: old, reason: reopened ? 'Approved week sent back for approval' : null })),
  ])
  return c.json({ ok: true, reopened })
})

// ---------------------------------------------------------------------------
// Regional review and approval
// ---------------------------------------------------------------------------

/** Store managers (by job title) at the stores this person oversees, with their store. */
export async function adminTimePeople(db: DB, user: CurrentUser, settings: Settings) {
  if (user.access !== 'admin' && user.access !== 'regional') return []
  const stores = (await allStores(db)).filter((s) => user.access === 'admin' || user.regionalStoreIds.includes(s.id))
  if (!stores.length) return []
  const people = await db.select().from(schema.users).where(and(inArray(schema.users.storeId, stores.map((s) => s.id)), eq(schema.users.active, true)))
  return people.filter((p) => canLog(p, settings) && p.id !== user.id).map((p) => ({ p, store: stores.find((s) => s.id === p.storeId)! }))
}

/** Weeks with admin time over the last 4 ended weeks and this one, per manager, newest first. */
adminTimeRoutes.get('/review', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (user.access !== 'admin' && user.access !== 'regional') fail(403, 'Only regional managers and admins approve admin time.')
  const settings = await loadSettings(db)
  const people = await adminTimePeople(db, user, settings)
  const now = Date.now()
  const tz = people[0]?.store.timezone ?? 'America/Chicago'
  const today = todayIn(tz, now)
  const thisWeek = mondayOf(today)
  const from = addDays(thisWeek, -28)
  const ids = people.map((x) => x.p.id)
  const [entries, approvals] = await Promise.all([
    entriesBetween(db, ids, from, addDays(thisWeek, 6)),
    ids.length ? db.select().from(schema.adminTimeWeeks).where(and(inArray(schema.adminTimeWeeks.userId, ids), gte(schema.adminTimeWeeks.weekStart, from))) : [],
  ])
  const rows = []
  for (const { p, store } of people) {
    for (let w = thisWeek; w >= from; w = addDays(w, -7)) {
      const es = entries.filter((e) => e.userId === p.id && mondayOf(e.date) === w)
      const approval = approvals.find((a) => a.userId === p.id && a.weekStart === w)
      if (!es.length && !approval) continue
      rows.push({
        userId: p.id,
        name: displayName(p),
        storeId: store.id,
        storeName: store.name,
        week: w,
        adminMinutes: es.reduce((a, e) => a + entryMinutes(e, now), 0),
        status: weekStatus({ entries: es.length, open: es.some((e) => e.outAt == null), approved: !!approval, weekStart: w, today }),
      })
    }
  }
  rows.sort((a, b) => b.week.localeCompare(a.week) || a.storeName.localeCompare(b.storeName))
  return c.json({ toApprove: rows.filter((r) => r.status === 'waiting').length, rows })
})

adminTimeRoutes.get('/people/:userId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const p = (await usersByIds(db, [intParam(c.req.param('userId'), 'person')]))[0]
  if (!p || p.storeId == null) fail(404, 'Person not found.')
  if (!canReview(user, p)) fail(403, 'Only their regional manager or an admin can review this.')
  const store = await storeById(db, p.storeId)
  const settings = await loadSettings(db)
  return c.json(await adminWeek(db, p, store, weekParam(c.req.query('week'), store.timezone), settings))
})

adminTimeRoutes.post('/approve', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ userId: number; week: string }>(c)
  const p = (await usersByIds(db, [intParam(String(b.userId), 'person')]))[0]
  if (!p || p.storeId == null) fail(404, 'Person not found.')
  if (!canReview(user, p)) fail(403, 'Only their regional manager or an admin can approve this.')
  if (!isValidDate(b.week)) fail(422, 'Invalid week.')
  const store = await storeById(db, p.storeId)
  const settings = await loadSettings(db)
  const w = await adminWeek(db, p, store, mondayOf(b.week), settings)
  if (w.status === 'approved') fail(409, 'That week is already approved.')
  if (w.status === 'open') fail(409, "They're still clocked in for that week.")
  if (w.status === 'this_week') fail(409, 'Approve the week after it ends.')
  if (w.status === 'none') fail(409, 'There is no admin time that week.')
  const now = Date.now()
  await db.batch([
    db.insert(schema.adminTimeWeeks).values({ userId: p.id, weekStart: w.week, approvedBy: user.id, approvedAt: now, minutes: w.totals.adminMinutes }),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'approve', entity: 'admin_time_week', entityId: `${p.id}:${w.week}`, storeId: store.id, after: { minutes: w.totals.adminMinutes, entries: w.entries.length, overlaps: w.totals.overlaps } })),
  ])
  return c.json({ ok: true })
})

/** Approved admin minutes and weeks still waiting, per person and week (for payroll). */
export async function adminMinutesFor(db: DB, userIds: number[], weeks: string[]) {
  if (!userIds.length || !weeks.length) return { approved: new Map<string, number>(), waiting: new Map<string, number>() }
  const first = weeks[0]
  const last = addDays(weeks[weeks.length - 1], 6)
  const [rows, entries] = await Promise.all([
    db.select().from(schema.adminTimeWeeks).where(and(inArray(schema.adminTimeWeeks.userId, userIds), inArray(schema.adminTimeWeeks.weekStart, weeks))),
    entriesBetween(db, userIds, first, last),
  ])
  const approved = new Map(rows.map((r) => [`${r.userId}:${r.weekStart}`, r.minutes]))
  const waiting = new Map<string, number>()
  const now = Date.now()
  for (const e of entries) {
    const k = `${e.userId}:${mondayOf(e.date)}`
    if (!approved.has(k)) waiting.set(k, (waiting.get(k) ?? 0) + entryMinutes(e, now))
  }
  return { approved, waiting }
}
