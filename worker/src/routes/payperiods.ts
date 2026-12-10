import { Hono } from 'hono'
import { and, eq, inArray } from 'drizzle-orm'
import * as schema from '../db/schema'
import { allStores, audit, displayName, fail, loadSettings, usersByIds, type AppEnv, type CurrentUser, type DB, type Env } from '../lib/core'
import { notify } from '../lib/sms'
import type { Settings } from '../../../shared/constants'
import { fmtDate, fmtMinutesOfDay, isValidDate, todayIn, utcToZoned, zonedToUtc } from '../../../shared/dates'
import { deadlinePhase, estimatedPay, isPayday, lastEndedPeriod, locationStatus, periodContaining, periodForPayday, type PayPeriod, type PersonWeek } from '../../../shared/payroll'
import { overtimeMinutes } from '../../../shared/rules'
import { buildTimesheet } from './timeclock'
import { hqStore, hqTimesheet } from './hq'
import { adminMinutesFor } from './adminTime'

type Store = typeof schema.stores.$inferSelect

export interface PersonLine {
  userId: number
  name: string
  // workedMinutes includes approved admin time (adminMinutes); adminWaitingMinutes isn't paid until the regional approves it.
  weeks: { weekStart: string; workedMinutes: number; adminMinutes: number; adminWaitingMinutes: number; overtimeMinutes: number; approved: boolean; needsFix: boolean }[]
  adminMinutes: number
  adminWaitingMinutes: number
  totalMinutes: number
  overtimeMinutes: number
  wageCents: number | null
  estimatedPayCents: number | null // regular hours at the wage + overtime at time and a half, before deductions
}

/** Hours for one location across the period, per person and week. */
async function locationLines(db: DB, store: Store, p: PayPeriod, settings: Settings) {
  type Week = PersonWeek & { overtimeMinutes: number; adminMinutes: number; adminWaitingMinutes: number }
  const byUser = new Map<number, { name: string; weeks: Map<string, Week> }>()
  const put = (userId: number, name: string, week: string, w: PersonWeek) => {
    const e = byUser.get(userId) ?? { name, weeks: new Map() }
    e.weeks.set(week, { ...w, overtimeMinutes: overtimeMinutes(w.workedMinutes, settings), adminMinutes: 0, adminWaitingMinutes: 0 })
    byUser.set(userId, e)
  }
  for (const week of p.weeks) {
    if (store.kind === 'hq') {
      const ts = await hqTimesheet(db, store, week, settings.timeclock.missedPunchAfterMinutes * 60_000)
      // Hours from a session with no clock-out aren't counted until someone adds the clock-out.
      for (const r of ts.rows) put(r.userId, r.name, week, { workedMinutes: r.sessions.filter((x) => !x.missed).reduce((a, x) => a + x.minutes, 0), approved: !!r.approved, approvedAt: r.approved?.at ?? null, needsFix: r.openCount > 0 })
    } else {
      const ts = await buildTimesheet(db, store, week)
      for (const r of ts.rows) if (r.active || r.workedMinutes > 0) put(r.userId, r.name, week, { workedMinutes: r.sessions.filter((x) => !x.missed).reduce((a, x) => a + x.workedMinutes, 0), approved: !!r.approved, approvedAt: r.approved?.at ?? null, needsFix: r.needsFix })
    }
  }
  // Store managers' approved admin time (docs/manager-admin-time.md) is added to their in-shop hours.
  if (store.kind === 'store' && byUser.size) {
    const admin = await adminMinutesFor(db, [...byUser.keys()], p.weeks)
    for (const [userId, e] of byUser)
      for (const [week, w] of e.weeks) {
        const a = admin.approved.get(`${userId}:${week}`) ?? 0
        w.adminMinutes = a
        w.adminWaitingMinutes = admin.waiting.get(`${userId}:${week}`) ?? 0
        w.workedMinutes += a
        w.overtimeMinutes = settings.adminTime.countsTowardOvertime ? overtimeMinutes(w.workedMinutes, settings) : overtimeMinutes(w.workedMinutes - a, settings)
      }
  }
  const wages = new Map((await usersByIds(db, [...byUser.keys()])).map((u) => [u.id, u.wageCents]))
  const people: PersonLine[] = [...byUser.entries()]
    .map(([userId, e]) => {
      const weeks = p.weeks.map((weekStart) => {
        const w = e.weeks.get(weekStart)
        return { weekStart, workedMinutes: w?.workedMinutes ?? 0, adminMinutes: w?.adminMinutes ?? 0, adminWaitingMinutes: w?.adminWaitingMinutes ?? 0, overtimeMinutes: w?.overtimeMinutes ?? 0, approved: w?.approved ?? false, needsFix: w?.needsFix ?? false }
      })
      const totalMinutes = weeks.reduce((a, w) => a + w.workedMinutes, 0)
      const ot = weeks.reduce((a, w) => a + w.overtimeMinutes, 0)
      const wageCents = wages.get(userId) ?? null
      return { userId, name: e.name, weeks, adminMinutes: weeks.reduce((a, w) => a + w.adminMinutes, 0), adminWaitingMinutes: weeks.reduce((a, w) => a + w.adminWaitingMinutes, 0), totalMinutes, overtimeMinutes: ot, wageCents, estimatedPayCents: estimatedPay(totalMinutes, ot, wageCents) }
    })
    .filter((l) => l.totalMinutes > 0 || l.adminWaitingMinutes > 0 || l.weeks.some((w) => w.needsFix))
    .sort((a, b) => a.name.localeCompare(b.name))
  const status = locationStatus(
    [...byUser.values()].map((e) => p.weeks.map((wk) => e.weeks.get(wk) ?? { workedMinutes: 0, approved: false, approvedAt: null, needsFix: false })),
    store.kind !== 'hq',
  )
  return { people, status }
}

