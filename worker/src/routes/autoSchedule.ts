import { Hono } from 'hono'
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, body, displayName, fail, intParam, loadSettings, requireManager, storeById, type AppEnv, type DB } from '../lib/core'
import { addDays, todayIn, weekDays, zonedToUtc } from '../../../shared/dates'
import { lastSchedulableDate } from '../../../shared/rules'
import { layoutPositions, shopLayout } from '../../../shared/shopLayout'
import { promosOn } from '../../../shared/promos'
import { autoRules, DEFAULT_AUTO_RULES, generateWeek, rulesSummary, validateRules, type AutoRules, type GenSummary } from '../../../shared/autoSchedule'
import { calendarDays } from './calendar'
import { storeAvailability } from './availability'
import { promosFor } from '../lib/promos'
import { markEdited, shiftOut, weekParam } from './schedule'

/**
 * Auto-schedule (docs/auto-schedule.md): per-store switch and rules, Generate this week, Undo.
 * Store Managers (their store), Regional Managers (their stores) and Admins can use it and change the rules
 * (decided by Dustin, Dec 11, 2026). Every change and every run is audit-logged.
 */
export const autoScheduleRoutes = new Hono<AppEnv>()

type Store = typeof schema.stores.$inferSelect
type Run = typeof schema.autoScheduleRuns.$inferSelect

async function storeFor(db: DB, user: Parameters<typeof requireManager>[0], storeId: number): Promise<Store> {
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  if (store.kind !== 'store') fail(404, 'Headquarters has no schedule.')
  return store
}

async function settingsFor(db: DB, storeId: number) {
  const row = await db.query.autoScheduleSettings.findFirst({ where: eq(schema.autoScheduleSettings.storeId, storeId) })
  return { enabled: row?.enabled ?? false, rules: autoRules(row?.rules) }
}

async function latestRun(db: DB, storeId: number, week: string): Promise<Run | undefined> {
  return db.query.autoScheduleRuns.findFirst({
    where: and(eq(schema.autoScheduleRuns.storeId, storeId), eq(schema.autoScheduleRuns.weekStart, week)),
    orderBy: desc(schema.autoScheduleRuns.id),
  })
}

export type RunSummary = GenSummary & { mode: 'replace' | 'fill'; removedCount: number; keptCount: number; published: boolean }

autoScheduleRoutes.get('/', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  await storeFor(db, c.get('user'), storeId)
  const week = weekParam(c.req.query('week'))
  const s = await settingsFor(db, storeId)
  const run = await latestRun(db, storeId, week)
  const by = run ? await db.query.users.findFirst({ where: eq(schema.users.id, run.createdBy) }) : null
  return c.json({
    enabled: s.enabled,
    rules: s.rules,
    defaults: DEFAULT_AUTO_RULES,
    summaryText: rulesSummary(s.rules),
    salesData: false, // Touchpoint sales import isn't built yet: labor target, busy days and skill scores wait for it
    lastRun: run
      ? { id: run.id, createdAt: run.createdAt, createdBy: by ? displayName(by) : '?', mode: run.mode, summary: run.summary as RunSummary, undone: run.undoneAt != null }
      : null,
  })
})

autoScheduleRoutes.put('/settings', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; enabled?: boolean; rules?: Partial<AutoRules> }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  await storeFor(db, user, storeId)
  const before = await settingsFor(db, storeId)
  if (b.enabled !== undefined && typeof b.enabled !== 'boolean') fail(422, 'Pick on or off.')
  if (b.rules !== undefined) {
    const errors = validateRules(b.rules)
    if (errors.length) fail(422, errors[0])
  }
  const after = { enabled: b.enabled ?? before.enabled, rules: b.rules ? autoRules({ ...before.rules, ...b.rules }) : before.rules }
  await db
    .insert(schema.autoScheduleSettings)
    .values({ storeId, enabled: after.enabled, rules: after.rules as unknown as Record<string, unknown>, updatedBy: user.id, updatedAt: Date.now() })
    .onConflictDoUpdate({ target: schema.autoScheduleSettings.storeId, set: { enabled: after.enabled, rules: after.rules as unknown as Record<string, unknown>, updatedBy: user.id, updatedAt: Date.now() } })
  await audit(db, user, { action: 'update', entity: 'auto_schedule', entityId: storeId, storeId, before, after })
  return c.json({ ...after, summaryText: rulesSummary(after.rules) })
})

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

