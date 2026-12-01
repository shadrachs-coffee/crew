import { Hono } from 'hono'
import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, auditRow, body, displayName, fail, intParam, loadSettings, requireManager, storeById, type AppEnv, type DB } from '../lib/core'
import { addDays, isValidDate, mondayOf, todayIn, zonedToUtc } from '../../../shared/dates'
import { lastSchedulableDate, validateShift, type Segment } from '../../../shared/rules'
import { fromSegments, generateWeek, normalizeAutoConfig, toSegments, type AutoConfig, type PlanShift } from '../../../shared/autoschedule'
import { checkShift, markEdited, shiftOut } from './schedule'

export async function loadAutoConfig(db: DB, storeId: number): Promise<AutoConfig> {
  const row = await db.query.autoScheduleConfigs.findFirst({ where: eq(schema.autoScheduleConfigs.storeId, storeId) })
  return normalizeAutoConfig(row?.config).config
}

export const autoRoutes = new Hono<AppEnv>()

autoRoutes.get('/config', async (c) => {
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(c.get('user'), storeId)
  return c.json(await loadAutoConfig(c.get('db'), storeId))
})

autoRoutes.put('/config', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; config: unknown }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(user, storeId)
  await storeById(db, storeId)
  const { config, errors } = normalizeAutoConfig(b.config)
  if (errors.length) return c.json({ error: errors[0], errors }, 422)
  const before = await loadAutoConfig(db, storeId)
  const now = Date.now()
  await db.batch([
    db
      .insert(schema.autoScheduleConfigs)
      .values({ storeId, config, updatedBy: user.id, updatedAt: now })
      .onConflictDoUpdate({ target: schema.autoScheduleConfigs.storeId, set: { config, updatedBy: user.id, updatedAt: now } }),
    db.insert(schema.auditLog).values(auditRow(user, { action: 'update', entity: 'auto_schedule_config', entityId: storeId, storeId, before, after: config })),
  ])
  return c.json(config)
})

type ShiftRow = typeof schema.shifts.$inferSelect

/** Builds a draft for the week and saves it. The response carries what's needed to undo it. */
autoRoutes.post('/generate', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; week: string; mode: 'replace' | 'fill' }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  if (!isValidDate(b.week)) fail(400, 'Invalid week.')
  const week = mondayOf(b.week)
  const mode = b.mode === 'fill' ? 'fill' : 'replace'
  const [settings, config] = await Promise.all([loadSettings(db), loadAutoConfig(db, storeId)])
  if (!config.enabled) fail(422, 'Turn on auto-schedule for this store first.')
  const today = todayIn(store.timezone)
  if (addDays(week, 5) < today || week > lastSchedulableDate(today, settings.scheduling.weeksAhead)) fail(422, 'This week can’t be scheduled.')

  const end = addDays(week, 5)
  const [people, nearby, off] = await Promise.all([
    db.select().from(schema.users).where(and(eq(schema.users.storeId, storeId), eq(schema.users.active, true))),
    db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, addDays(week, -14)), lte(schema.shifts.date, addDays(week, 19)))),
    db.select().from(schema.timeOff).where(and(eq(schema.timeOff.storeId, storeId), inArray(schema.timeOff.status, ['approved', 'pending']), lte(schema.timeOff.startDate, end), gte(schema.timeOff.endDate, week))),
  ])
  const crew = people.filter((p) => p.role != null)
  const plan = (s: ShiftRow): PlanShift => {
    const o = shiftOut(s, store.timezone)
    return { ...fromSegments(s.date, s.userId, o.startMin, s.segments), note: s.note }
  }
  const inWeek = nearby.filter((s) => s.date >= week && s.date <= end)
  // Days already started stay as they are; in "fill" mode everything this week stays.
  const removed = mode === 'fill' ? [] : inWeek.filter((s) => s.date >= today)
  const kept = inWeek.filter((s) => !removed.includes(s))

  const r = generateWeek({
    week,
    today,
    hours: store,
    people: crew.map((p) => ({ id: p.id, firstName: p.firstName, role: p.role, wageCents: p.wageCents, availability: p.availability ?? null, preferences: p.preferences ?? null })),
    keep: kept.map(plan),
    context: nearby.filter((s) => s.date < week || s.date > end).map(plan),
    approvedOff: off.filter((t) => t.status === 'approved'),
    pendingOff: off.filter((t) => t.status === 'pending'),
    config,
    maxWeekMinutes: settings.scheduling.weeklyOvertimeMinutes,
  })

  // Belt and braces: every generated shift must pass the same hard rules as a hand-made one.
  const now = Date.now()
  const rows: (typeof schema.shifts.$inferInsert)[] = []
  const placed: { userId: number; startsAt: number; endsAt: number; id: number }[] = kept.map((s) => ({ id: s.id, userId: s.userId, startsAt: s.startsAt, endsAt: s.endsAt }))
  const rejected: string[] = []
  for (const s of r.shifts) {
    const segments = toSegments(s) as Segment[]
    const startsAt = zonedToUtc(s.date, s.start, store.timezone)
    const endsAt = zonedToUtc(s.date, s.end, store.timezone)
    const errors = validateShift({
      shift: { userId: s.userId, date: s.date, startMin: s.start, endMin: s.end, segments },
      startsAt,
      endsAt,
      otherShifts: placed.concat(nearby.filter((x) => x.date < week || x.date > end)),
      approvedTimeOff: off.filter((t) => t.status === 'approved' && t.userId === s.userId),
      hours: store,
      today,
      settings,
    })
    if (errors.length) {
      rejected.push(errors[0])
      continue
    }
    placed.push({ id: -1, userId: s.userId, startsAt, endsAt })
    rows.push({ storeId, userId: s.userId, date: s.date, startsAt, endsAt, segments, note: s.note ?? null, source: 'auto', createdAt: now })
  }

  // D1 allows at most 100 bound values per statement, so deletes and inserts go in chunks (one atomic batch).
  const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
  const deletes = chunk(removed.map((s) => s.id), 90).map((ids) => db.delete(schema.shifts).where(inArray(schema.shifts.id, ids)))
  const inserts = chunk(rows, 10).map((part) => db.insert(schema.shifts).values(part).returning({ id: schema.shifts.id }))
  const ops = [
    ...deletes,
    ...inserts,
    db.insert(schema.auditLog).values(
      auditRow(user, { action: 'auto_generate', entity: 'week', entityId: `${storeId}:${week}`, storeId, before: { shifts: removed.length }, after: { shifts: rows.length, mode } }),
    ),
  ]
  const res = (await db.batch(ops as never)) as unknown[]
  const created = res.slice(deletes.length, deletes.length + inserts.length).flatMap((r) => (r as { id: number }[]).map((x) => x.id))
  if (removed.length || rows.length) await markEdited(db, storeId, week)

  const byId = new Map(crew.map((p) => [p.id, p]))
  const totalMinutes = r.shifts.reduce((a, s) => a + s.end - s.start, 0)
  return c.json({
    mode,
    created,
    removed: removed.map((s) => {
      const o = shiftOut(s, store.timezone)
      return { userId: s.userId, date: s.date, startMin: o.startMin, endMin: o.endMin, segments: s.segments, note: s.note, source: s.source }
    }),
    rejected,
    report: {
      shiftCount: rows.length,
      totalMinutes,
      wageCents: r.wageCents,
      unfilled: r.unfilled.map((u) => ({ date: u.date, startMin: u.start, endMin: u.end, position: u.position, lead: u.lead, why: u.why })),
      why: r.why,
      leaders: r.leaders,
      prefStats: r.prefStats,
      underTarget: crew
        .filter((p) => p.availability && (r.minutesByPerson[p.id] ?? 0) < p.availability.weekMinutes - 8 * 60)
        .map((p) => ({ name: displayName(byId.get(p.id)!), minutes: r.minutesByPerson[p.id] ?? 0, target: p.availability!.weekMinutes })),
      config,
    },
  })
})

