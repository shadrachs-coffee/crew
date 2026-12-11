import { Hono } from 'hono'
import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, auditRow, body, displayName, fail, intParam, loadSettings, myManagedStoreIds, requireManager, storeById, usersByIds, type AppEnv, type Ctx, type CurrentUser, type DB } from '../lib/core'
import { notify } from '../lib/sms'
import { addDays, mondayOf, todayIn } from '../../../shared/dates'
import { canOverseeStore } from '../../../shared/rules'
import {
  dayHours,
  defaultRegular,
  exceptionAlertText,
  outsideStoreHours,
  regularChangeText,
  removalAlertText,
  validateException,
  validateRegular,
  type AlertKind,
  type DayHours,
  type ExceptionInput,
  type RegularDay,
  type StoreException,
} from '../../../shared/calendar'
import { shiftOut } from './schedule'
import { promosFor } from '../lib/promos'

// ---------------------------------------------------------------------------
// Loading a store's calendar (also used by the schedule and My schedule)
// ---------------------------------------------------------------------------

export async function regularHours(db: DB, storeId: number): Promise<RegularDay[]> {
  const rows = await db.select().from(schema.storeHours).where(eq(schema.storeHours.storeId, storeId))
  const days = defaultRegular()
  for (const r of rows) if (r.weekday >= 0 && r.weekday < 6) days[r.weekday] = { isOpen: r.isOpen, openMin: r.openMin, closeMin: r.closeMin }
  return days
}

/** Active (not removed) holiday / special-hours entries for a store that overlap from..to. */
export async function storeExceptionsFor(db: DB, storeId: number, from: string, to: string): Promise<StoreException[]> {
  const rows = await db
    .select({ e: schema.storeExceptions })
    .from(schema.storeExceptions)
    .innerJoin(schema.storeExceptionStores, eq(schema.storeExceptionStores.exceptionId, schema.storeExceptions.id))
    .where(and(eq(schema.storeExceptionStores.storeId, storeId), isNull(schema.storeExceptions.deletedAt), lte(schema.storeExceptions.startDate, to), gte(schema.storeExceptions.endDate, from)))
  return rows.map(({ e }) => ({ id: e.id, name: e.name, type: e.type, startDate: e.startDate, endDate: e.endDate, openMin: e.openMin, closeMin: e.closeMin, note: e.note, createdAt: e.createdAt }))
}

/** Each date's store hours, keyed by date. */
export async function calendarDays(db: DB, storeId: number, dates: string[]): Promise<Record<string, DayHours>> {
  if (!dates.length) return {}
  const sorted = [...dates].sort()
  const [regular, ex] = await Promise.all([regularHours(db, storeId), storeExceptionsFor(db, storeId, sorted[0], sorted[sorted.length - 1])])
  return Object.fromEntries(dates.map((d) => [d, dayHours(d, regular, ex)]))
}

export async function hoursLimits(db: DB) {
  const s = await loadSettings(db)
  return { minutesBeforeOpen: s.scheduling.minutesBeforeOpen, minutesAfterClose: s.scheduling.minutesAfterClose }
}

export async function unreadAlertCount(db: DB, storeId: number): Promise<number> {
  const rows = await db.select({ id: schema.storeAlerts.id }).from(schema.storeAlerts).where(and(eq(schema.storeAlerts.storeId, storeId), isNull(schema.storeAlerts.acknowledgedAt)))
  return rows.length
}

/** Upcoming shifts that fall on a closed day or too far outside store hours, grouped by week. */
async function affectedShifts(db: DB, storeId: number, today: string) {
  const shifts = await db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, today)))
  if (!shifts.length) return []
  const store = await storeById(db, storeId)
  const days = await calendarDays(db, storeId, [...new Set(shifts.map((s) => s.date))])
  const limits = await hoursLimits(db)
  const byWeek = new Map<string, number>()
  for (const s of shifts) {
    const o = shiftOut(s, store.timezone)
    if (outsideStoreHours(days[s.date], o.startMin, o.endMin, limits)) byWeek.set(mondayOf(s.date), (byWeek.get(mondayOf(s.date)) ?? 0) + 1)
  }
  return [...byWeek].sort(([a], [b]) => a.localeCompare(b)).map(([week, count]) => ({ week, count }))
}

// ---------------------------------------------------------------------------
// Alerts and texts
// ---------------------------------------------------------------------------

async function storeManagerIds(db: DB, storeIds: number[]) {
  if (!storeIds.length) return []
  const rows = await db
    .select({ id: schema.users.id, storeId: schema.users.storeId })
    .from(schema.users)
    .where(and(inArray(schema.users.storeId, storeIds), eq(schema.users.access, 'manager'), eq(schema.users.active, true)))
  return rows
}

