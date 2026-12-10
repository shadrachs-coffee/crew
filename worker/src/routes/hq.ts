import { Hono } from 'hono'
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, auditRow, body, displayName, fail, intParam, loadSettings, usersByIds, type AppEnv, type Ctx, type DB } from '../lib/core'
import { addDays, isValidDate, mondayOf, todayIn, utcToZoned, zonedToUtc } from '../../../shared/dates'
import { backOn, HQ_DAYS, hqSessions, overlapsSession, overtimeNotice, roundCoord, type HqSession } from '../../../shared/hq'
import { canHavePaidTimeOff, validateTimeOff } from '../../../shared/rules'

type Store = typeof schema.stores.$inferSelect
type PunchRow = typeof schema.punches.$inferSelect

export async function hqStore(db: DB): Promise<Store | null> {
  return (await db.query.stores.findFirst({ where: eq(schema.stores.kind, 'hq') })) ?? null
}

/** The signed-in person's HQ, or 403 if they don't work at Headquarters. */
async function requireHqMember(c: Ctx) {
  const db = c.get('db')
  const user = c.get('user')
  const hq = await hqStore(db)
  if (!hq || user.storeId !== hq.id) fail(403, 'This page is for Headquarters.')
  return { db, user, hq }
}

const hqDays = (week: string) => Array.from({ length: HQ_DAYS }, (_, i) => addDays(week, i))
function weekParam(w: string | undefined) {
  if (!isValidDate(w)) fail(400, 'Invalid week.')
  return mondayOf(w)
}

async function punchesBetween(db: DB, userIds: number[], from: number, to: number) {
  if (userIds.length === 0) return []
  return db
    .select()
    .from(schema.punches)
    .where(and(inArray(schema.punches.userId, userIds), gte(schema.punches.at, from), lt(schema.punches.at, to), isNull(schema.punches.deletedAt)))
    .orderBy(asc(schema.punches.at))
}

/** Sessions that started in the given local week, for each person. */
async function weekSessions(db: DB, hq: Store, userIds: number[], week: string, now: number) {
  const from = zonedToUtc(week, 0, hq.timezone)
  const to = zonedToUtc(addDays(week, HQ_DAYS), 0, hq.timezone)
  // A day of slack after the week so a session that runs past midnight Sunday still closes.
  const punches = await punchesBetween(db, userIds, from, to + 86_400_000)
  const out = new Map<number, HqSession<PunchRow>[]>()
  for (const id of userIds) {
    const { sessions } = hqSessions(
      punches.filter((p) => p.userId === id),
      now,
    )
    out.set(
      id,
      sessions.filter((s) => s.in.at >= from && s.in.at < to),
    )
  }
  return out
}

function sessionOut(s: HqSession<PunchRow>, tz: string, now: number, missedAfterMs: number) {
  const loc = (p: PunchRow | null) => (p && p.lat != null && p.lon != null ? { lat: p.lat, lon: p.lon } : null)
  return {
    date: utcToZoned(s.in.at, tz).date,
    inId: s.in.id,
    outId: s.out?.id ?? null,
    inAt: s.in.at,
    outAt: s.out?.at ?? null,
    minutes: s.minutes,
    open: !s.out,
    missed: !s.out && now - s.in.at > missedAfterMs,
    selfEntered: s.selfEntered,
    inLocation: loc(s.in),
    outLocation: loc(s.out),
  }
}

async function assertWeekOpen(db: DB, userId: number, storeId: number, date: string) {
  const a = await db.query.timesheetApprovals.findFirst({ where: and(eq(schema.timesheetApprovals.userId, userId), eq(schema.timesheetApprovals.storeId, storeId), eq(schema.timesheetApprovals.weekStart, mondayOf(date))) })
  if (a) fail(409, 'This week is already approved. Ask the HQ approver to reopen it before changing your time.')
}

export const hqRoutes = new Hono<AppEnv>()

