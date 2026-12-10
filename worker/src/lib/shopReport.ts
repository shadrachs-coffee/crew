import { and, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm'
import * as schema from '../db/schema'
import { displayName, loadSettings, type DB } from './core'
import { shiftOut } from '../routes/schedule'
import { addDays, daysBetween, mondayOf, todayIn, weekDays, zonedToUtc } from '../../../shared/dates'
import { buildSessions, growthSchedule, shiftMinutes, weeklyMinutes } from '../../../shared/rules'
import { outsideAvailability, type Availability } from '../../../shared/availability'
import { dayHours, defaultRegular, outsideStoreHours, type RegularDay, type StoreException } from '../../../shared/calendar'
import { deadlineStatus, publishDeadline, publishedOnTime } from '../../../shared/deadlines'
import { avg, storeChecks, type StoreFacts, type WeekRow } from '../../../shared/shopReport'

type Store = typeof schema.stores.$inferSelect

const DAY = 86_400_000
const CORE = ['window', 'hot_bar', 'middle'] as const

/**
 * Everything the shop report needs, for several stores at once. Queries are made across all the stores
 * together (not store by store) to stay well inside D1's per-request query limits.
 */
export async function shopReportFacts(db: DB, stores: Store[], now = Date.now()) {
  const settings = await loadSettings(db)
  const t = settings.shopReport
  const ids = stores.map((s) => s.id)
  if (!ids.length) return []
  const tz = stores[0].timezone
  const today = todayIn(tz, now)
  const thisWeek = mondayOf(today)
  const nextWeek = addDays(thisWeek, 7)
  const lastWeek = addDays(thisWeek, -7)
  const since = now - t.responseLookbackDays * DAY
  const historyFrom = addDays(thisWeek, -7 * Math.max(t.onTimeWeeks, 4))
  const lastWeekFrom = zonedToUtc(lastWeek, 0, tz)
  const lastWeekTo = zonedToUtc(thisWeek, 0, tz)

  const [users, timeOff, alerts, availReqs, followUps, raises, weeks, shifts, availRows, hours, exceptions, tpFlags, tpImports, punches, lates] = await Promise.all([
    db.select().from(schema.users).where(inArray(schema.users.storeId, ids)),
    db.select().from(schema.timeOff).where(and(inArray(schema.timeOff.storeId, ids), or(gte(schema.timeOff.createdAt, since), eq(schema.timeOff.status, 'pending')))),
    db.select().from(schema.storeAlerts).where(and(inArray(schema.storeAlerts.storeId, ids), gte(schema.storeAlerts.createdAt, since))),
    db.select().from(schema.availabilityRequests).where(and(inArray(schema.availabilityRequests.storeId, ids), or(gte(schema.availabilityRequests.createdAt, since), eq(schema.availabilityRequests.status, 'pending')))),
    db.select().from(schema.followUps).where(and(inArray(schema.followUps.storeId, ids), isNull(schema.followUps.doneAt))),
    db.select().from(schema.raiseRequests).where(and(inArray(schema.raiseRequests.storeId, ids), inArray(schema.raiseRequests.status, ['pending', 'awaiting_admin']))),
    db.select().from(schema.weeks).where(and(inArray(schema.weeks.storeId, ids), gte(schema.weeks.weekStart, historyFrom))),
    db.select().from(schema.shifts).where(and(inArray(schema.shifts.storeId, ids), gte(schema.shifts.date, historyFrom), lte(schema.shifts.date, addDays(nextWeek, 5)))),
    db.select({ a: schema.availability }).from(schema.availability).innerJoin(schema.users, eq(schema.users.id, schema.availability.userId)).where(inArray(schema.users.storeId, ids)),
    db.select().from(schema.storeHours).where(inArray(schema.storeHours.storeId, ids)),
    db
      .select({ e: schema.storeExceptions, storeId: schema.storeExceptionStores.storeId })
      .from(schema.storeExceptions)
      .innerJoin(schema.storeExceptionStores, eq(schema.storeExceptionStores.exceptionId, schema.storeExceptions.id))
      .where(and(inArray(schema.storeExceptionStores.storeId, ids), isNull(schema.storeExceptions.deletedAt), gte(schema.storeExceptions.endDate, today), lte(schema.storeExceptions.startDate, addDays(nextWeek, 5)))),
    db.select().from(schema.touchpointFlags).where(and(inArray(schema.touchpointFlags.storeId, ids), gte(schema.touchpointFlags.date, addDays(today, -30)))),
    db.select({ storeId: schema.touchpointImports.storeId }).from(schema.touchpointImports).where(and(inArray(schema.touchpointImports.storeId, ids), gte(schema.touchpointImports.toDate, addDays(today, -30)))),
    db.select().from(schema.punches).where(and(inArray(schema.punches.storeId, ids), gte(schema.punches.at, lastWeekFrom - DAY), lte(schema.punches.at, lastWeekTo + DAY), isNull(schema.punches.deletedAt))),
    db.select().from(schema.attendanceFlags).where(and(inArray(schema.attendanceFlags.storeId, ids), gte(schema.attendanceFlags.date, addDays(today, -28)))),
  ])
  const availability = new Map(availRows.map(({ a }) => [a.userId, { days: a.days, weekMinutes: a.weekMinutes } as Availability]))
  const limits = { minutesBeforeOpen: settings.scheduling.minutesBeforeOpen, minutesAfterClose: settings.scheduling.minutesAfterClose }
  const daysAgo = (from: number, to: number) => (to - from) / DAY

  return stores.map((store) => {
    const team = users.filter((u) => u.storeId === store.id && u.active)
    const manager = team.find((u) => u.access === 'manager') ?? null
    const staff = team.filter((u) => u.access !== 'manager')

    // Manager tasks. Response times include items still waiting (counted up to now), so ignoring them doesn't look fast.
    const myTimeOff = timeOff.filter((r) => r.storeId === store.id && r.createdBy === r.userId && r.status !== 'cancelled')
    const timeOffAnswerDays = avg(myTimeOff.filter((r) => r.createdAt >= since).map((r) => daysAgo(r.createdAt, r.decidedAt ?? now)))
    const timeOffWaiting = myTimeOff.filter((r) => r.status === 'pending' && now - r.createdAt >= t.timeOffWaitingDays * DAY).length
    const alertAckDays = avg(alerts.filter((a) => a.storeId === store.id).map((a) => daysAgo(a.createdAt, a.acknowledgedAt ?? now)))
    const availabilityAnswerDays = avg(availReqs.filter((r) => r.storeId === store.id && r.status !== 'withdrawn' && r.createdAt >= since).map((r) => daysAgo(r.createdAt, r.decidedAt ?? now)))
    const growth = staff.map((p) => ({ p, g: growthSchedule(p, settings, today) }))
    const pendingRaise = new Set(raises.filter((r) => r.storeId === store.id).map((r) => r.userId))
    const reviewsOverdue = growth.filter((x) => x.g.reviewDue === 'overdue').length
    const raisesOverdue = growth.filter((x) => x.g.raiseDue === 'overdue' && !pendingRaise.has(x.p.id)).length
    const followUpsOverdue = followUps.filter((f) => f.storeId === store.id && f.dueDate < today).length

    // Scheduling
    const myWeeks = weeks.filter((w) => w.storeId === store.id)
    const status = deadlineStatus(
      myWeeks.filter((w) => w.weekStart >= thisWeek).map((w) => ({ week: w.weekStart, firstPublishedAt: w.firstPublishedAt })),
      now,
      today,
      settings.scheduling,
      store.timezone,
      settings.scheduling.weeksAhead,
    )
    // The last N weeks whose deadline has passed. Weeks with no row predate the store's use of Crew and aren't counted.
    const recent = Array.from({ length: t.onTimeWeeks }, (_, i) => addDays(nextWeek, -7 * i)).filter((w) => publishDeadline(w, settings.scheduling, store.timezone).at < now)
    const weekRows: WeekRow[] = recent.map((ws) => {
      const w = myWeeks.find((x) => x.weekStart === ws)
      const fp = w?.firstPublishedAt ?? null
      return {
        week: ws,
        editCount: w?.editCount ?? 0,
        buildMinutes: w?.buildMinutes ?? 0,
        firstPublishedAt: fp,
        daysAhead: fp == null ? null : daysAgo(fp, zonedToUtc(ws, 0, store.timezone)),
        onTime: publishedOnTime(fp, publishDeadline(ws, settings.scheduling, store.timezone)),
        inCrew: !!w,
      }
    })
    const counted = weekRows.filter((r) => r.inCrew)
    const onTimePct = counted.length ? (counted.filter((r) => r.onTime).length / counted.length) * 100 : null
    const buildMinutesAvg = avg(counted.map((r) => r.buildMinutes).filter((m) => m > 0))
    const avgDaysAhead = avg(counted.map((r) => r.daysAhead).filter((d): d is number => d != null))

    const myShifts = shifts.filter((s) => s.storeId === store.id)
    const upcoming = myShifts.filter((s) => s.date >= today && s.date <= addDays(nextWeek, 5)).map((s) => shiftOut(s, store.timezone))
    const regular: RegularDay[] = defaultRegular()
    for (const h of hours.filter((x) => x.storeId === store.id)) if (h.weekday >= 0 && h.weekday < 6) regular[h.weekday] = { isOpen: h.isOpen, openMin: h.openMin, closeMin: h.closeMin }
    const ex: StoreException[] = exceptions.filter((x) => x.storeId === store.id).map(({ e }) => ({ id: e.id, name: e.name, type: e.type, startDate: e.startDate, endDate: e.endDate, openMin: e.openMin, closeMin: e.closeMin, note: e.note, createdAt: e.createdAt }))
    const outsideAvail = upcoming.filter((s) => {
      const a = availability.get(s.userId)
      return a ? outsideAvailability(a, s) : false
    }).length
    const outsideHours = upcoming.filter((s) => outsideStoreHours(dayHours(s.date, regular, ex), s.startMin, s.endMin, limits)).length
    let over40 = 0
    for (const ws of [thisWeek, nextWeek]) {
      const m = weeklyMinutes(myShifts.filter((s) => mondayOf(s.date) === ws))
      over40 += [...m.values()].filter((v) => v > settings.scheduling.weeklyOvertimeMinutes).length
    }
    const openDays = [...weekDays(thisWeek), ...weekDays(nextWeek)].filter((d) => d >= today && !dayHours(d, regular, ex).closed)
    const missingCoreDays = openDays.filter((d) => {
      const covered = new Set(myShifts.filter((s) => s.date === d).flatMap((s) => s.segments.map((x) => x.position)))
      return CORE.some((p) => !covered.has(p))
    }).length
    const weekMinutes = (ws: string) => myShifts.filter((s) => mondayOf(s.date) === ws).reduce((a, s) => a + shiftMinutes(s), 0)
    const typical = avg([1, 2, 3, 4].map((i) => weekMinutes(addDays(thisWeek, -7 * i))).filter((m) => m > 0))

    // Timecards (Touchpoint)
    const myFlags = tpFlags.filter((f) => f.storeId === store.id)
    const myPunches = punches.filter((p) => p.storeId === store.id)
    const timecards = tpImports.some((i) => i.storeId === store.id) || myPunches.some((p) => p.source === 'touchpoint')
    let lastWeekWorked = 0
    const byUser = new Map<number, typeof myPunches>()
    for (const p of myPunches) byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p])
    for (const ps of byUser.values()) {
      for (const s of buildSessions(ps, now).sessions) if (!s.open && s.clockIn >= lastWeekFrom && s.clockIn < lastWeekTo) lastWeekWorked += s.workedMinutes
    }
    const lastWeekScheduled = weekMinutes(lastWeek)

    const facts: StoreFacts = {
      timeOffAnswerDays,
      timeOffWaiting,
      lateReviewDays: null, // attendance review page not built yet (docs/attendance.md)
      lateWaiting: null,
      alertAckDays,
      availabilityAnswerDays,
      reviewsOverdue,
      raisesOverdue,
      followUpsOverdue,
      weeksOverdue: status.overdue.length,
      onTimePct,
      onTimeWeeks: counted.length,
      avgDaysAhead,
      nextDeadline: status.next ? { week: status.next.week, at: status.next.at, msLeft: status.next.msLeft, urgent: status.next.urgent } : null,
      buildMinutesAvg,
      outsideAvailability: outsideAvail,
      outsideHours,
      over40,
      missingCoreDays,
      nextWeekMinutes: weekMinutes(nextWeek),
      typicalWeekMinutes: typical,
      weeks: weekRows,
      timecards,
      missedClockOuts: myFlags.filter((f) => f.kind === 'missed_out').length,
      retroPunches: myFlags.filter((f) => f.kind === 'retro' || f.kind === 'edit').length,
      lastWeekWorked: timecards ? lastWeekWorked : null,
      lastWeekScheduled: timecards ? lastWeekScheduled : null,
      lateClockIns4w: lates.filter((l) => l.storeId === store.id && l.status !== 'disregarded').length,
      sales: null, // Touchpoint sales import not built yet
      headcount: team.length,
      avgTenureMonths: avg(team.filter((u) => u.hireDate).map((u) => daysBetween(u.hireDate!, today) / 30.44)),
      trainees: team.filter((u) => u.role === 'trainee').length,
      noAvailability: staff.filter((u) => !availability.has(u.id)).length,
      raiseRequestsWaiting: raises.filter((r) => r.storeId === store.id).length,
    }
    return { id: store.id, name: store.name, manager: manager ? displayName(manager) : null, facts, checks: storeChecks(facts, t) }
  })
}
