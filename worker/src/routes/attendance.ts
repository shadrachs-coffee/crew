// Attendance page (docs/attendance.md): review late clock-ins and no clock-ins (log to the record, or disregard
// with a reason), the 90-day attendance record with managers' notes, and Touchpoint timecard problems.
// Store managers and above. A store manager's own flags and record are for their regional manager.
import { Hono } from 'hono'
import { and, desc, eq, gte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, auditRow, body, displayName, fail, intParam, requireManager, storeById, usersByIds, type AppEnv, type CurrentUser, type DB } from '../lib/core'
import { DISREGARD_LABEL, RECORD_DAYS, logText, validateDisregard, type DisregardReason, type FlagStatus } from '../../../shared/attendance'
import { addDays, isValidDate, todayIn } from '../../../shared/dates'

export const attendanceRoutes = new Hono<AppEnv>()

type Flag = typeof schema.attendanceFlags.$inferSelect

/** Managers and above for the store; a store manager doesn't review their own. */
function requireReviewer(user: CurrentUser, storeId: number, personId: number) {
  requireManager(user, storeId)
  if (user.access === 'manager' && personId === user.id) fail(403, 'Your regional manager reviews your own attendance.')
}

async function getFlag(db: DB, id: number) {
  const f = await db.query.attendanceFlags.findFirst({ where: eq(schema.attendanceFlags.id, id) })
  if (!f) fail(404, 'Flag not found.')
  return f
}

const names = async (db: DB, ids: number[]) => new Map((await usersByIds(db, [...new Set(ids)])).map((u) => [u.id, u]))

attendanceRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  const today = todayIn(store.timezone)
  const since = addDays(today, -RECORD_DAYS)
  const [flags, logs, tcFlags, lastImport] = await Promise.all([
    db.select().from(schema.attendanceFlags).where(and(eq(schema.attendanceFlags.storeId, storeId), gte(schema.attendanceFlags.date, since))).orderBy(desc(schema.attendanceFlags.date), desc(schema.attendanceFlags.scheduledAt)),
    db.select({ userId: schema.attendanceLog.userId }).from(schema.attendanceLog).where(and(eq(schema.attendanceLog.storeId, storeId), gte(schema.attendanceLog.date, since))),
    db.select().from(schema.touchpointFlags).where(and(eq(schema.touchpointFlags.storeId, storeId), gte(schema.touchpointFlags.date, addDays(today, -30)))).orderBy(desc(schema.touchpointFlags.date)),
    db.query.touchpointImports.findFirst({ where: and(eq(schema.touchpointImports.storeId, storeId), eq(schema.touchpointImports.kind, 'timecards')), orderBy: desc(schema.touchpointImports.toDate) }),
  ])
  const mine = flags.filter((f) => !(user.access === 'manager' && f.userId === user.id))
  // Open flags of any age stay on "To review"; reviewed ones show for 90 days.
  const open = await db.select().from(schema.attendanceFlags).where(and(eq(schema.attendanceFlags.storeId, storeId), eq(schema.attendanceFlags.status, 'open')))
  const openMine = open.filter((f) => !(user.access === 'manager' && f.userId === user.id))
  const people = await names(db, [...mine, ...openMine].flatMap((f) => [f.userId, f.decidedBy ?? f.userId]).concat(tcFlags.flatMap((f) => (f.userId ? [f.userId] : []))))
  const entries = new Map<number, number>()
  for (const l of logs) entries.set(l.userId, (entries.get(l.userId) ?? 0) + 1)
  const out = (f: Flag) => {
    const p = people.get(f.userId)
    return { ...f, name: p ? displayName(p) : '?', role: p?.role ?? null, entries90: entries.get(f.userId) ?? 0, decidedByName: f.decidedBy && people.get(f.decidedBy) ? displayName(people.get(f.decidedBy)!) : null, logText: logText(f, store.timezone) }
  }
  const reviewed = (s: FlagStatus) => mine.filter((f) => f.status === s)
  return c.json({
    timezone: store.timezone,
    today,
    counts: { open: openMine.length, logged: reviewed('logged').length, disregarded: reviewed('disregarded').length },
    open: openMine.sort((a, b) => b.date.localeCompare(a.date) || b.scheduledAt - a.scheduledAt).map(out),
    logged: reviewed('logged').map(out),
    disregarded: reviewed('disregarded').map(out),
    timecardFlags: tcFlags.filter((f) => !(user.access === 'manager' && f.userId === user.id)).map((f) => ({ id: f.id, date: f.date, kind: f.kind, text: f.text, name: f.userId && people.get(f.userId) ? displayName(people.get(f.userId)!) : null })),
    lastImport: lastImport ? { toDate: lastImport.toDate, at: lastImport.createdAt } : null,
  })
})