// ---------------------------------------------------------------------------
// My week (any HQ member)
// ---------------------------------------------------------------------------

hqRoutes.get('/week', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const week = weekParam(c.req.query('week'))
  const days = hqDays(week)
  const now = Date.now()
  const settings = await loadSettings(db)
  const missedAfterMs = settings.timeclock.missedPunchAfterMinutes * 60_000
  const sessions = ((await weekSessions(db, hq, [user.id], week, now)).get(user.id) ?? []).map((s) => sessionOut(s, hq.timezone, now, missedAfterMs))

  // Live state and anything left open from the last three weeks.
  const recent = hqSessions(await punchesBetween(db, [user.id], now - 21 * 86_400_000, now + 60_000), now).sessions
  const openNow = recent.filter((s) => !s.out).at(-1)
  const forgotten = recent.filter((s) => !s.out && now - s.in.at > missedAfterMs).map((s) => sessionOut(s, hq.timezone, now, missedAfterMs))

  const [notes, approval, timeOff] = await Promise.all([
    db.select().from(schema.dayNotes).where(and(eq(schema.dayNotes.userId, user.id), gte(schema.dayNotes.date, days[0]), lte(schema.dayNotes.date, days[6]))),
    db.query.timesheetApprovals.findFirst({ where: and(eq(schema.timesheetApprovals.userId, user.id), eq(schema.timesheetApprovals.storeId, hq.id), eq(schema.timesheetApprovals.weekStart, week)) }),
    db
      .select({ t: schema.timeOff, firstName: schema.users.firstName, lastName: schema.users.lastName })
      .from(schema.timeOff)
      .innerJoin(schema.users, eq(schema.users.id, schema.timeOff.userId))
      .where(and(eq(schema.timeOff.storeId, hq.id), eq(schema.timeOff.status, 'approved'), lte(schema.timeOff.startDate, days[6]), gte(schema.timeOff.endDate, days[0])))
      .orderBy(asc(schema.timeOff.startDate)),
  ])
  const worked = sessions.reduce((a, s) => a + s.minutes, 0)
  const threshold = settings.scheduling.weeklyOvertimeMinutes
  return c.json({
    store: { id: hq.id, name: hq.name, timezone: hq.timezone },
    week,
    days,
    today: todayIn(hq.timezone, now),
    clockedIn: openNow ? { since: openNow.in.at, inId: openNow.in.id } : null,
    sessions,
    forgotten,
    notes: Object.fromEntries(notes.map((n) => [n.date, n.note])),
    // Mine, with type and note.
    timeOff: timeOff.filter((r) => r.t.userId === user.id).map((r) => ({ id: r.t.id, startDate: r.t.startDate, endDate: r.t.endDate, type: r.t.type, note: r.t.note })),
    // Everyone else's, so people know who's out and when they're back. No paid/unpaid or notes.
    teamOut: timeOff
      .filter((r) => r.t.userId !== user.id)
      .map((r) => ({ userId: r.t.userId, name: `${r.firstName} ${r.lastName}`, firstName: r.firstName, startDate: r.t.startDate, endDate: r.t.endDate, backOn: backOn(r.t.endDate) })),
    workedMinutes: worked,
    overtimeThreshold: threshold,
    overtime: overtimeNotice(worked, threshold),
    approved: !!approval,
  })
})

