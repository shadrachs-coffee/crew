import { Hono } from 'hono'
import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import {
  allStores,
  audit,
  body,
  displayName,
  fail,
  intParam,
  loadSettings,
  myManagedStoreIds,
  requireAccess,
  requireManager,
  storeById,
  usersByIds,
  type AppEnv,
} from '../lib/core'
import { DEFAULT_SETTINGS, ROLES, type Role } from '../../../shared/constants'
import { addDays, isValidDate, mondayOf, normalizePhone, todayIn, utcToZoned, weekDays } from '../../../shared/dates'
import { canSeeReportCards, growthSchedule } from '../../../shared/rules'
import { shiftOut } from './schedule'
import { buildTimesheet, missedPunches } from './timeclock'
import { hqStore } from './hq'
import { calendarDays } from './calendar'
import { promosFor } from '../lib/promos'
import { deadlineStatus, publishDeadline, publishedOnTime } from '../../../shared/deadlines'
import { syncAutoFollowUps } from '../lib/followups'
import { parseCsv } from '../../../shared/csv'

// ---------------------------------------------------------------------------
// Me & employee views
// ---------------------------------------------------------------------------

export const meRoutes = new Hono<AppEnv>()

meRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const stores = await allStores(db)
  const managed = await myManagedStoreIds(db, user)
  const settings = await loadSettings(db)
  const me = (await usersByIds(db, [user.id]))[0]
  const hq = await hqStore(db)
  const atHq = !!hq && user.storeId === hq.id
  return c.json({
    user: { ...user, phone: me.phone, role: me.role, hasPin: !!me.pinHash },
    managedStores: stores.filter((s) => managed.includes(s.id)),
    homeStore: atHq ? hq : (stores.find((s) => s.id === user.storeId) ?? null),
    hq: { member: atHq, approver: !!hq && settings.hq.timesheetApproverId === user.id, canSeeTimesheets: !!hq && (user.access === 'admin' || settings.hq.timesheetApproverId === user.id) },
    canSeeReportCards: canSeeReportCards(user, settings),
    // Store managers log admin time (docs/manager-admin-time.md).
    adminTime: !atHq && me.active && me.storeId != null && me.role != null && settings.adminTime.roles.includes(me.role),
    authMode: c.env.AUTH_MODE,
  })
})

meRoutes.get('/schedule', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const week = c.req.query('week')
  if (!isValidDate(week)) fail(400, 'Invalid week.')
  const ws = mondayOf(week)
  const days = weekDays(ws)
  const shifts = await db.select().from(schema.shifts).where(and(eq(schema.shifts.userId, user.id), gte(schema.shifts.date, days[0]), lte(schema.shifts.date, days[5]))).orderBy(asc(schema.shifts.startsAt))
  const stores = new Map((await allStores(db)).map((s) => [s.id, s]))
  const weeks = await db.select().from(schema.weeks).where(eq(schema.weeks.weekStart, ws))
  // Crew only see published weeks.
  const visible = shifts.filter((s) => weeks.some((w) => w.storeId === s.storeId && w.status === 'published'))
  const timeOff = await db.select().from(schema.timeOff).where(and(eq(schema.timeOff.userId, user.id), inArray(schema.timeOff.status, ['approved', 'pending']), lte(schema.timeOff.startDate, days[5]), gte(schema.timeOff.endDate, days[0])))
  // Coworkers on the same days (first names only), so people know who they're working with.
  const coworkers = visible.length
    ? await db
        .select({ s: schema.shifts, firstName: schema.users.firstName })
        .from(schema.shifts)
        .innerJoin(schema.users, eq(schema.users.id, schema.shifts.userId))
        .where(and(inArray(schema.shifts.storeId, [...new Set(visible.map((s) => s.storeId))]), inArray(schema.shifts.date, [...new Set(visible.map((s) => s.date))])))
    : []
  // Everyone working at your home store this week, for the "Everyone" filter. Published weeks only.
  const homePublished = weeks.some((w) => w.storeId === user.storeId && w.status === 'published')
  const home = user.storeId != null ? stores.get(user.storeId) : undefined
  const everyone =
    home && homePublished
      ? (
          await db
            .select({ s: schema.shifts, firstName: schema.users.firstName, lastName: schema.users.lastName, role: schema.users.role })
            .from(schema.shifts)
            .innerJoin(schema.users, eq(schema.users.id, schema.shifts.userId))
            .where(and(eq(schema.shifts.storeId, home.id), gte(schema.shifts.date, days[0]), lte(schema.shifts.date, days[5])))
            .orderBy(asc(schema.shifts.startsAt))
        ).map((x) => ({ ...shiftOut(x.s, home.timezone), name: `${x.firstName} ${x.lastName.charAt(0)}.`, role: x.role, mine: x.s.userId === user.id }))
      : []
  // Home store hours each day, so crew see closures and special hours.
  const dayHours = home && home.kind === 'store' ? await calendarDays(db, home.id, days) : {}
  // Promo days at the home store, shown to everyone whether or not they work that day (docs/promos.md §3).
  const promos = home && home.kind === 'store' ? await promosFor(db, home.id, days[0], days[5]) : []
  return c.json({
    week: ws,
    days,
    dayHours,
    promos,
    published: homePublished,
    everyone,
    shifts: visible.map((s) => {
      const st = stores.get(s.storeId)!
      return {
        ...shiftOut(s, st.timezone),
        storeName: st.name,
        with: coworkers.filter((x) => x.s.date === s.date && x.s.storeId === s.storeId && x.s.userId !== user.id && x.s.startsAt < s.endsAt && s.startsAt < x.s.endsAt).map((x) => x.firstName),
      }
    }),
    timeOff,
  })
})

