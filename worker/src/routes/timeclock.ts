import { Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import {
  audit,
  auditRow,
  body,
  displayName,
  fail,
  hashPin,
  intParam,
  loadSettings,
  randomToken,
  requireManager,
  sha256,
  storeById,
  usersByIds,
  type AppEnv,
  type Ctx,
  type DB,
  type Env,
} from '../lib/core'
import { notify } from '../lib/sms'
import { PUNCH_LABEL, PUNCH_TYPES, type PunchType, type Settings } from '../../../shared/constants'
import { addDays, fmtDate, fmtTimeIn, isValidDate, mondayOf, todayIn, utcToZoned, weekDays, zonedToUtc } from '../../../shared/dates'
import { allowedActions, buildSessions, clockState, isMissedPunch, isValidPin, overtimeMinutes, shiftMinutes, type WorkSession } from '../../../shared/rules'


/** Manager access to a store. Headquarters has no manager: admins and the HQ approver (the accountant) handle its hours. */
async function requireStore(c: Ctx, storeId: number) {
  const user = c.get('user')
  const store = await c.get('db').query.stores.findFirst({ where: eq(schema.stores.id, storeId) })
  if (store?.kind === 'hq') {
    if (user.access !== 'admin' && (await loadSettings(c.get('db'))).hq.timesheetApproverId !== user.id) fail(403, 'Only admins and the HQ timesheet approver can see Headquarters hours.')
    return
  }
  requireManager(user, storeId)
}

/**
 * Store settings beyond Shop layout (tablets, payroll export) are for Regional Managers and Admins only
 * (decided by Dustin, Dec 11, 2026). Headquarters keeps its own rule (admins and the HQ approver).
 */
async function requireStoreSettings(c: Ctx, storeId: number) {
  await requireStore(c, storeId)
  const store = await c.get('db').query.stores.findFirst({ where: eq(schema.stores.id, storeId) })
  if (store?.kind !== 'hq' && c.get('user').access === 'manager') fail(403, 'Only regional managers and admins can do that.')
}

export const DEVICE_COOKIE = 'crew_device'
type Store = typeof schema.stores.$inferSelect
type PunchRow = typeof schema.punches.$inferSelect

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

async function punchesFor(db: DB, where: { userIds?: number[]; storeId?: number }, fromMs: number, toMs: number) {
  const conds = [gte(schema.punches.at, fromMs), lt(schema.punches.at, toMs), isNull(schema.punches.deletedAt)]
  if (where.userIds) conds.push(inArray(schema.punches.userId, where.userIds))
  if (where.storeId) conds.push(eq(schema.punches.storeId, where.storeId))
  return db.select().from(schema.punches).where(and(...conds)).orderBy(asc(schema.punches.at))
}

function weekRangeMs(week: string, tz: string) {
  // Monday 00:00 to Sunday 00:00 local, with a day of slack on each side for sessions that straddle midnight.
  return { from: zonedToUtc(week, 0, tz) - 86_400_000, to: zonedToUtc(addDays(week, 6), 0, tz) + 86_400_000 }
}

function sessionsByUser(punches: PunchRow[], now: number) {
  const byUser = new Map<number, PunchRow[]>()
  for (const p of punches) byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p])
  const out = new Map<number, ReturnType<typeof buildSessions>>()
  for (const [uid, ps] of byUser) out.set(uid, buildSessions(ps, now))
  return out
}

function sessionOut(s: WorkSession, tz: string, now: number, settings: Settings) {
  return {
    date: utcToZoned(s.clockIn, tz).date,
    clockIn: s.clockIn,
    clockOut: s.clockOut,
    breaks: s.breaks,
    workedMinutes: s.workedMinutes,
    unpaidBreakMinutes: s.unpaidBreakMinutes,
    paidBreakMinutes: s.paidBreakMinutes,
    open: s.open,
    issues: s.issues,
    missed: isMissedPunch(s, now, settings),
  }
}

