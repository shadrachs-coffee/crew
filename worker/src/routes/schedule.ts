import { Hono } from 'hono'
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import { audit, body, displayName, fail, intParam, loadSettings, requireManager, storeById, type AppEnv, type DB } from '../lib/core'
import { notify } from '../lib/sms'
import { addDays, fmtWeek, isValidDate, mondayOf, todayIn, utcToZoned, weekDays, zonedToUtc } from '../../../shared/dates'
import { lastSchedulableDate, validateShift, type Segment } from '../../../shared/rules'
import { loadAutoConfig } from './autoschedule'

type Store = typeof schema.stores.$inferSelect
type ShiftRow = typeof schema.shifts.$inferSelect

export function shiftOut(s: ShiftRow, tz: string) {
  return {
    id: s.id,
    storeId: s.storeId,
    userId: s.userId,
    date: s.date,
    startMin: utcToZoned(s.startsAt, tz).minutes,
    endMin: utcToZoned(s.startsAt, tz).minutes + Math.round((s.endsAt - s.startsAt) / 60_000),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    segments: s.segments,
    note: s.note,
    source: s.source,
  }
}

function weekParam(w: string | undefined): string {
  if (!isValidDate(w)) fail(400, 'Invalid week.')
  return mondayOf(w)
}

export async function markEdited(db: DB, storeId: number, date: string) {
  const ws = mondayOf(date)
  const wk = await db.query.weeks.findFirst({ where: and(eq(schema.weeks.storeId, storeId), eq(schema.weeks.weekStart, ws)) })
  if (wk?.status === 'published' && !wk.editedSincePublish)
    await db.update(schema.weeks).set({ editedSincePublish: true }).where(and(eq(schema.weeks.storeId, storeId), eq(schema.weeks.weekStart, ws)))
}

export async function checkShift(db: DB, store: Store, input: { userId: number; date: string; startMin: number; endMin: number; segments: Segment[] }, ignoreShiftId?: number) {
  const settings = await loadSettings(db)
  const person = await db.query.users.findFirst({ where: eq(schema.users.id, input.userId) })
  if (!person || !person.active || person.storeId !== store.id) fail(422, 'That person isn’t on this store’s team.')
  if (!isValidDate(input.date)) fail(422, 'Pick a valid date.')
  const startsAt = zonedToUtc(input.date, input.startMin, store.timezone)
  const endsAt = zonedToUtc(input.date, input.endMin, store.timezone)
  const others = await db
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.userId, input.userId), gte(schema.shifts.date, addDays(input.date, -1)), lte(schema.shifts.date, addDays(input.date, 1))))
  const timeOff = await db
    .select()
    .from(schema.timeOff)
    .where(and(eq(schema.timeOff.userId, input.userId), eq(schema.timeOff.status, 'approved'), lte(schema.timeOff.startDate, input.date), gte(schema.timeOff.endDate, input.date)))
  const errors = validateShift({
    shift: input,
    startsAt,
    endsAt,
    ignoreShiftId,
    otherShifts: others,
    approvedTimeOff: timeOff,
    hours: store,
    today: todayIn(store.timezone),
    settings,
  })
  return { errors, startsAt, endsAt }
}

function parseShiftBody(b: Record<string, unknown>) {
  const segments = Array.isArray(b.segments) ? (b.segments as Segment[]).map((s) => ({ position: String(s.position), minutes: Number(s.minutes) })) : []
  return { userId: Number(b.userId), date: String(b.date), startMin: Number(b.startMin), endMin: Number(b.endMin), segments, note: typeof b.note === 'string' ? b.note.trim() || null : null }
}

export const scheduleRoutes = new Hono<AppEnv>()

