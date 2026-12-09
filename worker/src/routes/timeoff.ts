import { Hono } from 'hono'
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { auditRow, audit, body, displayName, fail, intParam, requireManager, storeById, usersByIds, type AppEnv } from '../lib/core'
import { notify } from '../lib/sms'
import { fmtDate } from '../../../shared/dates'
import { canHavePaidTimeOff, canManageStore, validateTimeOff } from '../../../shared/rules'
import { shiftOut } from './schedule'

export const timeOffRoutes = new Hono<AppEnv>()

timeOffRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  const status = c.req.query('status') as 'pending' | 'approved' | 'denied' | undefined
  const rows = await db
    .select()
    .from(schema.timeOff)
    .where(status ? and(eq(schema.timeOff.storeId, storeId), eq(schema.timeOff.status, status)) : eq(schema.timeOff.storeId, storeId))
    .orderBy(status === 'pending' ? schema.timeOff.startDate : desc(schema.timeOff.startDate))
    .limit(200)
  const people = new Map((await usersByIds(db, [...new Set(rows.flatMap((r) => [r.userId, r.createdBy, r.decidedBy ?? r.userId]))])).map((u) => [u.id, u]))
  const minDate = rows.reduce((m, r) => (r.startDate < m ? r.startDate : m), '9999-12-31')
  const maxDate = rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), '0000-01-01')
  const shifts = rows.length
    ? await db.select().from(schema.shifts).where(and(inArray(schema.shifts.userId, [...new Set(rows.map((r) => r.userId))]), gte(schema.shifts.date, minDate), lte(schema.shifts.date, maxDate)))
    : []
  return c.json(
    rows.map((r) => ({
      ...r,
      name: people.get(r.userId) ? displayName(people.get(r.userId)!) : '?',
      createdByName: r.createdBy !== r.userId && people.get(r.createdBy) ? displayName(people.get(r.createdBy)!) : null,
      decidedByName: r.decidedBy && people.get(r.decidedBy) ? displayName(people.get(r.decidedBy)!) : null,
      conflicts: shifts.filter((s) => s.userId === r.userId && s.date >= r.startDate && s.date <= r.endDate).map((s) => shiftOut(s, store.timezone)),
    })),
  )
})

timeOffRoutes.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ userId?: number; startDate: string; endDate: string; type: 'paid' | 'unpaid'; note?: string }>(c)
  const targetId = b.userId ? intParam(String(b.userId), 'person') : user.id
  const target = await db.query.users.findFirst({ where: eq(schema.users.id, targetId) })
  if (!target || target.storeId == null) fail(422, 'Time off is for people with a home store.')
  if (targetId !== user.id && !canManageStore(user, target.storeId)) fail(403, 'Managers can enter requests for their own team only.')
  const errors = validateTimeOff(b)
  if (errors.length) fail(422, errors[0])
  if (b.type === 'paid' && !canHavePaidTimeOff(target)) fail(422, 'Paid time off is for managers and above. Request unpaid time off instead.')
  const overlapping = await db
    .select()
    .from(schema.timeOff)
    .where(and(eq(schema.timeOff.userId, targetId), inArray(schema.timeOff.status, ['pending', 'approved']), lte(schema.timeOff.startDate, b.endDate), gte(schema.timeOff.endDate, b.startDate)))
  if (overlapping.length) fail(409, 'There is already a request covering some of those days.')
  const [row] = await db
    .insert(schema.timeOff)
    .values({ userId: targetId, storeId: target.storeId, startDate: b.startDate, endDate: b.endDate, type: b.type, note: b.note?.trim() || null, createdBy: user.id, createdAt: Date.now() })
    .returning()
  return c.json(row)
})

timeOffRoutes.post('/:id/decide', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const id = intParam(c.req.param('id'))
  const req = await db.query.timeOff.findFirst({ where: eq(schema.timeOff.id, id) })
  if (!req) fail(404, 'Request not found.')
  requireManager(user, req.storeId)
  if (req.userId === user.id && user.access !== 'admin') fail(403, 'Someone else has to decide your own request.')
  if (req.status !== 'pending') fail(409, 'This request was already decided.')
  const b = await body<{ approve: boolean; removeShifts?: boolean; note?: string }>(c)
  const now = Date.now()
  const status = b.approve ? 'approved' : 'denied'
  const ops = [
    db.update(schema.timeOff).set({ status, decidedBy: user.id, decidedAt: now, decisionNote: b.note?.trim() || null }).where(eq(schema.timeOff.id, id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: status, entity: 'time_off', entityId: id, storeId: req.storeId, before: { status: 'pending' }, after: { status, removeShifts: !!b.removeShifts }, reason: b.note ?? null })),
  ]
  let removed = 0
  if (b.approve && b.removeShifts) {
    const conflicts = await db
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(and(eq(schema.shifts.userId, req.userId), gte(schema.shifts.date, req.startDate), lte(schema.shifts.date, req.endDate)))
    removed = conflicts.length
    if (removed) {
      ops.push(db.delete(schema.shifts).where(inArray(schema.shifts.id, conflicts.map((x) => x.id))) as never)
      // Any published week that lost shifts is now "edited since publishing".
      ops.push(db.update(schema.weeks).set({ editedSincePublish: true }).where(and(eq(schema.weeks.storeId, req.storeId), eq(schema.weeks.status, 'published'), gte(schema.weeks.weekStart, addDaysSafe(req.startDate, -6)), lte(schema.weeks.weekStart, req.endDate))) as never)
    }
  }
  await db.batch(ops as never)
  const range = req.startDate === req.endDate ? fmtDate(req.startDate) : `${fmtDate(req.startDate)}–${fmtDate(req.endDate)}`
  c.executionCtx.waitUntil(notify(c.env, db, [req.userId], 'time_off_decision', `Your time off for ${range} was ${status}.${b.note?.trim() ? ` Note: ${b.note.trim()}` : ''}`))
  return c.json({ ok: true, removed })
})

timeOffRoutes.post('/:id/cancel', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const id = intParam(c.req.param('id'))
  const req = await db.query.timeOff.findFirst({ where: eq(schema.timeOff.id, id) })
  if (!req) fail(404, 'Request not found.')
  const isOwner = req.userId === user.id
  if (!isOwner && !canManageStore(user, req.storeId)) fail(403, "You can't cancel this request.")
  if (isOwner && !canManageStore(user, req.storeId) && req.status !== 'pending') fail(409, 'Ask your manager to cancel an approved request.')
  if (req.status === 'cancelled' || req.status === 'denied') fail(409, 'This request is already closed.')
  await db.update(schema.timeOff).set({ status: 'cancelled' }).where(eq(schema.timeOff.id, id))
  if (req.status === 'approved') await audit(db, user, { action: 'cancel', entity: 'time_off', entityId: id, storeId: req.storeId, before: { status: req.status }, after: { status: 'cancelled' } })
  return c.json({ ok: true })
})

function addDaysSafe(d: string, n: number) {
  const dt = new Date(d + 'T00:00:00Z')
  dt.setUTCDate(dt.getUTCDate() + n)
  return dt.toISOString().slice(0, 10)
}