/** Timesheet for one store-week: scheduled vs actual per person. */
export async function buildTimesheet(db: DB, store: Store, week: string, onlyUserId?: number) {
  const settings = await loadSettings(db)
  const now = Date.now()
  const days = weekDays(week)
  const { from, to } = weekRangeMs(week, store.timezone)
  const people = onlyUserId
    ? await usersByIds(db, [onlyUserId])
    : await db.select().from(schema.users).where(eq(schema.users.storeId, store.id))
  const ids = people.map((p) => p.id)
  if (ids.length === 0) return { week, days, rows: [], settings }
  const [punches, shifts, approvals] = await Promise.all([
    punchesFor(db, { userIds: ids, storeId: store.id }, from, to),
    db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, store.id), inArray(schema.shifts.userId, ids), gte(schema.shifts.date, days[0]), lte(schema.shifts.date, days[5]))),
    db.select().from(schema.timesheetApprovals).where(and(eq(schema.timesheetApprovals.storeId, store.id), eq(schema.timesheetApprovals.weekStart, week))),
  ])
  const sessions = sessionsByUser(punches, now)
  const rows = people
    .map((p) => {
      const ss = (sessions.get(p.id)?.sessions ?? []).map((s) => sessionOut(s, store.timezone, now, settings)).filter((s) => s.date >= days[0] && s.date <= addDays(days[0], 6))
      const orphans = (sessions.get(p.id)?.orphans ?? []).filter((o) => o.at >= zonedToUtc(week, 0, store.timezone))
      const scheduled = shifts.filter((s) => s.userId === p.id)
      const worked = ss.reduce((a, s) => a + s.workedMinutes, 0)
      const approval = approvals.find((a) => a.userId === p.id)
      return {
        userId: p.id,
        name: displayName(p),
        role: p.role,
        active: p.active,
        scheduledMinutes: scheduled.reduce((a, s) => a + shiftMinutes(s), 0),
        workedMinutes: worked,
        overtimeMinutes: overtimeMinutes(worked, settings),
        byDay: days.map((d) => ({
          date: d,
          scheduledMinutes: scheduled.filter((s) => s.date === d).reduce((a, s) => a + shiftMinutes(s), 0),
          workedMinutes: ss.filter((s) => s.date === d).reduce((a, s) => a + s.workedMinutes, 0),
        })),
        sessions: ss,
        orphanPunches: orphans.length,
        needsFix: ss.some((s) => s.missed) || orphans.length > 0,
        approved: approval ? { at: approval.approvedAt, minutes: approval.workedMinutes } : null,
      }
    })
    .filter((r) => r.active || r.workedMinutes > 0 || r.scheduledMinutes > 0)
  return { week, days, rows, settings }
}