scheduleRoutes.get('/', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(c.get('user'), storeId)
  const store = await storeById(db, storeId)
  const week = weekParam(c.req.query('week'))
  const days = weekDays(week)
  const [wk, nearby, people, timeOff, settings, auto] = await Promise.all([
    db.query.weeks.findFirst({ where: and(eq(schema.weeks.storeId, storeId), eq(schema.weeks.weekStart, week)) }),
    // This week plus the weeks around it (for auto-schedule rule warnings: streaks, Saturdays in a row).
    db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, addDays(week, -14)), lte(schema.shifts.date, addDays(week, 19)))).orderBy(asc(schema.shifts.startsAt)),
    db.select().from(schema.users).where(and(eq(schema.users.storeId, storeId), eq(schema.users.active, true))),
    db
      .select()
      .from(schema.timeOff)
      .where(and(eq(schema.timeOff.storeId, storeId), inArray(schema.timeOff.status, ['approved', 'pending']), lte(schema.timeOff.startDate, days[5]), gte(schema.timeOff.endDate, days[0]))),
    loadSettings(db),
    loadAutoConfig(db, storeId),
  ])
  const today = todayIn(store.timezone)
  const shifts = nearby.filter((s) => s.date >= days[0] && s.date <= days[5])
  const context = nearby.filter((s) => s.date < days[0] || s.date > days[5]).map((s) => shiftOut(s, store.timezone))
  return c.json({
    store,
    week,
    days,
    today,
    status: wk?.status ?? 'draft',
    publishedAt: wk?.publishedAt ?? null,
    editedSincePublish: wk?.editedSincePublish ?? false,
    editable: days[5] >= mondayOf(today) && days[0] <= lastSchedulableDate(today, settings.scheduling.weeksAhead),
    lastWeek: lastSchedulableDate(today, settings.scheduling.weeksAhead),
    overtimeMinutes: settings.scheduling.weeklyOvertimeMinutes,
    maxShiftMinutes: settings.scheduling.maxShiftMinutes,
    people: people.map((p) => ({ id: p.id, name: displayName(p), firstName: p.firstName, role: p.role, availability: p.availability ?? null, preferences: p.preferences ?? null })),
    shifts: shifts.map((s) => shiftOut(s, store.timezone)),
    context: context.map(({ userId, date, startMin, endMin, segments }) => ({ userId, date, startMin, endMin, segments })),
    auto,
    timeOff: timeOff.map((t) => ({ id: t.id, userId: t.userId, startDate: t.startDate, endDate: t.endDate, status: t.status, type: t.type })),
  })
})

/** Status of each schedulable week (the "built ahead" strip). */
scheduleRoutes.get('/weeks', async (c) => {
  const db = c.get('db')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireManager(c.get('user'), storeId)
  const store = await storeById(db, storeId)
  const settings = await loadSettings(db)
  const first = mondayOf(todayIn(store.timezone))
  const starts = Array.from({ length: settings.scheduling.weeksAhead }, (_, i) => addDays(first, i * 7))
  const [weeks, shifts] = await Promise.all([
    db.select().from(schema.weeks).where(and(eq(schema.weeks.storeId, storeId), gte(schema.weeks.weekStart, first))),
    db.select({ date: schema.shifts.date }).from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, first))),
  ])
  return c.json(
    starts.map((ws) => {
      const w = weeks.find((x) => x.weekStart === ws)
      const count = shifts.filter((s) => mondayOf(s.date) === ws).length
      return { week: ws, status: w?.status ?? (count ? 'draft' : 'empty'), shiftCount: count, editedSincePublish: w?.editedSincePublish ?? false }
    }),
  )
})