/** Clock in or out right now, from this device. */
hqRoutes.post('/clock', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const b = await body<{ action: 'clock_in' | 'clock_out'; lat?: number; lon?: number }>(c)
  if (b.action !== 'clock_in' && b.action !== 'clock_out') fail(422, 'Unknown action.')
  const now = Date.now()
  await assertWeekOpen(db, user.id, hq.id, todayIn(hq.timezone, now))
  const settings = await loadSettings(db)
  const recent = hqSessions(await punchesBetween(db, [user.id], now - 2 * 86_400_000, now + 60_000), now).sessions
  const open = recent.filter((s) => !s.out && now - s.in.at <= settings.timeclock.missedPunchAfterMinutes * 60_000).at(-1)
  if (b.action === 'clock_in' && open) fail(409, "You're already clocked in.")
  if (b.action === 'clock_out' && !open) fail(409, "You're not clocked in.")
  const [row] = await db
    .insert(schema.punches)
    .values({ userId: user.id, storeId: hq.id, type: b.action, at: now, source: 'web', lat: roundCoord(b.lat), lon: roundCoord(b.lon), createdAt: now })
    .returning()
  return c.json({ ok: true, at: row.at, located: row.lat != null })
})

/** Add time afterwards (a forgotten day, or a session clocked on paper). Shown to Corey as entered, not clocked. */
hqRoutes.post('/entries', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const b = await body<{ date: string; inMinutes: number; outMinutes: number }>(c)
  if (!isValidDate(b.date)) fail(422, 'Pick a valid day.')
  if (!Number.isInteger(b.inMinutes) || !Number.isInteger(b.outMinutes) || b.inMinutes < 0 || b.outMinutes > 1440 || b.outMinutes <= b.inMinutes)
    fail(422, 'The out time must be after the in time.')
  const now = Date.now()
  const inAt = zonedToUtc(b.date, b.inMinutes, hq.timezone)
  const outAt = zonedToUtc(b.date, b.outMinutes, hq.timezone)
  if (outAt > now + 5 * 60_000) fail(422, "You can't add time in the future.")
  await assertWeekOpen(db, user.id, hq.id, b.date)
  const existing = hqSessions(await punchesBetween(db, [user.id], inAt - 86_400_000, outAt + 86_400_000), now).sessions
  if (overlapsSession(existing, inAt, outAt, now)) fail(409, 'That overlaps time you already have that day.')
  const [i] = await db.insert(schema.punches).values({ userId: user.id, storeId: hq.id, type: 'clock_in', at: inAt, source: 'self_entry', createdAt: now }).returning()
  const [o] = await db.insert(schema.punches).values({ userId: user.id, storeId: hq.id, type: 'clock_out', at: outAt, source: 'self_entry', createdAt: now }).returning()
  await audit(db, user, { action: 'create', entity: 'punch', entityId: `${i.id},${o.id}`, storeId: hq.id, after: { date: b.date, inAt, outAt }, reason: 'Entered by employee' })
  return c.json({ ok: true })
})

/** Add the missing clock-out to a session someone forgot to end. */
hqRoutes.post('/entries/:inId/close', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const inId = intParam(c.req.param('inId'))
  const b = await body<{ outMinutes: number }>(c)
  const p = await db.query.punches.findFirst({ where: and(eq(schema.punches.id, inId), eq(schema.punches.userId, user.id), eq(schema.punches.type, 'clock_in'), isNull(schema.punches.deletedAt)) })
  if (!p) fail(404, 'Clock-in not found.')
  const now = Date.now()
  const start = utcToZoned(p.at, hq.timezone)
  if (!Number.isInteger(b.outMinutes) || b.outMinutes <= start.minutes || b.outMinutes > 1440) fail(422, 'The out time must be after you clocked in.')
  const outAt = zonedToUtc(start.date, b.outMinutes, hq.timezone)
  if (outAt > now + 5 * 60_000) fail(422, "You can't add time in the future.")
  await assertWeekOpen(db, user.id, hq.id, start.date)
  const after = await punchesBetween(db, [user.id], p.at + 1, outAt)
  if (after.length) fail(409, 'There are other punches before that time. Pick an earlier out time.')
  const later = hqSessions(await punchesBetween(db, [user.id], p.at, now + 60_000), now).sessions[0]
  if (later?.out) fail(409, 'That session is already closed.')
  const [o] = await db.insert(schema.punches).values({ userId: user.id, storeId: hq.id, type: 'clock_out', at: outAt, source: 'self_entry', createdAt: now }).returning()
  await audit(db, user, { action: 'create', entity: 'punch', entityId: o.id, storeId: hq.id, after: o, reason: 'Missing clock-out entered by employee' })
  return c.json({ ok: true })
})