/** Sessions needing a manager: open too long, or out-of-order punches. Looks back two weeks. */
export async function missedPunches(db: DB, store: Store) {
  const settings = await loadSettings(db)
  const now = Date.now()
  const punches = await punchesFor(db, { storeId: store.id }, now - 21 * 86_400_000, now + 60_000)
  const people = new Map((await usersByIds(db, [...new Set(punches.map((p) => p.userId))])).map((u) => [u.id, u]))
  const out: { userId: number; name: string; date: string; clockIn: number | null; problem: string }[] = []
  for (const [uid, { sessions, orphans }] of sessionsByUser(punches, now)) {
    const name = people.get(uid) ? displayName(people.get(uid)!) : '?'
    for (const s of sessions) {
      if (!isMissedPunch(s, now, settings)) continue
      out.push({ userId: uid, name, date: utcToZoned(s.clockIn, store.timezone).date, clockIn: s.clockIn, problem: s.issues[0] ?? (s.breaks.some((b) => b.end == null) ? 'Break never ended' : 'Never clocked out') })
    }
    for (const o of orphans) out.push({ userId: uid, name, date: utcToZoned(o.at, store.timezone).date, clockIn: null, problem: `${PUNCH_LABEL[o.type]} without clocking in` })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

// ---------------------------------------------------------------------------
// Kiosk (store tablet). Authenticated by a device cookie, not a person.
// ---------------------------------------------------------------------------

const failedPins = new Map<string, { count: number; until: number }>()

async function deviceStore(c: Ctx) {
  const token = getCookie(c, DEVICE_COOKIE)
  if (!token) return null
  const db = c.get('db')
  const dev = await db.query.devices.findFirst({ where: and(eq(schema.devices.id, await sha256(token)), isNull(schema.devices.revokedAt)) })
  if (!dev) return null
  return { device: dev, store: await storeById(db, dev.storeId) }
}

async function personByPin(env: Env, db: DB, storeId: number, pin: string) {
  const hash = await hashPin(env, storeId, pin)
  return db.query.users.findFirst({ where: and(eq(schema.users.storeId, storeId), eq(schema.users.pinHash, hash), eq(schema.users.active, true)) })
}

function throttle(deviceId: string) {
  const f = failedPins.get(deviceId)
  if (f && f.until > Date.now()) fail(429, 'Too many wrong PINs. Wait a minute and try again.')
}
function recordFail(deviceId: string) {
  const f = failedPins.get(deviceId) ?? { count: 0, until: 0 }
  f.count++
  if (f.count >= 5) {
    f.until = Date.now() + 60_000
    f.count = 0
  }
  failedPins.set(deviceId, f)
}

export const kioskRoutes = new Hono<AppEnv>()

kioskRoutes.get('/', async (c) => {
  const d = await deviceStore(c)
  if (!d) return c.json({ registered: false })
  return c.json({ registered: true, store: { id: d.store.id, name: d.store.name, timezone: d.store.timezone }, deviceName: d.device.name })
})

/** Look up who a PIN belongs to and what they can do next. */
kioskRoutes.post('/lookup', async (c) => {
  const d = (await deviceStore(c)) ?? fail(401, 'This tablet isn’t registered.')
  throttle(d.device.id)
  const { pin } = await body<{ pin: string }>(c)
  if (!isValidPin(pin)) fail(422, 'Enter your 4–6 digit PIN.')
  const db = c.get('db')
  const person = await personByPin(c.env, db, d.store.id, pin)
  if (!person) {
    recordFail(d.device.id)
    fail(404, "That PIN didn't match anyone at this store.")
  }
  failedPins.delete(d.device.id)
  const now = Date.now()
  const recent = await punchesFor(db, { userIds: [person.id] }, now - 2 * 86_400_000, now + 60_000)
  const state = clockState(recent)
  const today = todayIn(d.store.timezone)
  const shift = await db.query.shifts.findFirst({ where: and(eq(schema.shifts.userId, person.id), eq(schema.shifts.date, today), eq(schema.shifts.storeId, d.store.id)) })
  const settings = await loadSettings(db)
  return c.json({
    firstName: person.firstName,
    state,
    actions: allowedActions(state),
    since: recent.at(-1)?.at ?? null,
    shift: shift ? { start: fmtTimeIn(shift.startsAt, d.store.timezone), end: fmtTimeIn(shift.endsAt, d.store.timezone) } : null,
    breakDefaultPaid: settings.breaks.defaultPaid,
  })
})

kioskRoutes.post('/punch', async (c) => {
  const d = (await deviceStore(c)) ?? fail(401, 'This tablet isn’t registered.')
  throttle(d.device.id)
  const b = await body<{ pin: string; action: PunchType; breakPaid?: boolean }>(c)
  if (!isValidPin(b.pin)) fail(422, 'Enter your PIN.')
  if (!PUNCH_TYPES.includes(b.action)) fail(422, 'Unknown action.')
  const db = c.get('db')
  const person = await personByPin(c.env, db, d.store.id, b.pin)
  if (!person) {
    recordFail(d.device.id)
    fail(404, "That PIN didn't match anyone at this store.")
  }
  const now = Date.now()
  const recent = await punchesFor(db, { userIds: [person.id] }, now - 2 * 86_400_000, now + 60_000)
  const state = clockState(recent)
  if (!allowedActions(state).includes(b.action)) fail(409, state === 'out' ? "You're not clocked in." : state === 'break' ? "You're on break." : "You're already clocked in.")
  const settings = await loadSettings(db)
  const ops = []
  // Clocking out from a break closes the break first.
  if (b.action === 'clock_out' && state === 'break')
    ops.push(db.insert(schema.punches).values({ userId: person.id, storeId: d.store.id, type: 'break_end', at: now, source: 'kiosk', deviceId: d.device.id, createdAt: now }))
  ops.push(
    db.insert(schema.punches).values({
      userId: person.id,
      storeId: d.store.id,
      type: b.action,
      at: now,
      breakPaid: b.action === 'break_start' ? (b.breakPaid ?? settings.breaks.defaultPaid) : null,
      source: 'kiosk',
      deviceId: d.device.id,
      createdAt: now,
    }),
  )
  await db.batch(ops as never)
  return c.json({ firstName: person.firstName, action: b.action, label: PUNCH_LABEL[b.action], time: fmtTimeIn(now, d.store.timezone) })
})

// ---------------------------------------------------------------------------
// Device registration (signed-in managers)
// ---------------------------------------------------------------------------

export const deviceRoutes = new Hono<AppEnv>()

deviceRoutes.get('/', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  await requireStoreSettings(c, storeId)
  const rows = await db.select().from(schema.devices).where(and(eq(schema.devices.storeId, storeId), isNull(schema.devices.revokedAt))).orderBy(desc(schema.devices.createdAt))
  const token = getCookie(c, DEVICE_COOKIE)
  const mine = token ? await sha256(token) : null
  return c.json(rows.map((r) => ({ id: r.id.slice(0, 12), name: r.name, createdAt: r.createdAt, thisDevice: r.id === mine })))
})

deviceRoutes.post('/register', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; name?: string }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  await requireStoreSettings(c, storeId)
  const store = await storeById(db, storeId)
  const token = randomToken()
  const id = await sha256(token)
  await db.insert(schema.devices).values({ id, storeId, name: b.name?.trim() || `${store.name} tablet`, registeredBy: user.id, createdAt: Date.now() })
  await audit(db, user, { action: 'register', entity: 'device', entityId: id.slice(0, 12), storeId })
  setCookie(c, DEVICE_COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/', maxAge: 400 * 86_400 })
  return c.json({ ok: true })
})