scheduleRoutes.post('/shifts', async (c) => {
  const db = c.get('db')
  const b = await body(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(c.get('user'), storeId)
  const store = await storeById(db, storeId)
  const input = parseShiftBody(b)
  const { errors, startsAt, endsAt } = await checkShift(db, store, input)
  if (errors.length) return c.json({ error: errors[0], errors }, 422)
  const [row] = await db
    .insert(schema.shifts)
    .values({ storeId, userId: input.userId, date: input.date, startsAt, endsAt, segments: input.segments, note: input.note, createdAt: Date.now() })
    .returning()
  await markEdited(db, storeId, input.date)
  return c.json(shiftOut(row, store.timezone))
})

scheduleRoutes.put('/shifts/:id', async (c) => {
  const db = c.get('db')
  const id = intParam(c.req.param('id'))
  const existing = await db.query.shifts.findFirst({ where: eq(schema.shifts.id, id) })
  if (!existing) fail(404, 'Shift not found.')
  requireManager(c.get('user'), existing.storeId)
  const store = await storeById(db, existing.storeId)
  if (existing.date < mondayOf(todayIn(store.timezone))) fail(422, "Past weeks can't be changed.")
  const input = parseShiftBody(await body(c))
  const { errors, startsAt, endsAt } = await checkShift(db, store, input, id)
  if (errors.length) return c.json({ error: errors[0], errors }, 422)
  const [row] = await db
    .update(schema.shifts)
    .set({ userId: input.userId, date: input.date, startsAt, endsAt, segments: input.segments, note: input.note })
    .where(eq(schema.shifts.id, id))
    .returning()
  await markEdited(db, store.id, existing.date)
  if (input.date !== existing.date) await markEdited(db, store.id, input.date)
  return c.json(shiftOut(row, store.timezone))
})

scheduleRoutes.delete('/shifts/:id', async (c) => {
  const db = c.get('db')
  const id = intParam(c.req.param('id'))
  const existing = await db.query.shifts.findFirst({ where: eq(schema.shifts.id, id) })
  if (!existing) fail(404, 'Shift not found.')
  requireManager(c.get('user'), existing.storeId)
  const store = await storeById(db, existing.storeId)
  if (existing.date < mondayOf(todayIn(store.timezone))) fail(422, "Past weeks can't be changed.")
  await db.delete(schema.shifts).where(eq(schema.shifts.id, id))
  await markEdited(db, existing.storeId, existing.date)
  return c.json({ ok: true })
})

scheduleRoutes.post('/copy', async (c) => {
  const db = c.get('db')
  const b = await body<{ storeId: number; week: string }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(c.get('user'), storeId)
  const store = await storeById(db, storeId)
  const week = weekParam(b.week)
  const prev = addDays(week, -7)
  const source = await db.select().from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, prev), lte(schema.shifts.date, addDays(prev, 5))))
  let copied = 0
  const skipped: string[] = []
  for (const s of source) {
    const o = shiftOut(s, store.timezone)
    const input = { userId: s.userId, date: addDays(s.date, 7), startMin: o.startMin, endMin: o.endMin, segments: s.segments }
    const person = await db.query.users.findFirst({ where: eq(schema.users.id, s.userId) })
    if (!person?.active || person.storeId !== storeId) continue
    const { errors, startsAt, endsAt } = await checkShift(db, store, input)
    if (errors.length) {
      skipped.push(`${displayName(person)} ${input.date}: ${errors[0]}`)
      continue
    }
    await db.insert(schema.shifts).values({ storeId, userId: s.userId, date: input.date, startsAt, endsAt, segments: s.segments, note: s.note, createdAt: Date.now() })
    copied++
  }
  if (copied) await markEdited(db, storeId, week)
  return c.json({ copied, skipped })
})

scheduleRoutes.post('/clear', async (c) => {
  const db = c.get('db')
  const b = await body<{ storeId: number; week: string }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(c.get('user'), storeId)
  const store = await storeById(db, storeId)
  const week = weekParam(b.week)
  const from = week < mondayOf(todayIn(store.timezone)) ? fail(422, "Past weeks can't be changed.") : week
  const res = await db.delete(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, from), lte(schema.shifts.date, addDays(week, 5)))).returning({ id: schema.shifts.id })
  if (res.length) await markEdited(db, storeId, week)
  return c.json({ removed: res.length })
})

scheduleRoutes.post('/publish', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; week: string }>(c)
  const storeId = intParam(String(b.storeId), 'store')
  requireManager(user, storeId)
  const store = await storeById(db, storeId)
  const week = weekParam(b.week)
  const now = Date.now()
  await db
    .insert(schema.weeks)
    .values({ storeId, weekStart: week, status: 'published', publishedAt: now, editedSincePublish: false })
    .onConflictDoUpdate({ target: [schema.weeks.storeId, schema.weeks.weekStart], set: { status: 'published', publishedAt: now, editedSincePublish: false } })
  await audit(db, user, { action: 'publish', entity: 'week', entityId: `${storeId}:${week}`, storeId })
  const people = await db.selectDistinct({ userId: schema.shifts.userId }).from(schema.shifts).where(and(eq(schema.shifts.storeId, storeId), gte(schema.shifts.date, week), lte(schema.shifts.date, addDays(week, 5))))
  c.executionCtx.waitUntil(notify(c.env, db, people.map((p) => p.userId), 'schedule_published', `Your ${store.name} schedule for ${fmtWeek(week)} is posted. Open Crew to see your shifts.`))
  return c.json({ ok: true, notified: people.length })
})
