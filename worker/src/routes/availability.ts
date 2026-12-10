import { Hono } from 'hono'
import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, auditRow, body, displayName, fail, intParam, requireManager, storeById, usersByIds, type AppEnv, type Ctx, type DB } from '../lib/core'
import { notify } from '../lib/sms'
import { todayIn, utcToZoned } from '../../../shared/dates'
import { normalizeDay, offDay, outsideAvailability, validateAvailability, validatePreferences, type Availability, type Preferences } from '../../../shared/availability'

type AvailRow = typeof schema.availability.$inferSelect
type PrefRow = typeof schema.preferences.$inferSelect

// Stored days may be in the older single-window format; always hand out windows.
const availOut = (a: AvailRow | undefined) => (a ? { days: a.days.map(normalizeDay), weekMinutes: a.weekMinutes, setAt: a.setAt } : null)
const prefOut = (p: PrefRow | undefined, names: Map<number, string>) =>
  p ? { positions: p.positions, time: p.time, updatedAt: p.updatedAt, updatedBy: p.updatedBy && p.updatedBy !== p.userId ? (names.get(p.updatedBy) ?? null) : null } : null
const clean = (a: Availability): Availability => ({ days: a.days.map((d) => (d.on ? { on: true, windows: d.windows.map((w) => ({ from: w.from, to: w.to })), maxMinutes: d.maxMinutes } : offDay())), weekMinutes: a.weekMinutes })

/** Availability is for people who work store shifts. */
async function requireStoreEmployee(c: Ctx) {
  const db = c.get('db')
  const user = c.get('user')
  const store = user.storeId != null ? await storeById(db, user.storeId) : null
  if (!store || store.kind !== 'store') fail(403, 'Availability is for people who work store shifts.')
  return { db, user, store }
}

/** Upcoming shifts (from today) that would fall outside an availability. */
async function conflicts(db: DB, userId: number, a: Availability, tz: string) {
  const today = todayIn(tz)
  const shifts = await db.select().from(schema.shifts).where(and(eq(schema.shifts.userId, userId), gte(schema.shifts.date, today)))
  return shifts.filter((s) => outsideAvailability(a, { date: s.date, startMin: utcToZoned(s.startsAt, tz).minutes, endMin: utcToZoned(s.startsAt, tz).minutes + Math.round((s.endsAt - s.startsAt) / 60_000) })).length
}

export const availabilityRoutes = new Hono<AppEnv>()

// ---------------------------------------------------------------------------
// The employee's own availability and preferences
// ---------------------------------------------------------------------------

availabilityRoutes.get('/me', async (c) => {
  const { db, user } = await requireStoreEmployee(c)
  const [a, p, requests] = await Promise.all([
    db.query.availability.findFirst({ where: eq(schema.availability.userId, user.id) }),
    db.query.preferences.findFirst({ where: eq(schema.preferences.userId, user.id) }),
    db.select().from(schema.availabilityRequests).where(eq(schema.availabilityRequests.userId, user.id)).orderBy(desc(schema.availabilityRequests.createdAt)).limit(5),
  ])
  const pending = requests.find((r) => r.status === 'pending')
  const decided = requests.find((r) => r.status === 'approved' || r.status === 'denied')
  const names = new Map((await usersByIds(db, [decided?.decidedBy, p?.updatedBy].filter((x): x is number => !!x))).map((u) => [u.id, displayName(u)]))
  return c.json({
    availability: availOut(a),
    pending: pending ? { id: pending.id, days: pending.days.map(normalizeDay), weekMinutes: pending.weekMinutes, note: pending.note, createdAt: pending.createdAt } : null,
    lastDecision: decided && (!pending || decided.createdAt > pending.createdAt) ? { status: decided.status, note: decided.decisionNote, by: decided.decidedBy ? names.get(decided.decidedBy) : null, at: decided.decidedAt } : null,
    preferences: prefOut(p, names),
  })
})