deviceRoutes.post('/:id/revoke', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const prefix = c.req.param('id')
  const storeId = intParam(c.req.query('storeId'), 'store')
  await requireStoreSettings(c, storeId)
  const rows = await db.select().from(schema.devices).where(and(eq(schema.devices.storeId, storeId), isNull(schema.devices.revokedAt)))
  const dev = rows.find((r) => r.id.startsWith(prefix)) ?? fail(404, 'Tablet not found.')
  await db.update(schema.devices).set({ revokedAt: Date.now() }).where(eq(schema.devices.id, dev.id))
  await audit(db, user, { action: 'revoke', entity: 'device', entityId: prefix, storeId })
  if (getCookie(c, DEVICE_COOKIE) && (await sha256(getCookie(c, DEVICE_COOKIE)!)) === dev.id) deleteCookie(c, DEVICE_COOKIE, { path: '/' })
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Timesheets & punch fixes (managers)
// ---------------------------------------------------------------------------

export const timesheetRoutes = new Hono<AppEnv>()

timesheetRoutes.get('/', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  await requireStore(c, storeId)
  const store = await storeById(db, storeId)
  const week = c.req.query('week')
  if (!isValidDate(week)) fail(400, 'Invalid week.')
  const { settings, ...ts } = await buildTimesheet(db, store, mondayOf(week))
  return c.json({ ...ts, timezone: store.timezone, overtimeThreshold: settings.scheduling.weeklyOvertimeMinutes, missed: await missedPunches(db, store) })
})

timesheetRoutes.get('/punches', async (c) => {
  const db = c.get('db')
  const userId = intParam(c.req.query('userId'), 'person')
  const person = (await usersByIds(db, [userId]))[0] ?? fail(404, 'Person not found.')
  const storeId = person.storeId ?? fail(422, 'No home store.')
  await requireStore(c, storeId)
  const store = await storeById(db, storeId)
  const week = c.req.query('week')
  if (!isValidDate(week)) fail(400, 'Invalid week.')
  const ws = mondayOf(week)
  const { from, to } = weekRangeMs(ws, store.timezone)
  const rows = await punchesFor(db, { userIds: [userId] }, from, to)
  return c.json({
    name: displayName(person),
    timezone: store.timezone,
    punches: rows.map((p) => ({ id: p.id, type: p.type, at: p.at, ...utcToZoned(p.at, store.timezone), breakPaid: p.breakPaid, source: p.source })),
  })
})