meRoutes.get('/time-off', async (c) => {
  const db = c.get('db')
  const rows = await db.select().from(schema.timeOff).where(eq(schema.timeOff.userId, c.get('user').id)).orderBy(desc(schema.timeOff.startDate)).limit(100)
  return c.json(rows)
})

meRoutes.get('/hours', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (user.storeId == null) return c.json(null)
  const store = await storeById(db, user.storeId)
  const week = c.req.query('week')
  if (!isValidDate(week)) fail(400, 'Invalid week.')
  const { rows, days } = await buildTimesheet(db, store, mondayOf(week), user.id)
  return c.json({ days, timezone: store.timezone, row: rows[0] ?? null })
})

// ---------------------------------------------------------------------------
// Manager dashboard
// ---------------------------------------------------------------------------

export const dashboardRoutes = new Hono<AppEnv>()

dashboardRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  const settings = await loadSettings(db)
  const today = todayIn(store.timezone)
  await syncAutoFollowUps(db, [storeId])
  const [timeOff, people, followUps, raises, missed, attendance] = await Promise.all([
    db.select().from(schema.timeOff).where(and(eq(schema.timeOff.storeId, storeId), eq(schema.timeOff.status, 'pending'))).orderBy(asc(schema.timeOff.startDate)),
    db.select().from(schema.users).where(and(eq(schema.users.storeId, storeId), eq(schema.users.active, true))),
    // A store manager's own raise check is for their regional manager.
    db
      .select()
      .from(schema.followUps)
      .where(and(eq(schema.followUps.storeId, storeId), isNull(schema.followUps.doneAt), ...(user.access === 'manager' ? [eq(schema.followUps.audience, 'manager')] : [])))
      .orderBy(asc(schema.followUps.dueDate)),
    db.select().from(schema.raiseRequests).where(eq(schema.raiseRequests.storeId, storeId)).orderBy(desc(schema.raiseRequests.createdAt)).limit(10),
    missedPunches(db, store),
    db.select({ userId: schema.attendanceFlags.userId, kind: schema.attendanceFlags.kind }).from(schema.attendanceFlags).where(and(eq(schema.attendanceFlags.storeId, storeId), eq(schema.attendanceFlags.status, 'open'))),
  ])
  // Attendance flags waiting for review (a store manager's own are for the regional).
  const attendanceOpen = attendance.filter((a) => !(user.access === 'manager' && a.userId === user.id))
  const names = new Map(people.map((p) => [p.id, displayName(p)]))
  const growth = people.map((p) => ({ id: p.id, name: displayName(p), role: p.role, ...growthSchedule(p, settings, today) }))
  const todayShifts = await db
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.storeId, storeId), eq(schema.shifts.date, today)))
    .orderBy(asc(schema.shifts.startsAt))
  const recentPunches = await db
    .select()
    .from(schema.punches)
    .where(and(eq(schema.punches.storeId, storeId), isNull(schema.punches.deletedAt), gte(schema.punches.at, Date.now() - 18 * 3_600_000)))
    .orderBy(asc(schema.punches.at))
  const lastPunch = new Map<number, (typeof recentPunches)[number]>()
  for (const p of recentPunches) lastPunch.set(p.userId, p)
  return c.json({
    store,
    today,
    timeOff: timeOff.map((t) => ({ ...t, name: names.get(t.userId) ?? '?' })),
    reviewsDue: growth.filter((g) => g.reviewDue),
    // Raises are decided through raise checks, which show with the follow-ups.
    // Only follow-ups due within the next week; the full list is under Team → Follow-ups.
    followUps: followUps.filter((f) => f.dueDate <= addDays(today, 7)).map((f) => ({ ...f, name: names.get(f.userId) ?? '?', auto: f.kind !== 'manual', due: f.dueDate <= addDays(today, settings.reviews.dueSoonDays) })),
    followUpsOpen: followUps.length,
    attendanceOpen: attendanceOpen.length,
    noShowsOpen: attendanceOpen.filter((a) => a.kind === 'no_show').length,
    raiseRequests: raises.map((r) => ({ ...r, name: names.get(r.userId) ?? '?' })),
    missed,
    onTheClock: [...lastPunch.values()]
      .filter((p) => p.type !== 'clock_out')
      .map((p) => ({ userId: p.userId, name: names.get(p.userId) ?? '?', state: p.type === 'break_start' ? 'break' : 'in', since: p.at })),
    todayShifts: todayShifts.map((s) => ({ ...shiftOut(s, store.timezone), name: names.get(s.userId) ?? '?' })),
  })
})

