import { Hono } from 'hono'
import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm'
import * as schema from '../db/schema'
import { auditRow, body, fail, intParam, myManagedStoreIds, type AppEnv, type CurrentUser, type DB } from '../lib/core'
import { promoOut } from '../lib/promos'
import { todayIn } from '../../../shared/dates'
import { canOverseeStore } from '../../../shared/rules'
import { promoAlertText, promoCancelledText, promoUpdatedText, validatePromo, type PromoInput } from '../../../shared/promos'
import { requireOverseeAll, sendAlerts } from './calendar'

// Promo days: docs/promos.md. Decided by Dustin, Dec 10, 2026 (confirm with Robby):
// admins can pick any stores; promos can be edited; optional rush window and extra staff; no crew texts;
// store managers get a dashboard alert (no text); past and removed promos are kept.

export const promoRoutes = new Hono<AppEnv>()

const TZ = 'America/Chicago' // every store today; promos are store-local dates

function requireOverseer(user: CurrentUser) {
  if (user.access !== 'admin' && user.access !== 'regional') fail(403, "You don't have access to that.")
}

function parsePromo(b: Record<string, unknown>): PromoInput {
  const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
  return {
    name: String(b.name ?? '').trim(),
    details: String(b.details ?? '').trim(),
    startDate: String(b.startDate ?? ''),
    endDate: String(b.endDate ?? b.startDate ?? ''),
    rushStartMin: num(b.rushStartMin),
    rushEndMin: num(b.rushEndMin),
    extraStaff: num(b.extraStaff),
  }
}

const storeIdsFrom = (b: Record<string, unknown>) => [...new Set((Array.isArray(b.storeIds) ? (b.storeIds as unknown[]) : []).map(Number).filter(Number.isInteger))]

async function promoStoreIds(db: DB, id: number) {
  return (await db.select().from(schema.promoStores).where(eq(schema.promoStores.promoId, id))).map((r) => r.storeId)
}

async function requireStores(db: DB, storeIds: number[]) {
  if (!storeIds.length) return
  const rows = await db.select({ id: schema.stores.id, kind: schema.stores.kind }).from(schema.stores).where(inArray(schema.stores.id, storeIds))
  if (rows.length !== storeIds.length || rows.some((s) => s.kind !== 'store')) fail(422, 'Promos are for stores only.')
}

/** Regional managers and admins: their stores and every current or upcoming promo covering them. */
promoRoutes.get('/manage', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireOverseer(user)
  const ids = await myManagedStoreIds(db, user)
  const stores = ids.length ? await db.select({ id: schema.stores.id, name: schema.stores.name }).from(schema.stores).where(and(inArray(schema.stores.id, ids), eq(schema.stores.kind, 'store'))).orderBy(asc(schema.stores.name)) : []
  const today = todayIn(TZ)
  const rows = await db
    .select({ p: schema.promos, storeId: schema.promoStores.storeId })
    .from(schema.promos)
    .innerJoin(schema.promoStores, eq(schema.promoStores.promoId, schema.promos.id))
    .where(and(isNull(schema.promos.deletedAt), gte(schema.promos.endDate, today)))
  const byId = new Map<number, { p: (typeof rows)[number]['p']; storeIds: number[] }>()
  for (const r of rows) {
    const x = byId.get(r.p.id) ?? { p: r.p, storeIds: [] }
    x.storeIds.push(r.storeId)
    byId.set(r.p.id, x)
  }
  const mine = new Set(stores.map((s) => s.id))
  const promos = [...byId.values()]
    .filter((x) => x.storeIds.some((s) => mine.has(s)))
    .map(({ p, storeIds }) => ({
      ...promoOut(p),
      storeIds: storeIds.filter((s) => mine.has(s)),
      otherStores: storeIds.filter((s) => !mine.has(s)).length,
      canEdit: storeIds.every((s) => canOverseeStore(user, s)),
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name))
  return c.json({ stores, today, promos })
})