attendanceRoutes.post('/flags/:id/log', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const f = await getFlag(db, intParam(c.req.param('id')))
  requireReviewer(user, f.storeId, f.userId)
  if (f.status !== 'open') fail(409, 'That flag was already reviewed.')
  const b = await body<{ text: string; comment?: string }>(c)
  const text = b.text?.trim()
  if (!text) fail(422, "The log entry can't be empty.")
  const now = Date.now()
  const [entry] = await db.batch([
    db.insert(schema.attendanceLog).values({ userId: f.userId, storeId: f.storeId, date: f.date, kind: f.kind, text, comment: b.comment?.trim() || null, flagId: f.id, createdBy: user.id, createdAt: now }).returning(),
    db.update(schema.attendanceFlags).set({ status: 'logged', decidedBy: user.id, decidedAt: now }).where(eq(schema.attendanceFlags.id, f.id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'attendance.log', entity: 'attendance_flag', entityId: f.id, storeId: f.storeId, before: { status: f.status }, after: { status: 'logged', text, comment: b.comment?.trim() || null } })),
  ])
  return c.json({ ok: true, entryId: entry[0].id })
})

attendanceRoutes.post('/flags/:id/disregard', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const f = await getFlag(db, intParam(c.req.param('id')))
  requireReviewer(user, f.storeId, f.userId)
  if (f.status !== 'open') fail(409, 'That flag was already reviewed.')
  const b = await body<{ reason: string; note: string }>(c)
  const why = validateDisregard(b.reason ?? '', b.note ?? '')
  if (why) fail(422, why)
  await db.update(schema.attendanceFlags).set({ status: 'disregarded', disregardReason: b.reason as DisregardReason, disregardNote: b.note.trim(), decidedBy: user.id, decidedAt: Date.now() }).where(eq(schema.attendanceFlags.id, f.id))
  await audit(db, user, { action: 'attendance.disregard', entity: 'attendance_flag', entityId: f.id, storeId: f.storeId, before: { status: f.status }, after: { status: 'disregarded', reason: b.reason }, reason: `${DISREGARD_LABEL[b.reason as DisregardReason]}: ${b.note.trim()}` })
  return c.json({ ok: true })
})

/** Undo a review: back to To review, and its log entry (if any) comes off the record. */
attendanceRoutes.post('/flags/:id/reopen', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const f = await getFlag(db, intParam(c.req.param('id')))
  requireReviewer(user, f.storeId, f.userId)
  if (f.status === 'open') fail(409, 'That flag is already waiting for review.')
  const b = await body<{ reason?: string }>(c).catch(() => ({}) as { reason?: string })
  await db.batch([
    db.delete(schema.attendanceLog).where(eq(schema.attendanceLog.flagId, f.id)),
    db.update(schema.attendanceFlags).set({ status: 'open', disregardReason: null, disregardNote: null, decidedBy: null, decidedAt: null }).where(eq(schema.attendanceFlags.id, f.id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'attendance.reopen', entity: 'attendance_flag', entityId: f.id, storeId: f.storeId, before: { status: f.status, disregardReason: f.disregardReason, disregardNote: f.disregardNote }, after: { status: 'open' }, reason: b.reason?.trim() || null })),
  ])
  return c.json({ ok: true })
})