// ---------------------------------------------------------------------------
// Regional overview (Phase 4 adds sales data; for now: open items per store)
// ---------------------------------------------------------------------------

dashboardRoutes.get('/regional', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireAccess(user, 'admin', 'regional')
  const ids = await myManagedStoreIds(db, user)
  const stores = (await allStores(db)).filter((s) => ids.includes(s.id))
  const settings = await loadSettings(db)
  const [timeOff, people, raises, followUps, allWeeks] = await Promise.all([
    db.select().from(schema.timeOff).where(and(inArray(schema.timeOff.storeId, ids), eq(schema.timeOff.status, 'pending'))),
    db.select().from(schema.users).where(and(inArray(schema.users.storeId, ids), eq(schema.users.active, true))),
    db.select().from(schema.raiseRequests).where(and(inArray(schema.raiseRequests.storeId, ids), inArray(schema.raiseRequests.status, ['pending', 'awaiting_admin']))),
    db.select().from(schema.followUps).where(and(inArray(schema.followUps.storeId, ids), isNull(schema.followUps.doneAt))),
    // One query for every store's weeks (deadlines and on-time rate), not one per store.
    db.select().from(schema.weeks).where(and(inArray(schema.weeks.storeId, ids), gte(schema.weeks.weekStart, addDays(mondayOf(todayIn('America/Chicago')), -56)))),
  ])
  const out = []
  for (const s of stores) {
    const today = todayIn(s.timezone)
    const ws = mondayOf(today)
    const team = people.filter((p) => p.storeId === s.id)
    const growth = team.map((p) => growthSchedule(p, settings, today))
    const weekShifts = await db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, s.id), gte(schema.shifts.date, ws), lte(schema.shifts.date, addDays(ws, 5))))
    const myWeeks = allWeeks.filter((w) => w.storeId === s.id)
    const deadlines = deadlineStatus(myWeeks.filter((w) => w.weekStart >= ws).map((w) => ({ week: w.weekStart, firstPublishedAt: w.firstPublishedAt })), Date.now(), today, settings.scheduling, s.timezone, settings.scheduling.weeksAhead)
    // On-time publishing over the last 8 weeks whose deadline has passed (the full numbers belong to the shop report).
    const recent = Array.from({ length: 8 }, (_, i) => addDays(ws, 7 - i * 7)).filter((w) => publishDeadline(w, settings.scheduling, s.timezone).at < Date.now())
    const recentWeeks = myWeeks.filter((w) => recent.includes(w.weekStart))
    // Weeks with no row at all predate the store's use of Crew, so they aren't counted.
    const counted = recent.filter((w) => recentWeeks.some((x) => x.weekStart === w))
    const onTime = counted.filter((w) => publishedOnTime(recentWeeks.find((x) => x.weekStart === w)?.firstPublishedAt ?? null, publishDeadline(w, settings.scheduling, s.timezone))).length
    const manager = team.find((p) => p.access === 'manager')
    out.push({
      id: s.id,
      name: s.name,
      manager: manager ? displayName(manager) : null,
      teamSize: team.length,
      scheduledMinutes: weekShifts.reduce((a, x) => a + x.segments.reduce((b, y) => b + y.minutes, 0), 0),
      laborCostCents: weekShifts.reduce((a, x) => a + (x.segments.reduce((b, y) => b + y.minutes, 0) / 60) * (team.find((p) => p.id === x.userId)?.wageCents ?? 0), 0),
      schedulesOverdue: deadlines.overdue.length,
      nextDue: deadlines.next ? { week: deadlines.next.week, at: deadlines.next.at, urgent: deadlines.next.urgent } : null,
      publishedOnTime: { onTime, weeks: counted.length },
      timeOffPending: timeOff.filter((t) => t.storeId === s.id).length,
      reviewsDue: growth.filter((g) => g.reviewDue).length,
      // Raise checks waiting on the store manager, and the store manager's own (waiting on the regional).
      raisesDue: followUps.filter((f) => f.storeId === s.id && f.kind === 'raise_check' && f.audience === 'manager' && f.dueDate <= addDays(today, settings.reviews.dueSoonDays)).length,
      managerRaiseCheck: (() => {
        const f = followUps.find((x) => x.storeId === s.id && x.kind === 'raise_check' && x.audience === 'regional' && x.dueDate <= addDays(today, settings.reviews.dueSoonDays))
        const p = f && team.find((x) => x.id === f.userId)
        return f ? { id: f.id, name: p ? displayName(p) : '?', dueDate: f.dueDate } : null
      })(),
      raiseRequests: raises.filter((r) => r.storeId === s.id).length,
      followUpsDue: followUps.filter((f) => f.storeId === s.id && f.audience === 'manager' && f.dueDate <= addDays(today, settings.reviews.dueSoonDays)).length,
      missedPunches: (await missedPunches(db, s)).length,
    })
  }
  return c.json(out)
})

