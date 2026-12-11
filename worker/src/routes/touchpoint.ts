// Touchpoint Timecard Audit Log import (docs/touchpoint-import.md). Regional managers (their stores) and admins.
// Imported shifts become clock-in / clock-out punches (source 'touchpoint'), so timesheets, payroll and the
// late clock-in check all read them like any other punch. Re-importing the same dates replaces them.
import { Hono } from 'hono'
import { and, desc, eq, gte, inArray, lt } from 'drizzle-orm'
import * as schema from '../db/schema'
import { auditRow, body, displayName, fail, intParam, storeById, type AppEnv, type CurrentUser, type DB } from '../lib/core'
import { syncAutoFollowUps } from '../lib/followups'
import { checkAttendance } from '../lib/attendance'
import { parseCsv } from '../../../shared/csv'
import { analyzeTimecards, importRangeProblem, normalizeName, type TimecardAnalysis } from '../../../shared/touchpoint'
import { addDays, zonedToUtc } from '../../../shared/dates'
import { canOverseeStore } from '../../../shared/rules'

export const touchpointRoutes = new Hono<AppEnv>()

function requireOversee(user: CurrentUser, storeId: number) {
  if (!canOverseeStore(user, storeId)) fail(403, 'Only regional managers (for their stores) and admins can import Touchpoint files.')
}

interface Prepared {
  a: TimecardAnalysis
  store: typeof schema.stores.$inferSelect
  /** Touchpoint name → Crew person id (null = no match) */
  match: Map<string, number | null>
  people: { id: number; name: string }[]
}

async function prepare(db: DB, user: CurrentUser, b: { storeId?: number; csv?: string; matches?: Record<string, number> }): Promise<Prepared> {
  const storeId = intParam(String(b.storeId), 'store')
  requireOversee(user, storeId)
  const store = await storeById(db, storeId)
  if (store.kind !== 'store') fail(422, 'Pick a store.')
  const a = analyzeTimecards(parseCsv(String(b.csv ?? '')))
  if ('error' in a) fail(422, a.error)
  const range = importRangeProblem(a)
  if (range) fail(422, range)
  const staff = await db.select().from(schema.users).where(eq(schema.users.storeId, storeId))
  const byName = new Map<string, number>()
  for (const u of staff) {
    byName.set(normalizeName(`${u.firstName} ${u.lastName}`), u.id)
    if (u.touchpointName) byName.set(normalizeName(u.touchpointName), u.id)
  }
  const ids = new Set(staff.map((u) => u.id))
  const match = new Map<string, number | null>()
  for (const p of a.people) {
    const chosen = b.matches?.[p.name]
    if (chosen != null && !ids.has(Number(chosen))) fail(422, `${p.name} can only be matched to someone at ${store.name}.`)
    match.set(p.name, chosen != null ? Number(chosen) : (byName.get(normalizeName(p.name)) ?? null))
  }
  const people = staff.filter((u) => u.active).map((u) => ({ id: u.id, name: displayName(u) })).sort((x, y) => x.name.localeCompare(y.name))
  return { a, store, match, people }
}

touchpointRoutes.post('/timecards/preview', async (c) => {
  const { a, store, match, people } = await prepare(c.get('db'), c.get('user'), await body(c))
  return c.json({
    store: { id: store.id, name: store.name },
    from: a.from,
    to: a.to,
    shifts: a.shifts.length,
    open: a.open.length,
    duplicates: a.duplicates,
    hours: Math.round(a.shifts.reduce((n, s) => n + s.minutes, 0) / 6) / 10,
    flags: a.flags,
    people: a.people.map((p) => ({ ...p, matchId: match.get(p.name) ?? null })),
    staff: people,
  })
})