export async function sendAlerts(c: Ctx, db: DB, user: CurrentUser, storeIds: number[], kind: AlertKind, text: string, relatedDate: string | null, textManagers: boolean) {
  if (!storeIds.length) return
  const now = Date.now()
  await db.insert(schema.storeAlerts).values(storeIds.map((storeId) => ({ storeId, kind, text, relatedDate, createdBy: user.id, createdAt: now })))
  // Decided Dec 10, 2026: closures and special hours (and their removal) also text the store managers.
  if (textManagers) {
    const managers = await storeManagerIds(db, storeIds)
    if (managers.length) c.executionCtx.waitUntil(notify(c.env, db, managers.map((m) => m.id), 'store_calendar', `Crew: ${text}`))
  }
}

export function requireOverseeAll(user: CurrentUser, storeIds: number[], what = 'hours') {
  if (!storeIds.length) fail(422, 'Pick at least one store.')
  for (const id of storeIds) if (!canOverseeStore(user, id)) fail(403, `You can only change ${what} for stores you oversee.`)
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const calendarRoutes = new Hono<AppEnv>()

/** One store's calendar: regular hours, upcoming holidays/special hours, alerts and shifts that need fixing. */
calendarRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  if (store.kind !== 'store') fail(404, 'Headquarters has no store calendar.')
  const today = todayIn(store.timezone)
  const horizon = addDays(today, 365)
  const [regular, exceptions, alerts, affected, limits, promos] = await Promise.all([
    regularHours(db, storeId),
    storeExceptionsFor(db, storeId, today, horizon),
    db.select().from(schema.storeAlerts).where(and(eq(schema.storeAlerts.storeId, storeId), gte(schema.storeAlerts.createdAt, Date.now() - 30 * 86_400_000))).orderBy(desc(schema.storeAlerts.createdAt)),
    affectedShifts(db, storeId, today),
    hoursLimits(db),
    promosFor(db, storeId, today, horizon),
  ])
  const names = new Map((await usersByIds(db, [...new Set(alerts.flatMap((a) => [a.createdBy ?? 0, a.acknowledgedBy ?? 0]).filter(Boolean))])).map((u) => [u.id, displayName(u)]))
  const next30 = Array.from({ length: 31 }, (_, i) => addDays(today, i))
    .map((d) => dayHours(d, regular, exceptions))
    .filter((d) => d.kind === 'closed' || d.kind === 'special')
  return c.json({
    store: { id: store.id, name: store.name },
    today,
    canEdit: canOverseeStore(user, storeId),
    limits,
    regular,
    exceptions: exceptions.sort((a, b) => a.startDate.localeCompare(b.startDate)),
    upcoming: next30,
    promos,
    alerts: alerts.map((a) => ({
      id: a.id,
      kind: a.kind,
      text: a.text,
      relatedDate: a.relatedDate,
      createdAt: a.createdAt,
      from: a.createdBy ? (names.get(a.createdBy) ?? null) : null,
      acknowledgedAt: a.acknowledgedAt,
      acknowledgedBy: a.acknowledgedBy ? (names.get(a.acknowledgedBy) ?? null) : null,
    })),
    affected,
  })
})

/** Regional managers and admins: their stores and every upcoming entry covering them. */
calendarRoutes.get('/manage', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (user.access !== 'admin' && user.access !== 'regional') fail(403, "You don't have access to that.")
  const ids = await myManagedStoreIds(db, user)
  const stores = ids.length ? await db.select({ id: schema.stores.id, name: schema.stores.name, timezone: schema.stores.timezone }).from(schema.stores).where(inArray(schema.stores.id, ids)).orderBy(asc(schema.stores.name)) : []
  const today = todayIn(stores[0]?.timezone ?? 'America/Chicago')
  const rows = ids.length
    ? await db
        .select({ e: schema.storeExceptions, storeId: schema.storeExceptionStores.storeId })
        .from(schema.storeExceptions)
        .innerJoin(schema.storeExceptionStores, eq(schema.storeExceptionStores.exceptionId, schema.storeExceptions.id))
        .where(and(isNull(schema.storeExceptions.deletedAt), gte(schema.storeExceptions.endDate, today)))
    : []
  const byId = new Map<number, { e: (typeof rows)[number]['e']; storeIds: number[] }>()
  for (const r of rows) {
    const x = byId.get(r.e.id) ?? { e: r.e, storeIds: [] }
    x.storeIds.push(r.storeId)
    byId.set(r.e.id, x)
  }
  const mine = new Set(ids)
  const exceptions = [...byId.values()]
    .filter((x) => x.storeIds.some((s) => mine.has(s)))
    .map(({ e, storeIds }) => ({
      id: e.id,
      name: e.name,
      type: e.type,
      startDate: e.startDate,
      endDate: e.endDate,
      openMin: e.openMin,
      closeMin: e.closeMin,
      note: e.note,
      createdAt: e.createdAt,
      storeIds: storeIds.filter((s) => mine.has(s)),
      canRemove: storeIds.every((s) => canOverseeStore(user, s)),
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name))
  return c.json({ stores: stores.map(({ id, name }) => ({ id, name })), today, exceptions })
})