// ---------------------------------------------------------------------------
// Admin: settings, stores, audit log, text log
// ---------------------------------------------------------------------------

export const adminRoutes = new Hono<AppEnv>()

// Rules and the audit log are for Regional Managers and Admins (only Admins change rules).
adminRoutes.get('/settings', async (c) => {
  requireAccess(c.get('user'), 'admin', 'regional')
  return c.json({ settings: await loadSettings(c.get('db')), defaults: DEFAULT_SETTINGS })
})

adminRoutes.put('/settings', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireAccess(user, 'admin')
  const b = await body<Record<string, Record<string, unknown>>>(c)
  const before = await loadSettings(db)
  for (const [key, val] of Object.entries(b)) {
    if (!(key in DEFAULT_SETTINGS) || typeof val !== 'object' || val === null) fail(422, `Unknown setting: ${key}`)
    const defaults = DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS] as Record<string, unknown>
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(val)) {
      if (!(k in defaults)) fail(422, `Unknown setting: ${key}.${k}`)
      const t = typeof defaults[k]
      if (v === null && defaults[k] === null) clean[k] = null
      else if (v === null && (k === 'minutesBeforeOpen' || k === 'minutesAfterClose')) clean[k] = null
      else if (t === 'number' || defaults[k] === null) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail(422, `${k} must be a positive number.`)
        clean[k] = v
      } else if (t === 'boolean') clean[k] = !!v
      else if (Array.isArray(defaults[k])) {
        // Threshold bands, e.g. shopReport.timeOffAnswerDays = [2, 4]
        const d = defaults[k] as unknown[]
        if (!Array.isArray(v) || v.length !== d.length || v.some((x) => typeof x !== 'number' || !Number.isFinite(x) || x < 0)) fail(422, `${k} must be ${d.length} positive numbers.`)
        clean[k] = v
      }
    }
    await db.insert(schema.settings).values({ key, value: { ...(before[key as keyof typeof before] as object), ...clean } }).onConflictDoUpdate({ target: schema.settings.key, set: { value: { ...(before[key as keyof typeof before] as object), ...clean } } })
  }
  await audit(db, user, { action: 'update', entity: 'settings', before, after: await loadSettings(db) })
  return c.json({ ok: true })
})