touchpointRoutes.post('/timecards/import', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const b = await body<{ storeId: number; csv: string; matches?: Record<string, number> }>(c)
  const { a, store, match } = await prepare(db, user, b)
  const tz = store.timezone
  const now = Date.now()
  const startMs = zonedToUtc(a.from, 0, tz)
  const endMs = zonedToUtc(addDays(a.to, 1), 0, tz)

  const [imp] = await db
    .insert(schema.touchpointImports)
    .values({ storeId: store.id, userId: user.id, kind: 'timecards', fromDate: a.from, toDate: a.to, shifts: a.shifts.length + a.open.length, unmatched: [...match.values()].filter((v) => v == null).length, createdAt: now })
    .returning()

  const punches: (typeof schema.punches.$inferInsert)[] = []
  for (const s of a.shifts) {
    const userId = match.get(s.name)
    if (userId == null) continue
    const base = { userId, storeId: store.id, source: 'touchpoint' as const, externalId: s.shiftId, createdAt: now }
    punches.push({ ...base, type: 'clock_in', at: zonedToUtc(s.date, s.inMin, tz) })
    // A missed clock-out is left open, so it shows up for the manager to fix like any missed punch.
    if (s.outDate != null && s.outMin != null) punches.push({ ...base, type: 'clock_out', at: zonedToUtc(s.outDate, s.outMin, tz) })
  }
  for (const o of a.open) {
    const userId = match.get(o.name)
    if (userId != null) punches.push({ userId, storeId: store.id, source: 'touchpoint', externalId: o.shiftId, type: 'clock_in', at: zonedToUtc(o.date, o.inMin, tz), createdAt: now })
  }

  // Names the importer matched by hand are remembered for next time.
  const learned = Object.entries(b.matches ?? {}).filter(([name, id]) => id != null && match.get(name) === Number(id))
  const staff = learned.length ? await db.select().from(schema.users).where(inArray(schema.users.id, learned.map(([, id]) => Number(id)))) : []

  const stmts = [
    // Replace earlier Touchpoint punches and flags for these dates.
    db.delete(schema.punches).where(and(eq(schema.punches.storeId, store.id), eq(schema.punches.source, 'touchpoint'), gte(schema.punches.at, startMs), lt(schema.punches.at, endMs))),
    db.delete(schema.touchpointFlags).where(and(eq(schema.touchpointFlags.storeId, store.id), gte(schema.touchpointFlags.date, a.from), lt(schema.touchpointFlags.date, addDays(a.to, 1)))),
    ...punches.map((p) => db.insert(schema.punches).values(p)),
    ...a.flags.map((f) => db.insert(schema.touchpointFlags).values({ storeId: store.id, importId: imp.id, userId: match.get(f.name) ?? null, date: f.date, kind: f.kind, text: f.text })),
    ...staff.map((u) => {
      const name = learned.find(([, id]) => Number(id) === u.id)![0]
      return db.update(schema.users).set({ touchpointName: name }).where(eq(schema.users.id, u.id))
    }),
    db.insert(schema.auditLog).values(
      auditRow(user, {
        action: 'touchpoint.import_timecards',
        entity: 'store',
        entityId: store.id,
        storeId: store.id,
        after: { importId: imp.id, from: a.from, to: a.to, punches: punches.length, flags: a.flags.length, matchedByHand: learned.map(([n]) => n) },
      }),
    ),
  ]
  await db.batch(stmts as unknown as Parameters<typeof db.batch>[0])

  const attendance = await checkAttendance(db, store.id, a.from, a.to)
  const followUps = await syncAutoFollowUps(db, [store.id])
  return c.json({ ok: true, importId: imp.id, punches: punches.length, flags: a.flags.length, lates: attendance.late, noShows: attendance.noShow, followUps })
})

touchpointRoutes.get('/imports', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const storeId = intParam(c.req.query('storeId'), 'store')
  requireOversee(user, storeId)
  const rows = await db
    .select({ i: schema.touchpointImports, firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(schema.touchpointImports)
    .innerJoin(schema.users, eq(schema.users.id, schema.touchpointImports.userId))
    .where(eq(schema.touchpointImports.storeId, storeId))
    .orderBy(desc(schema.touchpointImports.createdAt))
    .limit(20)
  return c.json(rows.map((r) => ({ ...r.i, by: `${r.firstName} ${r.lastName}` })))
})