autoScheduleRoutes.post('/generate', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; week: string; mode: 'replace' | 'fill' }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  const store = await storeFor(db, user, storeId)
  const week = weekParam(b.week)
  const mode = b.mode === 'fill' ? 'fill' : b.mode === 'replace' ? 'replace' : fail(422, 'Pick Replace or Fill the gaps.')
  const { enabled, rules } = await settingsFor(db, storeId)
  if (!enabled) fail(422, 'Turn auto-schedule on for this store first.')
  const settings = await loadSettings(db)
  const today = todayIn(store.timezone)
  const days = weekDays(week)
  if (days[5] < today) fail(422, "Past weeks can't be changed.")
  if (days[0] > lastSchedulableDate(today, settings.scheduling.weeksAhead)) fail(422, `Schedules can only be built ${settings.scheduling.weeksAhead} weeks ahead.`)

  const people = await db.select().from(schema.users).where(and(eq(schema.users.storeId, storeId), eq(schema.users.active, true)))
  const ids = people.map((p) => p.id)
  const [hours, promos, avail, weekShifts, history, off, wk] = await Promise.all([
    calendarDays(db, storeId, days),
    promosFor(db, storeId, days[0], days[5]),
    storeAvailability(db, storeId),
    db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, days[0]), lte(schema.shifts.date, days[5]))),
    ids.length ? db.select().from(schema.shifts).where(and(inArray(schema.shifts.userId, ids), gte(schema.shifts.date, addDays(week, -21)), lte(schema.shifts.date, addDays(week, -1)))) : Promise.resolve([]),
    ids.length
      ? db.select().from(schema.timeOff).where(and(inArray(schema.timeOff.userId, ids), inArray(schema.timeOff.status, ['approved', 'pending']), lte(schema.timeOff.startDate, days[5]), gte(schema.timeOff.endDate, days[0])))
      : Promise.resolve([]),
    db.query.weeks.findFirst({ where: and(eq(schema.weeks.storeId, storeId), eq(schema.weeks.weekStart, week)) }),
  ])
  // Replace only touches today on; earlier days this week stay as they are.
  const removed = mode === 'replace' ? weekShifts.filter((s) => s.date >= today) : []
  const removedIds = new Set(removed.map((s) => s.id))
  const keep = weekShifts.filter((s) => !removedIds.has(s.id)).map((s) => shiftOut(s, store.timezone))
  const out = (s: typeof schema.shifts.$inferSelect) => shiftOut(s, store.timezone)

  const result = generateWeek({
    days: days.map((date) => ({ date, hours: hours[date], promos: promosOn(date, promos) })),
    today,
    people: people.map((p) => ({ id: p.id, name: displayName(p), role: p.role, wageCents: p.wageCents, availability: avail.availability[p.id] ?? null, preferences: avail.preferences[p.id] ?? null })),
    positions: layoutPositions(shopLayout(store.layout)),
    approvedOff: off.filter((t) => t.status === 'approved'),
    pendingOff: off.filter((t) => t.status === 'pending'),
    keep,
    history: history.map(out),
    rules,
    limits: { weeklyMaxMinutes: settings.scheduling.weeklyOvertimeMinutes, maxShiftMinutes: settings.scheduling.maxShiftMinutes },
    seed: Date.now() >>> 0,
  })

  for (const part of chunk([...removedIds], 90)) await db.delete(schema.shifts).where(inArray(schema.shifts.id, part))
  const now = Date.now()
  const createdIds: number[] = []
  for (const part of chunk(result.shifts, 10)) {
    const rows = await db
      .insert(schema.shifts)
      .values(part.map((s) => ({ storeId, userId: s.userId, date: s.date, startsAt: zonedToUtc(s.date, s.startMin, store.timezone), endsAt: zonedToUtc(s.date, s.endMin, store.timezone), segments: s.segments, note: s.note ?? null, source: 'auto' as const, createdAt: now })))
      .returning({ id: schema.shifts.id })
    createdIds.push(...rows.map((r) => r.id))
  }
  if (removed.length || createdIds.length) await markEdited(db, storeId, week, now)
  const summary: RunSummary = { ...result.summary, mode, removedCount: removed.length, keptCount: keep.length, published: wk?.status === 'published' }
  const [run] = await db
    .insert(schema.autoScheduleRuns)
    .values({ storeId, weekStart: week, mode, rules, removed, createdIds, summary, createdBy: user.id, createdAt: now })
    .returning()
  await audit(db, user, { action: 'auto_schedule', entity: 'week', entityId: week, storeId, before: { shifts: weekShifts.length, removed: removed.length }, after: { created: createdIds.length, unfilled: result.summary.unfilled.length, mode, rules } })
  return c.json({ runId: run.id, summary })
})

/** Undo the latest run for a week: remove what it made and put back what it replaced. */
autoScheduleRoutes.post('/undo', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ runId: number }>(c)
  const run = (await db.query.autoScheduleRuns.findFirst({ where: eq(schema.autoScheduleRuns.id, intParam(String(b.runId), 'run')) })) ?? fail(404, 'Run not found.')
  const store = await storeFor(db, user, run.storeId)
  if (run.undoneAt) fail(422, 'That run was already undone.')
  if ((await latestRun(db, run.storeId, run.weekStart))?.id !== run.id) fail(422, 'Only the latest run for a week can be undone.')
  if (addDays(run.weekStart, 5) < todayIn(store.timezone)) fail(422, "Past weeks can't be changed.")
  for (const part of chunk(run.createdIds, 90)) await db.delete(schema.shifts).where(inArray(schema.shifts.id, part))
  const removed = run.removed as (typeof schema.shifts.$inferSelect)[]
  for (const part of chunk(removed, 8)) await db.insert(schema.shifts).values(part).onConflictDoNothing()
  await markEdited(db, run.storeId, run.weekStart)
  await db.update(schema.autoScheduleRuns).set({ undoneAt: Date.now(), undoneBy: user.id }).where(eq(schema.autoScheduleRuns.id, run.id))
  await audit(db, user, { action: 'auto_schedule_undo', entity: 'week', entityId: run.weekStart, storeId: run.storeId, before: { created: run.createdIds.length }, after: { restored: removed.length } })
  return c.json({ removed: run.createdIds.length, restored: removed.length })
})