/** Everyone with record entries in the last 90 days, most first. */
attendanceRoutes.get('/record', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  const since = addDays(todayIn(store.timezone), -RECORD_DAYS)
  const rows = (await db.select().from(schema.attendanceLog).where(and(eq(schema.attendanceLog.storeId, storeId), gte(schema.attendanceLog.date, since)))).filter((l) => !(user.access === 'manager' && l.userId === user.id))
  const people = await names(db, rows.map((r) => r.userId))
  const by = new Map<number, typeof rows>()
  for (const r of rows) by.set(r.userId, [...(by.get(r.userId) ?? []), r])
  return c.json(
    [...by.entries()]
      .map(([userId, es]) => ({
        userId,
        name: people.get(userId) ? displayName(people.get(userId)!) : '?',
        role: people.get(userId)?.role ?? null,
        count: es.length,
        late: es.filter((e) => e.kind === 'late').length,
        noShow: es.filter((e) => e.kind === 'no_show').length,
        notes: es.filter((e) => e.kind === 'note').length,
        lastDate: es.map((e) => e.date).sort().pop()!,
      }))
      .sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate)),
  )
})

/** One person's record. 90 days unless ?all=1 (records are kept for good). */
attendanceRoutes.get('/record/:userId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const p = await db.query.users.findFirst({ where: eq(schema.users.id, intParam(c.req.param('userId'), 'person')) })
  if (!p || p.storeId == null) fail(404, 'Person not found.')
  requireReviewer(user, p.storeId, p.id)
  const store = await storeById(db, p.storeId)
  const today = todayIn(store.timezone)
  const all = c.req.query('all') === '1'
  const rows = await db
    .select()
    .from(schema.attendanceLog)
    .where(all ? eq(schema.attendanceLog.userId, p.id) : and(eq(schema.attendanceLog.userId, p.id), gte(schema.attendanceLog.date, addDays(today, -RECORD_DAYS))))
    .orderBy(desc(schema.attendanceLog.date), desc(schema.attendanceLog.createdAt))
  const people = await names(db, rows.map((r) => r.createdBy))
  const older = all ? 0 : (await db.select({ id: schema.attendanceLog.id }).from(schema.attendanceLog).where(eq(schema.attendanceLog.userId, p.id))).length - rows.length
  return c.json({
    person: { id: p.id, name: displayName(p), role: p.role },
    entries: rows.map((r) => ({ ...r, createdByName: people.get(r.createdBy) ? displayName(people.get(r.createdBy)!) : '?' })),
    older,
  })
})

attendanceRoutes.post('/record/:userId/note', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const p = await db.query.users.findFirst({ where: eq(schema.users.id, intParam(c.req.param('userId'), 'person')) })
  if (!p || p.storeId == null) fail(404, 'Person not found.')
  requireReviewer(user, p.storeId, p.id)
  const b = await body<{ date: string; text: string; comment?: string }>(c)
  const store = await storeById(db, p.storeId)
  if (!isValidDate(b.date) || b.date > todayIn(store.timezone)) fail(422, 'Pick a date that has already happened.')
  if (!b.text?.trim()) fail(422, 'Write what happened.')
  const [row] = await db
    .insert(schema.attendanceLog)
    .values({ userId: p.id, storeId: p.storeId, date: b.date, kind: 'note', text: b.text.trim(), comment: b.comment?.trim() || null, flagId: null, createdBy: user.id, createdAt: Date.now() })
    .returning()
  await audit(db, user, { action: 'attendance.note', entity: 'user', entityId: p.id, storeId: p.storeId, after: { date: b.date, text: row.text, comment: row.comment } })
  return c.json(row)
})