/** Set regular hours for one or more stores ("Apply to all my stores"). */
calendarRoutes.put('/hours', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeIds: number[]; days: RegularDay[] }>(c)
  const storeIds = [...new Set((Array.isArray(b.storeIds) ? b.storeIds : []).map(Number))]
  requireOverseeAll(user, storeIds)
  const problems = validateRegular(b.days)
  if (problems.length) fail(422, problems[0])
  const days: RegularDay[] = b.days.map((d) => (d.isOpen ? { isOpen: true, openMin: d.openMin, closeMin: d.closeMin } : { isOpen: false, openMin: d.openMin ?? 0, closeMin: d.closeMin ?? 0 }))
  let changed = 0
  for (const storeId of storeIds) {
    const store = await storeById(db, storeId)
    if (store.kind !== 'store') fail(422, 'Headquarters has no store hours.')
    const before = await regularHours(db, storeId)
    const text = regularChangeText(before, days)
    if (!text) continue // nothing changed: no alert, no audit
    changed++
    await db.batch([
      db.delete(schema.storeHours).where(eq(schema.storeHours.storeId, storeId)),
      db.insert(schema.storeHours).values(days.map((d, weekday) => ({ storeId, weekday, isOpen: d.isOpen, openMin: d.openMin, closeMin: d.closeMin }))),
      db.insert(schema.auditLog).values(auditRow(user, { action: 'update', entity: 'store_hours', entityId: storeId, storeId, before, after: days })),
    ])
    await sendAlerts(c, db, user, [storeId], 'hours', text, null, false)
  }
  return c.json({ ok: true, changed })
})

function parseException(b: Record<string, unknown>): ExceptionInput {
  const type = b.type === 'special' ? 'special' : b.type === 'closed' ? 'closed' : (String(b.type) as never)
  return {
    name: String(b.name ?? '').trim(),
    type,
    startDate: String(b.startDate ?? ''),
    endDate: String(b.endDate ?? b.startDate ?? ''),
    openMin: type === 'special' ? Number(b.openMin) : null,
    closeMin: type === 'special' ? Number(b.closeMin) : null,
    note: typeof b.note === 'string' && b.note.trim() ? b.note.trim() : null,
  }
}

/** Add a holiday, day off or special hours for one or more stores. */
calendarRoutes.post('/exceptions', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body(c)
  const storeIds = [...new Set((Array.isArray(b.storeIds) ? (b.storeIds as unknown[]) : []).map(Number))]
  requireOverseeAll(user, storeIds)
  const e = parseException(b)
  const today = todayIn('America/Chicago')
  const problems = validateException(e, today)
  if (problems.length) fail(422, problems[0])
  const [row] = await db
    .insert(schema.storeExceptions)
    .values({ ...e, createdBy: user.id, createdAt: Date.now() })
    .returning()
  await db.batch([
    db.insert(schema.storeExceptionStores).values(storeIds.map((storeId) => ({ exceptionId: row.id, storeId }))),
    db.insert(schema.auditLog).values(storeIds.map((storeId) => auditRow(user, { action: 'create', entity: 'store_exception', entityId: row.id, storeId, after: e }))),
  ])
  await sendAlerts(c, db, user, storeIds, e.type, exceptionAlertText(e), e.startDate, true)
  return c.json({ ok: true, id: row.id })
})

/** Remove an entry (kept for history). Only someone who oversees every store it covers can remove it. */
calendarRoutes.delete('/exceptions/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const id = intParam(c.req.param('id'))
  const e = await db.query.storeExceptions.findFirst({ where: eq(schema.storeExceptions.id, id) })
  if (!e || e.deletedAt) fail(404, 'That entry was already removed.')
  const storeIds = (await db.select().from(schema.storeExceptionStores).where(eq(schema.storeExceptionStores.exceptionId, id))).map((r) => r.storeId)
  requireOverseeAll(user, storeIds)
  await db.update(schema.storeExceptions).set({ deletedAt: Date.now(), deletedBy: user.id }).where(eq(schema.storeExceptions.id, id))
  for (const storeId of storeIds) await audit(db, user, { action: 'delete', entity: 'store_exception', entityId: id, storeId, before: e })
  await sendAlerts(c, db, user, storeIds, 'removed', removalAlertText(e), e.startDate, true)
  return c.json({ ok: true })
})

/** "Got it": a store manager acknowledges an alert. */
calendarRoutes.post('/alerts/:id/ack', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const id = intParam(c.req.param('id'))
  const a = await db.query.storeAlerts.findFirst({ where: eq(schema.storeAlerts.id, id) })
  if (!a) fail(404, 'Alert not found.')
  requireManager(user, a.storeId)
  if (!a.acknowledgedAt) await db.update(schema.storeAlerts).set({ acknowledgedAt: Date.now(), acknowledgedBy: user.id }).where(eq(schema.storeAlerts.id, id))
  return c.json({ ok: true })
})
