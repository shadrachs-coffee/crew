import { and, count, eq, gte, inArray, isNull, lte, min, or } from 'drizzle-orm'
import * as schema from '../db/schema'
import { displayName, loadSettings, type DB } from './core'
import { shiftOut } from '../routes/schedule'
import { addDays, daysBetween, mondayOf, todayIn, weekDays, zonedToUtc } from '../../../shared/dates'
import { buildSessions, growthSchedule, shiftMinutes, weeklyMinutes } from '../../../shared/rules'
import { outsideAvailability, type Availability } from '../../../shared/availability'
import { dayHours, defaultRegular, outsideStoreHours, type RegularDay, type StoreException } from '../../../shared/calendar'
import { deadlineStatus, publishDeadline, publishedOnTime } from '../../../shared/deadlines'
import { gradeSinceOf, waitStreak } from '../../../shared/followups'
import { avg, storeChecks, type StoreFacts, type WeekRow } from '../../../shared/shopReport'
import { POSITION_BASE } from '../../../shared/constants'
import { layoutPositions, shopLayout } from '../../../shared/shopLayout'

type Store = typeof schema.stores.$inferSelect

const DAY = 86_400_000
/** Positions a shop needs every open day: its Window(s), Hot Bar(s) and Middle, if it uses Middle. */
const corePositions = (layout: unknown) => layoutPositions(shopLayout(layout)).filter((p) => ['window', 'hot_bar', 'middle'].includes(POSITION_BASE[p]))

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
  const historyFrom = addDays(thisWeek, -7 * Math.max(t.onTimeWeeks, 8)) // 8 weeks back so 4 usual weeks can be found
  const lastWeekFrom = zonedToUtc(lastWeek, 0, tz)
  const lastWeekTo = zonedToUtc(thisWeek, 0, tz)

  const [users, timeOff, alerts, availReqs, followUps, raiseChecks, raiseRows, weeks, shifts, availRows, hours, exceptions, tpFlags, tpImports, punches, lates, firstWeeks, punchCounts, promoRows] = await Promise.all([
    db.select().from(schema.users).where(inArray(schema.users.storeId, ids)),
    db.select().from(schema.timeOff).where(and(inArray(schema.timeOff.storeId, ids), or(gte(schema.timeOff.createdAt, since), eq(schema.timeOff.status, 'pending')))),
    db.select().from(schema.storeAlerts).where(and(inArray(schema.storeAlerts.storeId, ids), gte(schema.storeAlerts.createdAt, since))),
    db.select().from(schema.availabilityRequests).where(and(inArray(schema.availabilityRequests.storeId, ids), or(gte(schema.availabilityRequests.createdAt, since), eq(schema.availabilityRequests.status, 'pending')))),
    db.select().from(schema.followUps).where(and(inArray(schema.followUps.storeId, ids), isNull(schema.followUps.doneAt))),
    db.select().from(schema.followUps).where(and(inArray(schema.followUps.storeId, ids), eq(schema.followUps.kind, 'raise_check'))),
    db.select().from(schema.raiseRequests).where(and(inArray(schema.raiseRequests.storeId, ids), or(inArray(schema.raiseRequests.status, ['pending', 'awaiting_admin']), gte(schema.raiseRequests.createdAt, now - 2 * 365 * DAY)))),
    db.select().from(schema.weeks).where(and(inArray(schema.weeks.storeId, ids), gte(schema.weeks.weekStart, historyFrom))),
    db.select().from(schema.shifts).where(and(inArray(schema.shifts.storeId, ids), gte(schema.shifts.date, historyFrom), lte(schema.shifts.date, addDays(nextWeek, 5)))),
    db.select({ a: schema.availability }).from(schema.availability).innerJoin(schema.users, eq(schema.users.id, schema.availability.userId)).where(inArray(schema.users.storeId, ids)),
    db.select().from(schema.storeHours).where(inArray(schema.storeHours.storeId, ids)),
    db
      .select({ e: schema.storeExceptions, storeId: schema.storeExceptionStores.storeId })
      .from(schema.storeExceptions)
      .innerJoin(schema.storeExceptionStores, eq(schema.storeExceptionStores.exceptionId, schema.storeExceptions.id))
      .where(and(inArray(schema.storeExceptionStores.storeId, ids), isNull(schema.storeExceptions.deletedAt), gte(schema.storeExceptions.endDate, historyFrom), lte(schema.storeExceptions.startDate, addDays(nextWeek, 5)))),
    db.select().from(schema.touchpointFlags).where(and(inArray(schema.touchpointFlags.storeId, ids), gte(schema.touchpointFlags.date, addDays(today, -30)))),
    db.select({ storeId: schema.touchpointImports.storeId }).from(schema.touchpointImports).where(and(inArray(schema.touchpointImports.storeId, ids), gte(schema.touchpointImports.toDate, addDays(today, -30)))),
    db.select().from(schema.punches).where(and(inArray(schema.punches.storeId, ids), gte(schema.punches.at, lastWeekFrom - DAY), lte(schema.punches.at, lastWeekTo + DAY), isNull(schema.punches.deletedAt))),
    // Attendance flags found in the response window, plus any still open (for review times and waiting).
    db.select().from(schema.attendanceFlags).where(and(inArray(schema.attendanceFlags.storeId, ids), or(gte(schema.attendanceFlags.createdAt, since), gte(schema.attendanceFlags.date, addDays(today, -28)), eq(schema.attendanceFlags.status, 'open')))),
    db.select({ storeId: schema.weeks.storeId, first: min(schema.weeks.weekStart) }).from(schema.weeks).where(inArray(schema.weeks.storeId, ids)).groupBy(schema.weeks.storeId),
    db.select({ storeId: schema.punches.storeId, n: count() }).from(schema.punches).where(and(inArray(schema.punches.storeId, ids), gte(schema.punches.at, now - 30 * DAY), isNull(schema.punches.deletedAt))).groupBy(schema.punches.storeId),
    db
      .select({ storeId: schema.promoStores.storeId, name: schema.promos.name, startDate: schema.promos.startDate, endDate: schema.promos.endDate })
      .from(schema.promos)
      .innerJoin(schema.promoStores, eq(schema.promoStores.promoId, schema.promos.id))
      .where(and(inArray(schema.promoStores.storeId, ids), isNull(schema.promos.deletedAt), gte(schema.promos.endDate, historyFrom), lte(schema.promos.startDate, addDays(nextWeek, 5)))),
  ])
  const raises = raiseRows.filter((r) => r.status === 'pending' || r.status === 'awaiting_admin')
  const availability = new Map(availRows.map(({ a }) => [a.userId, { days: a.days, weekMinutes: a.weekMinutes } as Availability]))
  const limits = { minutesBeforeOpen: settings.scheduling.minutesBeforeOpen, minutesAfterClose: settings.scheduling.minutesAfterClose }
  const daysAgo = (from: number, to: number) => (to - from) / DAY

  return stores.map((store) => {
    const team = users.filter((u) => u.storeId === store.id && u.active)
    const manager = team.find((u) => u.access === 'manager') ?? null
    const staff = team.filter((u) => u.access !== 'manager')

    // Manager tasks. Response times include items still waiting (counted up to now), so ignoring them doesn't look fast.
    const myTimeOff = timeOff.filter((r) => r.storeId === store.id && r.createdBy === r.userId && r.status !== 'cancelled')
    const timeOffAnswered = myTimeOff.filter((r) => r.createdAt >= since).map((r) => daysAgo(r.createdAt, r.decidedAt ?? now))
    const timeOffAnswerDays = avg(timeOffAnswered)
    const timeOffWaiting = myTimeOff.filter((r) => r.status === 'pending' && now - r.createdAt >= t.timeOffWaitingDays * DAY).length
    const alertDays = alerts.filter((a) => a.storeId === store.id).map((a) => daysAgo(a.createdAt, a.acknowledgedAt ?? now))
    const availDays = availReqs.filter((r) => r.storeId === store.id && r.status !== 'withdrawn' && r.createdAt >= since).map((r) => daysAgo(r.createdAt, r.decidedAt ?? now))
    const growth = staff.map((p) => ({ p, g: growthSchedule(p, settings, today) }))
    const reviewsOverdue = growth.filter((x) => x.g.reviewDue === 'overdue').length
    // Raise checks for the store manager (their own goes to the regional and isn't counted here).
    const myChecks = raiseChecks.filter((f) => f.storeId === store.id && f.audience === 'manager')
    const raiseChecksOverdue = myChecks.filter((f) => f.doneAt == null && f.dueDate < today).length
    const repeatedWaits = staff.filter((p) => {
      const since = gradeSinceOf([p.gradeSince, p.hireDate, p.lastRaiseDate])
      return waitStreak(myChecks.filter((f) => f.userId === p.id), since ? zonedToUtc(since, 0, store.timezone) : 0) >= t.raiseWaitsInARow
    }).length
    const followUpsOverdue = followUps.filter((f) => f.storeId === store.id && f.kind !== 'raise_check' && f.audience === 'manager' && f.dueDate < today).length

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
    const CORE = corePositions(store.layout)
    const missingCoreDays = openDays.filter((d) => {
      const covered = new Set(myShifts.filter((s) => s.date === d).flatMap((s) => s.segments.map((x) => x.position)))
      return CORE.some((p) => !covered.has(p))
    }).length
    const weekMinutes = (ws: string) => myShifts.filter((s) => mondayOf(s.date) === ws).reduce((a, s) => a + shiftMinutes(s), 0)
    // Weeks with a holiday, closure, special hours or promo aren't typical: skip them on both sides of the comparison.
    const myPromos = promoRows.filter((p) => p.storeId === store.id)
    const unusual = (ws: string): string | null => {
      const sat = addDays(ws, 5)
      const e = ex.find((x) => x.startDate <= sat && x.endDate >= ws)
      if (e) return e.type === 'closed' ? `a closure (${e.name})` : `special hours (${e.name})`
      const p = myPromos.find((x) => x.startDate <= sat && x.endDate >= ws)
      return p ? `a promo (${p.name})` : null
    }
    const usualWeeks = Array.from({ length: 8 }, (_, i) => addDays(thisWeek, -7 * (i + 1))).filter((ws) => ws >= historyFrom && !unusual(ws))
    const typical = avg(usualWeeks.slice(0, 4).map(weekMinutes).filter((m) => m > 0))
    const crewSince = firstWeeks.find((w) => w.storeId === store.id)?.first ?? null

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

    // Attendance review (docs/attendance.md). The store manager's own flags are reviewed by the regional.
    const myFlags2 = lates.filter((l) => l.storeId === store.id && l.userId !== manager?.id)
    const reviewDays = myFlags2.filter((l) => l.createdAt >= since).map((l) => daysAgo(l.createdAt, l.decidedAt ?? now))
    const facts: StoreFacts = {
      timeOffAnswerDays,
      timeOffCount: timeOffAnswered.length,
      timeOffWaiting,
      lateReviewDays: avg(reviewDays),
      lateReviewCount: reviewDays.length,
      lateWaiting: timecards ? myFlags2.filter((l) => l.status === 'open' && now - l.createdAt >= t.lateWaitingDays * DAY).length : null,
      alertAckDays: avg(alertDays),
      alertCount: alertDays.length,
      availabilityAnswerDays: avg(availDays),
      availabilityCount: availDays.length,
      reviewsOverdue,
      raiseChecksOverdue,
      repeatedWaits,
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
      unusualNextWeek: unusual(nextWeek),
      weeks: weekRows,
      timecards,
      missedClockOuts: myFlags.filter((f) => f.kind === 'missed_out').length,
      retroPunches: myFlags.filter((f) => f.kind === 'retro' || f.kind === 'edit').length,
      punches30: punchCounts.find((c) => c.storeId === store.id)?.n ?? 0,
      lastWeekWorked: timecards ? lastWeekWorked : null,
      lastWeekScheduled: timecards ? lastWeekScheduled : null,
      lateClockIns4w: myFlags2.filter((l) => l.kind === 'late' && l.date >= addDays(today, -28) && l.status !== 'disregarded').length,
      sales: null, // Touchpoint sales import not built yet
      headcount: team.length,
      avgTenureMonths: avg(team.filter((u) => u.hireDate).map((u) => daysBetween(u.hireDate!, today) / 30.44)),
      trainees: team.filter((u) => u.role === 'trainee').length,
      noAvailability: staff.filter((u) => !availability.has(u.id)).length,
      raiseRequestsWaiting: raises.filter((r) => r.storeId === store.id).length,
      crewSince,
      newToCrew: !crewSince || addDays(crewSince, 7 * t.newStoreWeeks) > today,
    }
    return { id: store.id, name: store.name, manager: manager ? displayName(manager) : null, facts, checks: storeChecks(facts, t) }
  })
}