/** Takes a generated draft back out and restores the shifts it replaced. */
autoRoutes.post('/undo', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; week: string; created: number[]; removed: { userId: number; date: string; startMin: number; endMin: number; segments: Segment[]; note: string | null; source?: string }[] }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  if (!isValidDate(b.week)) fail(400, 'Invalid week.')
  const week = mondayOf(b.week)
  const ids = (Array.isArray(b.created) ? b.created : []).map(Number).filter(Number.isInteger)
  const today = todayIn(store.timezone)
  for (let i = 0; i < ids.length; i += 90)
    await db
      .delete(schema.shifts)
      .where(and(inArray(schema.shifts.id, ids.slice(i, i + 90)), eq(schema.shifts.storeId, storeId), eq(schema.shifts.source, 'auto'), gte(schema.shifts.date, today), gte(schema.shifts.date, week), lte(schema.shifts.date, addDays(week, 5))))
  let restored = 0
  const skipped: string[] = []
  for (const s of Array.isArray(b.removed) ? b.removed : []) {
    if (typeof s.date !== 'string' || s.date < week || s.date > addDays(week, 5)) continue
    const input = { userId: Number(s.userId), date: s.date, startMin: Number(s.startMin), endMin: Number(s.endMin), segments: (s.segments ?? []).map((g) => ({ position: String(g.position), minutes: Number(g.minutes) })) }
    const { errors, startsAt, endsAt } = await checkShift(db, store, input)
    if (errors.length) {
      skipped.push(errors[0])
      continue
    }
    await db.insert(schema.shifts).values({ storeId, userId: input.userId, date: input.date, startsAt, endsAt, segments: input.segments, note: typeof s.note === 'string' ? s.note : null, source: s.source === 'auto' ? 'auto' : 'manual', createdAt: Date.now() })
    restored++
  }
  await markEdited(db, storeId, week)
  await audit(db, user, { action: 'auto_undo', entity: 'week', entityId: `${storeId}:${week}`, storeId, before: { shifts: ids.length }, after: { shifts: restored } })
  return c.json({ restored, skipped })
})