/** First time only: saved directly. After that, changes are requests. */
availabilityRoutes.put('/me', async (c) => {
  const { db, user, store } = await requireStoreEmployee(c)
  const b = await body<Availability>(c)
  const errors = validateAvailability(b)
  if (errors.length) fail(422, errors[0])
  const existing = await db.query.availability.findFirst({ where: eq(schema.availability.userId, user.id) })
  if (existing) fail(409, 'Your availability is already set. Send a change to your manager instead.')
  const a = clean(b)
  const now = Date.now()
  await db.insert(schema.availability).values({ userId: user.id, days: a.days, weekMinutes: a.weekMinutes, setAt: todayIn(store.timezone), updatedAt: now })
  await audit(db, user, { action: 'create', entity: 'availability', entityId: user.id, storeId: store.id, after: a })
  return c.json({ ok: true })
})

availabilityRoutes.post('/me/requests', async (c) => {
  const { db, user, store } = await requireStoreEmployee(c)
  const b = await body<Availability & { note: string }>(c)
  const errors = validateAvailability(b)
  if (errors.length) fail(422, errors[0])
  const note = (b.note ?? '').trim()
  if (note.length < 5) fail(422, 'Add a short reason for your manager.')
  const existing = await db.query.availability.findFirst({ where: eq(schema.availability.userId, user.id) })
  if (!existing) fail(409, 'Set your availability first.')
  const pending = await db.query.availabilityRequests.findFirst({ where: and(eq(schema.availabilityRequests.userId, user.id), eq(schema.availabilityRequests.status, 'pending')) })
  if (pending) fail(409, 'You already have a change waiting on your manager. Withdraw it first.')
  const a = clean(b)
  const [row] = await db
    .insert(schema.availabilityRequests)
    .values({ userId: user.id, storeId: store.id, days: a.days, weekMinutes: a.weekMinutes, note: note.slice(0, 1000), status: 'pending', createdAt: Date.now() })
    .returning()
  await audit(db, user, { action: 'request', entity: 'availability', entityId: row.id, storeId: store.id, before: availOut(existing), after: a, reason: note })
  return c.json({ ok: true })
})

availabilityRoutes.post('/me/requests/:id/withdraw', async (c) => {
  const { db, user, store } = await requireStoreEmployee(c)
  const id = intParam(c.req.param('id'))
  const r = await db.query.availabilityRequests.findFirst({ where: and(eq(schema.availabilityRequests.id, id), eq(schema.availabilityRequests.userId, user.id), eq(schema.availabilityRequests.status, 'pending')) })
  if (!r) fail(404, 'Request not found.')
  await db.update(schema.availabilityRequests).set({ status: 'withdrawn' }).where(eq(schema.availabilityRequests.id, id))
  await audit(db, user, { action: 'withdraw', entity: 'availability', entityId: id, storeId: store.id })
  return c.json({ ok: true })
})

async function savePreferences(db: DB, userId: number, by: number, b: Preferences) {
  const errors = validatePreferences(b)
  if (errors.length) fail(422, errors[0])
  const now = Date.now()
  const v = { positions: b.positions, time: b.time, updatedAt: now, updatedBy: by }
  await db.insert(schema.preferences).values({ userId, ...v }).onConflictDoUpdate({ target: schema.preferences.userId, set: v })
}

availabilityRoutes.put('/me/preferences', async (c) => {
  const { db, user } = await requireStoreEmployee(c)
  await savePreferences(db, user.id, user.id, await body<Preferences>(c))
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Managers: everyone's availability, preferences, and change requests
// ---------------------------------------------------------------------------

/** Availability and preferences for everyone at a store (schedule builder and team list). */
export async function storeAvailability(db: DB, storeId: number) {
  const people = await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.storeId, storeId), eq(schema.users.active, true)))
  const ids = people.map((p) => p.id)
  if (!ids.length) return { availability: {}, preferences: {}, pendingUserIds: [] as number[] }
  const [a, p, pending] = await Promise.all([
    db.select().from(schema.availability).where(inArray(schema.availability.userId, ids)),
    db.select().from(schema.preferences).where(inArray(schema.preferences.userId, ids)),
    db.select({ userId: schema.availabilityRequests.userId }).from(schema.availabilityRequests).where(and(eq(schema.availabilityRequests.storeId, storeId), eq(schema.availabilityRequests.status, 'pending'))),
  ])
  return {
    availability: Object.fromEntries(a.map((r) => [r.userId, availOut(r)])) as Record<number, ReturnType<typeof availOut>>,
    preferences: Object.fromEntries(p.map((r) => [r.userId, { positions: r.positions, time: r.time }])) as Record<number, Preferences>,
    pendingUserIds: pending.map((r) => r.userId),
  }
}