function deadlineMs(p: PayPeriod, tz: string) {
  return zonedToUtc(p.deadlineDate, p.deadlineMinutes, tz)
}

async function periodReport(db: DB, p: PayPeriod, stores: Store[], settings: Settings) {
  const ids = stores.map((s) => s.id)
  const [managers, regionals, notices] = await Promise.all([
    ids.length ? db.select().from(schema.users).where(and(inArray(schema.users.storeId, ids), eq(schema.users.access, 'manager'), eq(schema.users.active, true))) : [],
    ids.length
      ? db.select({ storeId: schema.regionalStores.storeId, u: schema.users }).from(schema.regionalStores).innerJoin(schema.users, eq(schema.users.id, schema.regionalStores.userId)).where(and(inArray(schema.regionalStores.storeId, ids), eq(schema.users.active, true)))
      : [],
    ids.length ? db.select().from(schema.payPeriodNotices).where(and(eq(schema.payPeriodNotices.payday, p.payday), inArray(schema.payPeriodNotices.storeId, ids))) : [],
  ])
  const now = Date.now()
  const locations = []
  for (const s of stores) {
    const { people, status } = await locationLines(db, s, p, settings)
    const due = deadlineMs(p, s.timezone)
    // The 'late' row is written once at the deadline; it records whether the location was finished then.
    const late = notices.find((n) => n.storeId === s.id && n.kind === 'late' && !JSON.parse(n.detail ?? '{}').finalized)
    locations.push({
      storeId: s.id,
      name: s.name,
      kind: s.kind,
      managers: managers.filter((m) => m.storeId === s.id).map(displayName),
      regionals: regionals.filter((r) => r.storeId === s.id).map((r) => displayName(r.u)),
      ...status,
      peopleCount: status.people,
      // Late: not finalized when the deadline passed. Stays marked even after it's finished.
      late: !!late || (!status.finalized && now >= due),
      lateLoggedAt: late?.at ?? null,
      totalMinutes: people.reduce((a, l) => a + l.totalMinutes, 0),
      adminMinutes: people.reduce((a, l) => a + l.adminMinutes, 0),
      adminWaitingMinutes: people.reduce((a, l) => a + l.adminWaitingMinutes, 0),
      overtimeMinutes: people.reduce((a, l) => a + l.overtimeMinutes, 0),
      estimatedPayCents: people.reduce((a, l) => a + (l.estimatedPayCents ?? 0), 0),
      people,
    })
  }
  return locations
}

/** Which locations this person may see in pay-period reports. Everyone in scope may also see those locations' wages (managers, regionals, admins, and the accountant). */
async function scope(db: DB, user: CurrentUser, settings: Settings) {
  const stores = await allStores(db)
  const hq = await hqStore(db)
  const everything = user.access === 'admin' || settings.hq.timesheetApproverId === user.id
  if (everything) return { all: true, stores: hq ? [...stores, hq] : stores }
  if (user.access === 'regional') return { all: false, stores: stores.filter((s) => user.regionalStoreIds.includes(s.id)) }
  if (user.access === 'manager') return { all: false, stores: stores.filter((s) => s.id === user.storeId) }
  return fail(403, "You don't have access to payroll.")
}