async function punchForEdit(c: Ctx, id: number) {
  const db = c.get('db')
  const p = await db.query.punches.findFirst({ where: and(eq(schema.punches.id, id), isNull(schema.punches.deletedAt)) })
  if (!p) fail(404, 'Punch not found.')
  await requireStore(c, p.storeId)
  return p
}

async function assertWeekOpen(db: DB, userId: number, storeId: number, date: string) {
  const a = await db.query.timesheetApprovals.findFirst({ where: and(eq(schema.timesheetApprovals.userId, userId), eq(schema.timesheetApprovals.storeId, storeId), eq(schema.timesheetApprovals.weekStart, mondayOf(date))) })
  if (a) fail(409, 'This week is already approved. Reopen it before changing punches.')
}

timesheetRoutes.post('/punches', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ userId: number; type: PunchType; date: string; minutes: number; breakPaid?: boolean; reason: string }>(c)
  const person = (await usersByIds(db, [intParam(String(b.userId), 'person')]))[0] ?? fail(404, 'Person not found.')
  const storeId = person.storeId ?? fail(422, 'No home store.')
  await requireStore(c, storeId)
  if (!b.reason?.trim()) fail(422, 'Every punch fix needs a reason.')
  if (!PUNCH_TYPES.includes(b.type)) fail(422, 'Unknown punch type.')
  if (!isValidDate(b.date) || !Number.isInteger(b.minutes) || b.minutes < 0 || b.minutes >= 1440) fail(422, 'Enter a valid date and time.')
  const store = await storeById(db, storeId)
  const at = zonedToUtc(b.date, b.minutes, store.timezone)
  if (at > Date.now() + 5 * 60_000) fail(422, "Punches can't be in the future.")
  await assertWeekOpen(db, person.id, storeId, b.date)
  const settings = await loadSettings(db)
  const [row] = await db
    .insert(schema.punches)
    .values({ userId: person.id, storeId, type: b.type, at, breakPaid: b.type === 'break_start' ? (b.breakPaid ?? settings.breaks.defaultPaid) : null, source: 'manager', createdAt: Date.now() })
    .returning()
  await audit(db, user, { action: 'create', entity: 'punch', entityId: row.id, storeId, after: row, reason: b.reason.trim() })
  return c.json(row)
})

timesheetRoutes.patch('/punches/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const p = await punchForEdit(c, intParam(c.req.param('id')))
  const b = await body<{ type?: PunchType; date?: string; minutes?: number; breakPaid?: boolean; reason: string }>(c)
  if (!b.reason?.trim()) fail(422, 'Every punch fix needs a reason.')
  const store = await storeById(db, p.storeId)
  const cur = utcToZoned(p.at, store.timezone)
  const date = b.date ?? cur.date
  const minutes = b.minutes ?? cur.minutes
  if (!isValidDate(date) || !Number.isInteger(minutes) || minutes < 0 || minutes >= 1440) fail(422, 'Enter a valid date and time.')
  if (b.type && !PUNCH_TYPES.includes(b.type)) fail(422, 'Unknown punch type.')
  await assertWeekOpen(db, p.userId, p.storeId, cur.date)
  await assertWeekOpen(db, p.userId, p.storeId, date)
  const type = b.type ?? p.type
  const patch = { type, at: zonedToUtc(date, minutes, store.timezone), breakPaid: type === 'break_start' ? (b.breakPaid ?? p.breakPaid ?? false) : null }
  if (patch.at > Date.now() + 5 * 60_000) fail(422, "Punches can't be in the future.")
  await db.batch([
    db.update(schema.punches).set(patch).where(eq(schema.punches.id, p.id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'update', entity: 'punch', entityId: p.id, storeId: p.storeId, before: { type: p.type, at: p.at, breakPaid: p.breakPaid }, after: patch, reason: b.reason.trim() })),
  ])
  return c.json({ ok: true })
})