/** Remove time you entered yourself. Live clock-ins stay; Corey can see and fix those. */
hqRoutes.delete('/entries/:inId', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const inId = intParam(c.req.param('inId'))
  const now = Date.now()
  const p = await db.query.punches.findFirst({ where: and(eq(schema.punches.id, inId), eq(schema.punches.userId, user.id), isNull(schema.punches.deletedAt)) })
  if (!p) fail(404, 'Time not found.')
  const s = hqSessions(await punchesBetween(db, [user.id], p.at, p.at + 2 * 86_400_000), now).sessions.find((x) => x.in.id === inId)
  if (!s) fail(404, 'Time not found.')
  const mine = [s.in, s.out].filter((x): x is PunchRow => !!x)
  if (mine.some((x) => x.source !== 'self_entry')) fail(403, 'Only time you entered yourself can be removed. Ask the HQ approver to fix clocked time.')
  await assertWeekOpen(db, user.id, hq.id, utcToZoned(p.at, hq.timezone).date)
  await db.batch([
    db.update(schema.punches).set({ deletedAt: now }).where(inArray(schema.punches.id, mine.map((x) => x.id))),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'delete', entity: 'punch', entityId: mine.map((x) => x.id).join(','), storeId: hq.id, before: mine, reason: 'Removed by employee' })),
  ])
  return c.json({ ok: true })
})

hqRoutes.put('/notes', async (c) => {
  const { db, user } = await requireHqMember(c)
  const b = await body<{ date: string; note: string }>(c)
  if (!isValidDate(b.date)) fail(422, 'Pick a valid day.')
  const note = (b.note ?? '').trim().slice(0, 4000)
  if (!note) {
    await db.delete(schema.dayNotes).where(and(eq(schema.dayNotes.userId, user.id), eq(schema.dayNotes.date, b.date)))
    return c.json({ ok: true })
  }
  const now = Date.now()
  await db
    .insert(schema.dayNotes)
    .values({ userId: user.id, date: b.date, note, updatedAt: now })
    .onConflictDoUpdate({ target: [schema.dayNotes.userId, schema.dayNotes.date], set: { note, updatedAt: now } })
  return c.json({ ok: true })
})

/** HQ time off is recorded, not requested: it's approved as soon as it's entered. */
hqRoutes.post('/time-off', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const b = await body<{ startDate: string; endDate: string; type: 'paid' | 'unpaid'; note?: string }>(c)
  const errors = validateTimeOff(b)
  if (errors.length) fail(422, errors[0])
  const me = (await usersByIds(db, [user.id]))[0]
  if (b.type === 'paid' && !canHavePaidTimeOff(me, true)) fail(422, 'Paid time off isn’t available for you.')
  const overlapping = await db
    .select()
    .from(schema.timeOff)
    .where(and(eq(schema.timeOff.userId, user.id), inArray(schema.timeOff.status, ['pending', 'approved']), lte(schema.timeOff.startDate, b.endDate), gte(schema.timeOff.endDate, b.startDate)))
  if (overlapping.length) fail(409, 'You already have time off on some of those days.')
  const now = Date.now()
  const [row] = await db
    .insert(schema.timeOff)
    .values({ userId: user.id, storeId: hq.id, startDate: b.startDate, endDate: b.endDate, type: b.type, note: b.note?.trim() || null, status: 'approved', createdBy: user.id, createdAt: now, decidedBy: user.id, decidedAt: now, decisionNote: 'Headquarters: recorded by employee' })
    .returning()
  await audit(db, user, { action: 'create', entity: 'time_off', entityId: row.id, storeId: hq.id, after: row })
  return c.json(row)
})