/** Add a promo for one or more stores. Store managers at each store get an alert. */
promoRoutes.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireOverseer(user)
  const b = await body(c)
  const storeIds = storeIdsFrom(b)
  requireOverseeAll(user, storeIds, 'promos')
  await requireStores(db, storeIds)
  const p = parsePromo(b)
  const problems = validatePromo(p, todayIn(TZ))
  if (problems.length) fail(422, problems[0])
  const [row] = await db
    .insert(schema.promos)
    .values({ ...p, createdBy: user.id, createdAt: Date.now() })
    .returning()
  await db.batch([
    db.insert(schema.promoStores).values(storeIds.map((storeId) => ({ promoId: row.id, storeId }))),
    db.insert(schema.auditLog).values(storeIds.map((storeId) => auditRow(user, { action: 'create', entity: 'promo', entityId: row.id, storeId, after: { ...p, storeIds } }))),
  ])
  await sendAlerts(c, db, user, storeIds, 'promo', promoAlertText(p), p.startDate, false)
  return c.json({ ok: true, id: row.id })
})

/** Edit a promo. Kept stores get an "updated" alert, added stores the normal alert, dropped stores a "cancelled" alert. */
promoRoutes.put('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireOverseer(user)
  const id = intParam(c.req.param('id'))
  const old = await db.query.promos.findFirst({ where: eq(schema.promos.id, id) })
  if (!old || old.deletedAt) fail(404, 'That promo was removed.')
  const today = todayIn(TZ)
  if (old.endDate < today) fail(422, "That promo is over and can't be changed.")
  const oldStores = await promoStoreIds(db, id)
  requireOverseeAll(user, oldStores, 'promos')
  const b = await body(c)
  const storeIds = storeIdsFrom(b)
  requireOverseeAll(user, storeIds, 'promos')
  await requireStores(db, storeIds)
  const p = parsePromo(b)
  const problems = validatePromo(p, today, old.startDate)
  if (problems.length) fail(422, problems[0])
  const before = promoOut(old)
  const kept = storeIds.filter((s) => oldStores.includes(s))
  const added = storeIds.filter((s) => !oldStores.includes(s))
  const dropped = oldStores.filter((s) => !storeIds.includes(s))
  const updatedText = promoUpdatedText(before, p)
  if (!updatedText && !added.length && !dropped.length) return c.json({ ok: true, changed: false })
  await db.batch([
    db.update(schema.promos).set({ ...p, updatedBy: user.id, updatedAt: Date.now() }).where(eq(schema.promos.id, id)),
    db.delete(schema.promoStores).where(eq(schema.promoStores.promoId, id)),
    db.insert(schema.promoStores).values(storeIds.map((storeId) => ({ promoId: id, storeId }))),
    db.insert(schema.auditLog).values([...new Set([...oldStores, ...storeIds])].map((storeId) => auditRow(user, { action: 'update', entity: 'promo', entityId: id, storeId, before: { ...before, storeIds: oldStores }, after: { ...p, storeIds } }))),
  ])
  if (updatedText) await sendAlerts(c, db, user, kept, 'promo', updatedText, p.startDate, false)
  await sendAlerts(c, db, user, added, 'promo', promoAlertText(p), p.startDate, false)
  await sendAlerts(c, db, user, dropped, 'removed', promoCancelledText(before), before.startDate, false)
  return c.json({ ok: true, changed: true })
})

/** Remove a current or upcoming promo (kept for history). Store managers get a "Promo cancelled" alert. */
promoRoutes.delete('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireOverseer(user)
  const id = intParam(c.req.param('id'))
  const p = await db.query.promos.findFirst({ where: eq(schema.promos.id, id) })
  if (!p || p.deletedAt) fail(404, 'That promo was already removed.')
  if (p.endDate < todayIn(TZ)) fail(422, "That promo is over. It's kept for sales history.")
  const storeIds = await promoStoreIds(db, id)
  requireOverseeAll(user, storeIds, 'promos')
  await db.batch([
    db.update(schema.promos).set({ deletedAt: Date.now(), deletedBy: user.id }).where(eq(schema.promos.id, id)),
    db.insert(schema.auditLog).values(storeIds.map((storeId) => auditRow(user, { action: 'delete', entity: 'promo', entityId: id, storeId, before: { ...promoOut(p), storeIds } }))),
  ])
  await sendAlerts(c, db, user, storeIds, 'removed', promoCancelledText(p), p.startDate, false)
  return c.json({ ok: true })
})