timesheetRoutes.delete('/punches/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const p = await punchForEdit(c, intParam(c.req.param('id')))
  const reason = c.req.query('reason')?.trim()
  if (!reason) fail(422, 'Every punch fix needs a reason.')
  const store = await storeById(db, p.storeId)
  await assertWeekOpen(db, p.userId, p.storeId, utcToZoned(p.at, store.timezone).date)
  await db.batch([
    db.update(schema.punches).set({ deletedAt: Date.now() }).where(eq(schema.punches.id, p.id)),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'delete', entity: 'punch', entityId: p.id, storeId: p.storeId, before: p, reason })),
  ])
  return c.json({ ok: true })
})

/** Approve (or reopen) a week of hours for payroll. */
timesheetRoutes.post('/approve', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; week: string; userIds: number[]; reopen?: boolean }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  await requireStore(c, storeId)
  if (!isValidDate(b.week)) fail(400, 'Invalid week.')
  const store = await storeById(db, storeId)
  const week = mondayOf(b.week)
  if (b.reopen) {
    const ops = b.userIds.map((uid) => db.delete(schema.timesheetApprovals).where(and(eq(schema.timesheetApprovals.userId, uid), eq(schema.timesheetApprovals.storeId, storeId), eq(schema.timesheetApprovals.weekStart, week))))
    ops.push(db.insert(schema.auditLog).values(auditRow(user, { action: 'reopen', entity: 'timesheet', entityId: `${storeId}:${week}`, storeId, after: { userIds: b.userIds } })) as never)
    await db.batch(ops as never)
    return c.json({ ok: true })
  }
  const ts = await buildTimesheet(db, store, week)
  const blocked = ts.rows.filter((r) => b.userIds.includes(r.userId) && (r.needsFix || r.sessions.some((s) => s.open)))
  if (blocked.length) fail(409, `Fix missed punches first: ${blocked.map((r) => r.name).join(', ')}.`)
  const now = Date.now()
  const rows = ts.rows.filter((r) => b.userIds.includes(r.userId) && !r.approved)
  if (rows.length === 0) return c.json({ ok: true, approved: 0 })
  await db.batch([
    ...rows.map((r) => db.insert(schema.timesheetApprovals).values({ userId: r.userId, storeId, weekStart: week, approvedBy: user.id, approvedAt: now, workedMinutes: r.workedMinutes })),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'approve', entity: 'timesheet', entityId: `${storeId}:${week}`, storeId, after: rows.map((r) => ({ userId: r.userId, workedMinutes: r.workedMinutes })) })),
  ] as never)
  return c.json({ ok: true, approved: rows.length })
})

// ---------------------------------------------------------------------------
// Payroll export. Formats are pluggable; add the provider's once it's known (open question 5).
// ---------------------------------------------------------------------------

interface PayrollLine {
  employeeId: number
  name: string
  phone: string
  store: string
  weekStart: string
  regularMinutes: number
  overtimeMinutes: number
  totalMinutes: number
  wageCents: number | null
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const PAYROLL_FORMATS: Record<string, { label: string; build: (lines: PayrollLine[]) => string }> = {
  'generic-csv': {
    label: 'Generic CSV (hours per person per week)',
    build: (lines) =>
      [
        ['Employee ID', 'Name', 'Phone', 'Store', 'Week Starting', 'Regular Hours', 'Overtime Hours', 'Total Hours', 'Hourly Wage'].join(','),
        ...lines.map((l) =>
          [l.employeeId, l.name, l.phone, l.store, l.weekStart, (l.regularMinutes / 60).toFixed(2), (l.overtimeMinutes / 60).toFixed(2), (l.totalMinutes / 60).toFixed(2), l.wageCents == null ? '' : (l.wageCents / 100).toFixed(2)]
            .map(csvCell)
            .join(','),
        ),
      ].join('\n'),
  },
}

export const payrollRoutes = new Hono<AppEnv>()

payrollRoutes.get('/formats', (c) => c.json(Object.entries(PAYROLL_FORMATS).map(([id, f]) => ({ id, label: f.label }))))

payrollRoutes.get('/summary', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  await requireStoreSettings(c, storeId)
  const store = await storeById(db, storeId)
  const from = c.req.query('from')
  const to = c.req.query('to')
  if (!isValidDate(from) || !isValidDate(to) || to < from) fail(400, 'Pick a valid date range.')
  const lines: { week: string; approved: number; pending: number }[] = []
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) {
    const ts = await buildTimesheet(db, store, w)
    const withHours = ts.rows.filter((r) => r.workedMinutes > 0)
    lines.push({ week: w, approved: withHours.filter((r) => r.approved).length, pending: withHours.filter((r) => !r.approved).length })
  }
  return c.json(lines)
})