adminRoutes.get('/stores', async (c) => {
  const db = c.get('db')
  const stores = await allStores(db)
  const regional = await db.select({ r: schema.regionalStores, u: schema.users }).from(schema.regionalStores).innerJoin(schema.users, eq(schema.users.id, schema.regionalStores.userId))
  return c.json(stores.map((s) => ({ ...s, regionals: regional.filter((r) => r.r.storeId === s.id).map((r) => ({ id: r.u.id, name: displayName(r.u) })) })))
})

adminRoutes.patch('/stores/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireAccess(user, 'admin')
  const s = await storeById(db, intParam(c.req.param('id')))
  const b = await body<Partial<typeof s>>(c)
  const patch: Partial<typeof s> = {}
  for (const k of ['name', 'address', 'phone', 'timezone'] as const) if (typeof b[k] === 'string') patch[k] = (b[k] as string).trim()
  // Store hours are set on the store calendar (/calendar/hours), not here.
  await db.update(schema.stores).set(patch).where(eq(schema.stores.id, s.id))
  await audit(db, user, { action: 'update', entity: 'store', entityId: s.id, storeId: s.id, before: s, after: patch })
  return c.json({ ok: true })
})

adminRoutes.get('/audit', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireAccess(user, 'admin', 'regional')
  const ids = await myManagedStoreIds(db, user)
  const storeId = c.req.query('storeId')
  const where = storeId ? (requireManager(user, Number(storeId)), eq(schema.auditLog.storeId, Number(storeId))) : user.access === 'admin' ? undefined : inArray(schema.auditLog.storeId, ids)
  const rows = await db.select().from(schema.auditLog).where(where).orderBy(desc(schema.auditLog.at)).limit(300)
  const people = new Map((await usersByIds(db, [...new Set(rows.flatMap((r) => [r.actorId ?? 0, r.entity === 'user' ? Number(r.entityId) : 0]).filter(Boolean))])).map((u) => [u.id, displayName(u)]))
  return c.json(rows.map((r) => ({ ...r, actorName: r.actorId ? (people.get(r.actorId) ?? '?') : 'System', subjectName: r.entity === 'user' ? (people.get(Number(r.entityId)) ?? null) : null })))
})

adminRoutes.get('/notifications', async (c) => {
  const db = c.get('db')
  requireAccess(c.get('user'), 'admin')
  const rows = await db.select({ n: schema.notifications, u: schema.users }).from(schema.notifications).innerJoin(schema.users, eq(schema.users.id, schema.notifications.userId)).orderBy(desc(schema.notifications.createdAt)).limit(200)
  return c.json(rows.map((r) => ({ ...r.n, name: displayName(r.u), phone: r.u.phone })))
})

// ---------------------------------------------------------------------------
// When I Work team import (open question 10: real export format unknown, so columns match loosely)
// ---------------------------------------------------------------------------

// Edit these lists to match the real When I Work export.
export const TEAM_COLUMNS: Record<string, string[]> = {
  firstName: ['first name', 'firstname', 'first'],
  lastName: ['last name', 'lastname', 'last', 'surname'],
  fullName: ['name', 'employee', 'employee name', 'full name'],
  phone: ['phone', 'mobile', 'mobile phone', 'cell', 'phone number'],
  role: ['role', 'position', 'positions', 'job title', 'title'],
  wage: ['wage', 'hourly rate', 'base hourly rate', 'pay rate', 'rate'],
  hireDate: ['hire date', 'hired', 'start date', 'hire_date'],
}