function periodParam(q: string | undefined, settings: Settings, tz: string) {
  if (q == null || q === '') return lastEndedPeriod(todayIn(tz), settings.payroll)
  if (!isValidDate(q)) fail(400, 'Pick a valid payday.')
  return isPayday(q, settings.payroll) ? periodForPayday(q, settings.payroll) : periodContaining(q, settings.payroll)
}

export const payPeriodRoutes = new Hono<AppEnv>()

/** Status of every location the user can see for one pay period (default: the one being finalized now). */
payPeriodRoutes.get('/report', async (c) => {
  const db = c.get('db')
  const settings = await loadSettings(db)
  const { all, stores } = await scope(db, c.get('user'), settings)
  const tz = stores[0]?.timezone ?? 'America/Chicago'
  const p = periodParam(c.req.query('payday'), settings, tz)
  const current = lastEndedPeriod(todayIn(tz), settings.payroll)
  const locations = await periodReport(db, p, stores, settings)
  return c.json({
    period: p,
    deadlineAt: deadlineMs(p, tz),
    current: current.payday,
    next: periodContaining(todayIn(tz), settings.payroll).payday,
    allLocations: all,
    locations,
  })
})

/** All locations' hours for a pay period, one row per person per location. For the accountant and admins. */
payPeriodRoutes.get('/report.csv', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const settings = await loadSettings(db)
  const { all, stores } = await scope(db, user, settings)
  if (!all) fail(403, 'Only admins and the accountant can export all locations.')
  const tz = stores[0]?.timezone ?? 'America/Chicago'
  const p = periodParam(c.req.query('payday'), settings, tz)
  const locations = await periodReport(db, p, stores, settings)
  const h = (m: number) => (m / 60).toFixed(2)
  const money = (c: number | null) => (c == null ? '' : (c / 100).toFixed(2))
  const cell = (v: unknown) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [
    ['Location', 'Location Status', 'Employee ID', 'Name', ...p.weeks.flatMap((w) => [`Week of ${w} Hours`, `Week of ${w} Approved`]), 'Regular Hours', 'Overtime Hours', 'Total Hours', 'Admin Hours (included)', 'Admin Hours Awaiting Approval', 'Hourly Wage', 'Estimated Gross Pay', 'Missing Clock-out'].join(','),
  ]
  for (const l of locations) {
    const st = l.finalized ? (l.late ? 'Finalized late' : 'Finalized') : l.late ? 'Late' : 'Open'
    for (const r of l.people)
      lines.push(
        [l.name, st, r.userId, r.name, ...r.weeks.flatMap((w) => [h(w.workedMinutes), w.approved ? 'Yes' : 'No']), h(r.totalMinutes - r.overtimeMinutes), h(r.overtimeMinutes), h(r.totalMinutes), r.adminMinutes ? h(r.adminMinutes) : '', r.adminWaitingMinutes ? h(r.adminWaitingMinutes) : '', money(r.wageCents), money(r.estimatedPayCents), r.weeks.some((w) => w.needsFix) ? 'Yes' : '']
          .map(cell)
          .join(','),
      )
  }
  await audit(db, user, { action: 'export', entity: 'payroll_report', entityId: p.payday, after: { locations: locations.length, rows: lines.length - 1 } })
  return new Response(lines.join('\n') + '\n', {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="crew-timesheets-all-locations-payday-${p.payday}.csv"` },
  })
})

// ---------------------------------------------------------------------------
// Hourly job: remind before the Tuesday-noon deadline, then log and report anyone late.
// ---------------------------------------------------------------------------

export async function payPeriodJob(env: Env, db: DB, now = Date.now()) {
  const settings = await loadSettings(db)
  const hq = await hqStore(db)
  const stores = [...(await allStores(db)), ...(hq ? [hq] : [])]
  if (!stores.length) return
  const tz = stores[0].timezone
  const { date: today, minutes } = utcToZoned(now, tz)
  const p = lastEndedPeriod(today, settings.payroll)
  const phase = deadlinePhase(p, today, minutes, settings.payroll)
  if (phase === 'before' || today > p.payday) return
  const kind = phase === 'past' ? 'late' : phase === 'reminder' ? 'reminder_1' : 'reminder_2'
  const sent = await db.select().from(schema.payPeriodNotices).where(and(eq(schema.payPeriodNotices.payday, p.payday), eq(schema.payPeriodNotices.kind, kind)))
  const todo = stores.filter((s) => !sent.some((n) => n.storeId === s.id))
  if (!todo.length) return
  const range = `${fmtDate(p.start)} – ${fmtDate(p.end)}`
  const due = `${fmtDate(p.deadlineDate, true)} at ${fmtMinutesOfDay(p.deadlineMinutes)}`
  for (const s of todo) {
    const { people, status } = await locationLines(db, s, p, settings)
    // Claim the notice first so a slow run can't send twice.
    const claimed = await db
      .insert(schema.payPeriodNotices)
      .values({ payday: p.payday, storeId: s.id, kind, detail: JSON.stringify({ finalized: status.finalized, unapproved: status.unapproved, needsFix: status.needsFix }), at: now })
      .onConflictDoNothing()
      .returning()
    if (!claimed.length) continue
    // Store managers' admin time waiting for the regional manager (docs/manager-admin-time.md).
    const adminWaiting = s.kind === 'store' ? people.filter((l) => l.adminWaitingMinutes > 0) : []
    if (adminWaiting.length) {
      const regionalIds = (await db.select().from(schema.regionalStores).where(eq(schema.regionalStores.storeId, s.id))).map((r) => r.userId)
      const who = adminWaiting.map((l) => l.name).join(', ')
      await notify(
        env,
        db,
        regionalIds,
        'payroll_deadline',
        kind === 'late'
          ? `${who}'s admin time at ${s.name} for ${range} wasn't approved by the payroll deadline, so it isn't in this payroll. Approve it in Crew → Regional.`
          : `Payroll: approve ${who}'s admin time at ${s.name} for ${range} by ${due} in Crew → Regional.`,
      )
      if (kind === 'late') await audit(db, null, { action: 'late', entity: 'admin_time', entityId: `${s.id}:${p.payday}`, storeId: s.id, after: { people: adminWaiting.map((l) => ({ userId: l.userId, minutes: l.adminWaitingMinutes })) } })
    }
    if (status.finalized) continue
    const open = [status.unapproved && s.kind !== 'hq' ? `${status.unapproved} unapproved week${status.unapproved === 1 ? '' : 's'}` : '', status.needsFix ? `${status.needsFix} missing clock-out${status.needsFix === 1 ? '' : 's'}` : '']
      .filter(Boolean)
      .join(', ')
    if (s.kind === 'hq') {
      // HQ staff fix their own time; the accountant hears if anyone is late.
      const owners = people.filter((l) => l.weeks.some((w) => w.needsFix)).map((l) => l.userId)
      if (kind === 'late') {
        await audit(db, null, { action: 'late', entity: 'pay_period', entityId: `${s.id}:${p.payday}`, storeId: s.id, after: { open, people: owners } })
        const approver = settings.hq.timesheetApproverId
        await notify(env, db, [...owners, ...(approver ? [approver] : [])], 'payroll_deadline', `Headquarters missed the payroll deadline for ${range} (${open}). Fix it in Crew → My week.`)
      } else {
        await notify(env, db, owners, 'payroll_deadline', `Payroll: finish your time for ${range} by ${due}. You have a missing clock-out. Fix it in Crew → My week.`)
      }
      continue
    }
    const managers = (await db.select().from(schema.users).where(and(eq(schema.users.storeId, s.id), eq(schema.users.access, 'manager'), eq(schema.users.active, true)))).map((u) => u.id)
    if (kind === 'late') {
      await audit(db, null, { action: 'late', entity: 'pay_period', entityId: `${s.id}:${p.payday}`, storeId: s.id, after: { open } })
      const regionals = (await db.select().from(schema.regionalStores).where(eq(schema.regionalStores.storeId, s.id))).map((r) => r.userId)
      await notify(env, db, managers, 'payroll_deadline', `${s.name} missed the payroll deadline (${due}) for ${range}: ${open}. Finish timesheets now in Crew → Timesheets.`)
      await notify(env, db, regionals, 'payroll_deadline', `${s.name} missed the payroll deadline for ${range}: ${open}.`)
    } else {
      await notify(env, db, managers, 'payroll_deadline', `Payroll: ${s.name} timesheets for ${range} are due ${due}. Still open: ${open}.`)
    }
  }
}