payrollRoutes.get('/export', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  await requireStoreSettings(c, storeId)
  const store = await storeById(db, storeId)
  const from = c.req.query('from')
  const to = c.req.query('to')
  const format = PAYROLL_FORMATS[c.req.query('format') ?? 'generic-csv'] ?? fail(400, 'Unknown format.')
  if (!isValidDate(from) || !isValidDate(to) || to < from) fail(400, 'Pick a valid date range.')
  const settings = await loadSettings(db)
  const approvals = await db
    .select({ a: schema.timesheetApprovals, u: schema.users })
    .from(schema.timesheetApprovals)
    .innerJoin(schema.users, eq(schema.users.id, schema.timesheetApprovals.userId))
    .where(and(eq(schema.timesheetApprovals.storeId, storeId), gte(schema.timesheetApprovals.weekStart, mondayOf(from)), lte(schema.timesheetApprovals.weekStart, to)))
    .orderBy(asc(schema.timesheetApprovals.weekStart), asc(schema.users.lastName))
  const lines: PayrollLine[] = approvals.map(({ a, u }) => {
    const ot = overtimeMinutes(a.workedMinutes, settings)
    return { employeeId: u.id, name: displayName(u), phone: u.phone, store: store.name, weekStart: a.weekStart, regularMinutes: a.workedMinutes - ot, overtimeMinutes: ot, totalMinutes: a.workedMinutes, wageCents: u.wageCents }
  })
  await audit(db, user, { action: 'export', entity: 'payroll', entityId: `${storeId}:${from}:${to}`, storeId, after: { rows: lines.length } })
  return new Response(format.build(lines), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="crew-payroll-${store.name.replace(/\W+/g, '-')}-${from}-to-${to}.csv"` },
  })
})

// ---------------------------------------------------------------------------
// Hourly job: text the store's managers about new missed clock-outs.
// ---------------------------------------------------------------------------

export async function missedPunchJob(env: Env, db: DB) {
  const settings = await loadSettings(db)
  const now = Date.now()
  const threshold = settings.timeclock.missedPunchAfterMinutes * 60_000
  // Clock-ins that crossed the threshold in the last hour.
  const candidates = await db
    .select()
    .from(schema.punches)
    .where(and(eq(schema.punches.type, 'clock_in'), isNull(schema.punches.deletedAt), gte(schema.punches.at, now - threshold - 3_600_000), lt(schema.punches.at, now - threshold)))
  for (const p of candidates) {
    const later = await punchesFor(db, { userIds: [p.userId] }, p.at, now + 60_000)
    if (later.some((x) => x.type === 'clock_out' || (x.type === 'clock_in' && x.id !== p.id))) continue
    const person = (await usersByIds(db, [p.userId]))[0]
    if (!person) continue
    const store = await db.query.stores.findFirst({ where: eq(schema.stores.id, p.storeId) })
    // Headquarters has no store manager: the person fixes their own missed clock-out.
    if (store?.kind === 'hq') {
      await notify(env, db, [person.id], 'missed_punch', `You're still clocked in from ${fmtDate(utcToZoned(p.at, store.timezone).date)} at ${fmtTimeIn(p.at, store.timezone)}. Add your clock-out in Crew → My week.`)
      continue
    }
    const managers = await db.select().from(schema.users).where(and(eq(schema.users.storeId, p.storeId), eq(schema.users.access, 'manager'), eq(schema.users.active, true)))
    await notify(env, db, managers.map((m) => m.id), 'missed_punch', `${displayName(person)} never clocked out. Fix it in Crew → Timesheets.`)
  }
}