export function mapColumns(header: string[], spec: Record<string, string[]>) {
  const norm = header.map((h) => h.trim().toLowerCase().replace(/[_\s]+/g, ' '))
  const map: Record<string, number> = {}
  for (const [field, names] of Object.entries(spec)) {
    const i = norm.findIndex((h) => names.includes(h))
    if (i >= 0) map[field] = i
  }
  return map
}

function parseRole(s: string): Role | null {
  const n = s.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if ((ROLES as readonly string[]).includes(n)) return n as Role
  if (n.includes('assistant')) return 'assistant_manager'
  if (n.includes('manager')) return 'manager'
  if (n.includes('shift')) return 'shift_leader'
  if (n.includes('train')) return 'trainee'
  if (n.includes('animal')) return 'animal'
  if (n.includes('barista')) return 'barista'
  return null
}

function parseLooseDate(s: string): string | null {
  const t = s.trim()
  if (isValidDate(t)) return t
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t)
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  const d = `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  return isValidDate(d) ? d : null
}

export const importRoutes = new Hono<AppEnv>()

importRoutes.post('/team', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  requireAccess(user, 'admin', 'regional')
  const b = await body<{ storeId: number; csv: string; commit?: boolean }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(user, storeId)
  const rows = parseCsv(String(b.csv ?? ''))
  if (rows.length < 2) fail(422, 'Paste a header row and at least one person.')
  const map = mapColumns(rows[0], TEAM_COLUMNS)
  if (map.phone == null || (map.firstName == null && map.fullName == null)) fail(422, 'Need at least a name column and a phone column.')
  const existing = new Map((await db.select().from(schema.users)).map((u) => [u.phone, u]))
  const preview = rows.slice(1).map((r, i) => {
    const full = map.fullName != null ? r[map.fullName]?.trim() ?? '' : ''
    const firstName = map.firstName != null ? r[map.firstName]?.trim() : full.split(/\s+/)[0]
    const lastName = map.lastName != null ? r[map.lastName]?.trim() : full.split(/\s+/).slice(1).join(' ')
    const phone = normalizePhone(r[map.phone] ?? '')
    const role = map.role != null ? parseRole(r[map.role] ?? '') : null
    const wageNum = map.wage != null ? Number(String(r[map.wage] ?? '').replace(/[$,]/g, '')) : NaN
    const hireDate = map.hireDate != null ? parseLooseDate(r[map.hireDate] ?? '') : null
    const problems: string[] = []
    if (!firstName || !lastName) problems.push('missing name')
    if (!phone) problems.push('bad phone')
    else if (existing.has(phone)) problems.push(`already in Crew (${displayName(existing.get(phone)!)})`)
    return { line: i + 2, firstName, lastName, phone, role: role ?? 'barista', wageCents: Number.isFinite(wageNum) && wageNum > 0 ? Math.round(wageNum * 100) : null, hireDate, problems }
  })
  const good = preview.filter((p) => p.problems.length === 0)
  if (!b.commit) return c.json({ columns: Object.fromEntries(Object.entries(map).map(([k, i]) => [k, rows[0][i]])), rows: preview, ready: good.length })
  const now = Date.now()
  for (const p of good) {
    const [u] = await db
      .insert(schema.users)
      .values({ firstName: p.firstName!, lastName: p.lastName!, phone: p.phone!, role: p.role, access: p.role === 'manager' ? 'manager' : 'crew', storeId, wageCents: p.wageCents, hireDate: p.hireDate ?? todayIn('America/Chicago'), createdAt: now })
      .returning()
    await audit(db, user, { action: 'import', entity: 'user', entityId: u.id, storeId, after: { ...u, pinHash: undefined }, reason: 'When I Work import' })
  }
  return c.json({ imported: good.length, skipped: preview.length - good.length })
})

export { utcToZoned }