/** My time off: upcoming first, then the last 90 days. */
hqRoutes.get('/time-off', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const today = todayIn(hq.timezone, Date.now())
  const rows = await db
    .select()
    .from(schema.timeOff)
    .where(and(eq(schema.timeOff.userId, user.id), eq(schema.timeOff.storeId, hq.id), eq(schema.timeOff.status, 'approved'), gte(schema.timeOff.endDate, addDays(today, -90))))
    .orderBy(asc(schema.timeOff.startDate))
  const out = rows.map((r) => ({ id: r.id, startDate: r.startDate, endDate: r.endDate, type: r.type, note: r.note, days: Math.round((Date.parse(r.endDate) - Date.parse(r.startDate)) / 86_400_000) + 1 }))
  return c.json({ today, upcoming: out.filter((r) => r.endDate >= today), past: out.filter((r) => r.endDate < today).reverse() })
})

hqRoutes.post('/time-off/:id/cancel', async (c) => {
  const { db, user, hq } = await requireHqMember(c)
  const id = intParam(c.req.param('id'))
  const row = await db.query.timeOff.findFirst({ where: and(eq(schema.timeOff.id, id), eq(schema.timeOff.userId, user.id), eq(schema.timeOff.storeId, hq.id), ne(schema.timeOff.status, 'cancelled')) })
  if (!row) fail(404, 'Time off not found.')
  await db.update(schema.timeOff).set({ status: 'cancelled' }).where(eq(schema.timeOff.id, id))
  await audit(db, user, { action: 'cancel', entity: 'time_off', entityId: id, storeId: hq.id, before: row })
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// HQ timesheets (the accountant approves; admins can look)
// ---------------------------------------------------------------------------

async function requireHqTimesheets(c: Ctx) {
  const db = c.get('db')
  const user = c.get('user')
  const hq = (await hqStore(db)) ?? fail(404, 'There is no Headquarters yet.')
  const settings = await loadSettings(db)
  const approverId = settings.hq.timesheetApproverId
  // Admins see everything; the accountant who approves HQ hours sees them too.
  if (user.access !== 'admin' && (approverId == null || user.id !== approverId)) fail(403, 'Only admins and the HQ timesheet approver can see this.')
  return { db, user, hq, settings, canApprove: user.id === approverId, approverId }
}

export async function hqTimesheet(db: DB, hq: Store, week: string, missedAfterMs: number) {
  const now = Date.now()
  const days = hqDays(week)
  const people = await db.select().from(schema.users).where(eq(schema.users.storeId, hq.id)).orderBy(asc(schema.users.lastName))
  const ids = people.map((p) => p.id)
  const [byUser, approvals, timeOff, notes] = await Promise.all([
    weekSessions(db, hq, ids, week, now),
    ids.length ? db.select().from(schema.timesheetApprovals).where(and(eq(schema.timesheetApprovals.storeId, hq.id), eq(schema.timesheetApprovals.weekStart, week))) : [],
    ids.length
      ? db.select().from(schema.timeOff).where(and(eq(schema.timeOff.storeId, hq.id), eq(schema.timeOff.status, 'approved'), lte(schema.timeOff.startDate, days[6]), gte(schema.timeOff.endDate, days[0])))
      : [],
    ids.length ? db.select().from(schema.dayNotes).where(and(inArray(schema.dayNotes.userId, ids), gte(schema.dayNotes.date, days[0]), lte(schema.dayNotes.date, days[6]))) : [],
  ])
  const approverIds = [...new Set(approvals.map((a) => a.approvedBy))]
  const approvers = new Map((await usersByIds(db, approverIds)).map((u) => [u.id, u]))
  const rows = people
    .map((p) => {
      const sessions = (byUser.get(p.id) ?? []).map((s) => sessionOut(s, hq.timezone, now, missedAfterMs))
      const worked = sessions.reduce((a, s) => a + s.minutes, 0)
      const approval = approvals.find((a) => a.userId === p.id)
      return {
        userId: p.id,
        name: displayName(p),
        active: p.active,
        workedMinutes: worked,
        byDay: days.map((d) => sessions.filter((s) => s.date === d).reduce((a, s) => a + s.minutes, 0)),
        sessions,
        selfEnteredCount: sessions.filter((s) => s.selfEntered).length,
        openCount: sessions.filter((s) => s.open).length,
        missedCount: sessions.filter((s) => s.missed).length,
        timeOff: timeOff.filter((t) => t.userId === p.id).map((t) => ({ startDate: t.startDate, endDate: t.endDate, type: t.type, note: t.note })),
        notes: Object.fromEntries(notes.filter((n) => n.userId === p.id).map((n) => [n.date, n.note])),
        approved: approval ? { at: approval.approvedAt, minutes: approval.workedMinutes, by: approvers.get(approval.approvedBy) ? displayName(approvers.get(approval.approvedBy)!) : null } : null,
      }
    })
    .filter((r) => r.active || r.workedMinutes > 0)
  return { days, rows }
}

hqRoutes.get('/timesheets', async (c) => {
  const { db, hq, settings, canApprove, approverId } = await requireHqTimesheets(c)
  const week = weekParam(c.req.query('week'))
  const approver = approverId ? (await usersByIds(db, [approverId]))[0] : null
  const ts = await hqTimesheet(db, hq, week, settings.timeclock.missedPunchAfterMinutes * 60_000)
  return c.json({
    store: { id: hq.id, name: hq.name, timezone: hq.timezone },
    week,
    ...ts,
    overtimeThreshold: settings.scheduling.weeklyOvertimeMinutes,
    canApprove,
    approverName: approver ? displayName(approver) : null,
  })
})

hqRoutes.post('/timesheets/approve', async (c) => {
  const { db, user, hq, settings, canApprove } = await requireHqTimesheets(c)
  if (!canApprove) fail(403, 'Only the HQ timesheet approver can approve Headquarters hours.')
  const b = await body<{ week: string; userIds: number[]; reopen?: boolean }>(c)
  const week = weekParam(b.week)
  const userIds = (b.userIds ?? []).map((id) => intParam(String(id), 'person'))
  if (b.reopen) {
    await db.batch([
      ...userIds.map((uid) => db.delete(schema.timesheetApprovals).where(and(eq(schema.timesheetApprovals.userId, uid), eq(schema.timesheetApprovals.storeId, hq.id), eq(schema.timesheetApprovals.weekStart, week)))),
      db.insert(schema.auditLog).values(auditRow(user, { action: 'reopen', entity: 'timesheet', entityId: `${hq.id}:${week}`, storeId: hq.id, after: { userIds } })),
    ] as never)
    return c.json({ ok: true })
  }
  const ts = await hqTimesheet(db, hq, week, settings.timeclock.missedPunchAfterMinutes * 60_000)
  const rows = ts.rows.filter((r) => userIds.includes(r.userId) && !r.approved)
  const blocked = rows.filter((r) => r.openCount > 0)
  if (blocked.length) fail(409, `Still clocked in or missing a clock-out: ${blocked.map((r) => r.name).join(', ')}.`)
  if (rows.length === 0) return c.json({ ok: true, approved: 0 })
  const now = Date.now()
  await db.batch([
    ...rows.map((r) => db.insert(schema.timesheetApprovals).values({ userId: r.userId, storeId: hq.id, weekStart: week, approvedBy: user.id, approvedAt: now, workedMinutes: r.workedMinutes })),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'approve', entity: 'timesheet', entityId: `${hq.id}:${week}`, storeId: hq.id, after: rows.map((r) => ({ userId: r.userId, workedMinutes: r.workedMinutes })) })),
  ] as never)
  return c.json({ ok: true, approved: rows.length })
})