availabilityRoutes.get('/store', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(c.get('user'), storeId)
  return c.json(await storeAvailability(db, storeId))
})

availabilityRoutes.get('/requests', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(c.get('user'), storeId)
  const store = await storeById(db, storeId)
  const rows = await db
    .select({ r: schema.availabilityRequests, u: schema.users })
    .from(schema.availabilityRequests)
    .innerJoin(schema.users, eq(schema.users.id, schema.availabilityRequests.userId))
    .where(and(eq(schema.availabilityRequests.storeId, storeId), eq(schema.availabilityRequests.status, 'pending')))
    .orderBy(asc(schema.availabilityRequests.createdAt))
  const current = rows.length ? await db.select().from(schema.availability).where(inArray(schema.availability.userId, rows.map((x) => x.r.userId))) : []
  const out = []
  for (const { r, u } of rows) {
    out.push({
      id: r.id,
      userId: u.id,
      name: displayName(u),
      firstName: u.firstName,
      role: u.role,
      note: r.note,
      createdAt: r.createdAt,
      current: availOut(current.find((a) => a.userId === u.id)),
      requested: { days: r.days.map(normalizeDay), weekMinutes: r.weekMinutes },
      conflicts: await conflicts(db, u.id, { days: r.days.map(normalizeDay), weekMinutes: r.weekMinutes }, store.timezone),
    })
  }
  return c.json(out)
})

availabilityRoutes.post('/requests/:id/decide', async (c) => {
  const db = c.get('db')
  const env = c.env
  const user = c.get('user')
  const id = intParam(c.req.param('id'))
  const b = await body<{ approve: boolean; note?: string }>(c)
  const r = await db.query.availabilityRequests.findFirst({ where: and(eq(schema.availabilityRequests.id, id), eq(schema.availabilityRequests.status, 'pending')) })
  if (!r) fail(404, 'Request not found.')
  requireManager(user, r.storeId)
  if (r.userId === user.id) fail(403, "You can't approve your own availability change.")
  const note = (b.note ?? '').trim() || null
  if (!b.approve && !note) fail(422, 'Add a note so they know why.')
  const store = await storeById(db, r.storeId)
  const now = Date.now()
  const before = await db.query.availability.findFirst({ where: eq(schema.availability.userId, r.userId) })
  const decided = db.update(schema.availabilityRequests).set({ status: b.approve ? 'approved' : 'denied', decidedBy: user.id, decidedAt: now, decisionNote: note }).where(eq(schema.availabilityRequests.id, id))
  const log = db.insert(schema.auditLog).values(auditRow(user, { action: b.approve ? 'approve' : 'deny', entity: 'availability', entityId: id, storeId: r.storeId, before: availOut(before), after: { days: r.days, weekMinutes: r.weekMinutes }, reason: note }))
  if (b.approve) {
    const v = { days: r.days, weekMinutes: r.weekMinutes, setAt: todayIn(store.timezone), updatedAt: now }
    await db.batch([decided, log, db.insert(schema.availability).values({ userId: r.userId, ...v }).onConflictDoUpdate({ target: schema.availability.userId, set: v })])
  } else {
    await db.batch([decided, log])
  }
  await notify(env, db, [r.userId], 'availability_decision', `Your availability change was ${b.approve ? 'approved' : 'denied'}${note ? `: ${note}` : '.'}`)
  return c.json({ ok: true })
})

/** Managers can set someone's preferences for them (e.g. after a conversation). */
availabilityRoutes.put('/preferences/:userId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const userId = intParam(c.req.param('userId'))
  const target = (await usersByIds(db, [userId]))[0] ?? fail(404, 'Person not found.')
  if (target.storeId == null) fail(422, 'This person has no store.')
  requireManager(user, target.storeId)
  await savePreferences(db, userId, user.id, await body<Preferences>(c))
  return c.json({ ok: true })
})
