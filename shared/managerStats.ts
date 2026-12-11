// Manager report: how long people stay Trainees, and turnover, per Store Manager. Pure, tested in test/.
//
// Each event is credited to whoever was Store Manager of the store on the day it happened:
//  - a Trainee "graduates" on the day of their first role change out of Trainee
//  - someone "leaves" on their last day (users.left_date)
// Turnover = people who left ÷ average team size over the same days (the manager themself isn't counted).
// People are counted at the store they're at now; moves between stores aren't tracked yet.
import type { LeftReason } from './constants'
import { addDays, daysBetween } from './dates'

export interface StatPerson {
  id: number
  name: string
  storeId: number
  role: string | null
  access: string
  hireDate: string | null
  leftDate: string | null
  leftReason: LeftReason | null
}
export interface StatRoleChange {
  userId: number
  fromRole: string | null
  toRole: string | null
  date: string
}
export interface ManagerStint {
  storeId: number
  userId: number
  name: string
  startDate: string
  endDate: string | null
}

export const EARLY_LEAVER_DAYS = 90

export interface TraineeOutcome {
  personId: number
  name: string
  start: string // hire date
  end: string | null // promoted or left; null = still a Trainee
  days: number // so far, if still a Trainee
  outcome: 'graduated' | 'left' | 'current'
  toRole: string | null
}

/** Everyone who started as a Trainee: when they stopped being one, and how. */
export function traineeOutcomes(people: StatPerson[], changes: StatRoleChange[], today: string): TraineeOutcome[] {
  const byUser = new Map<number, StatRoleChange[]>()
  for (const c of [...changes].sort((a, b) => a.date.localeCompare(b.date))) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c])
  const out: TraineeOutcome[] = []
  for (const p of people) {
    if (!p.hireDate) continue
    const mine = byUser.get(p.id) ?? []
    const firstRole = mine.length ? mine[0].fromRole : p.role
    if (firstRole !== 'trainee') continue
    const promo = mine.find((c) => c.fromRole === 'trainee' && c.toRole !== 'trainee')
    if (promo) out.push({ personId: p.id, name: p.name, start: p.hireDate, end: promo.date, days: Math.max(0, daysBetween(p.hireDate, promo.date)), outcome: 'graduated', toRole: promo.toRole })
    else if (p.leftDate) out.push({ personId: p.id, name: p.name, start: p.hireDate, end: p.leftDate, days: Math.max(0, daysBetween(p.hireDate, p.leftDate)), outcome: 'left', toRole: null })
    else out.push({ personId: p.id, name: p.name, start: p.hireDate, end: null, days: Math.max(0, daysBetween(p.hireDate, today)), outcome: 'current', toRole: null })
  }
  return out
}

/** Team size on a date: hired on or before, not yet gone, not a Store Manager. */
export function headcount(people: StatPerson[], storeId: number, date: string): number {
  return people.filter((p) => p.storeId === storeId && p.access !== 'manager' && p.hireDate != null && p.hireDate <= date && (p.leftDate == null || p.leftDate > date)).length
}

/** Average team size between two dates, sampled weekly. */
export function averageHeadcount(people: StatPerson[], storeId: number, from: string, to: string): number {
  const samples: number[] = []
  let last = from
  for (let d = from; d <= to; d = addDays(d, 7)) (samples.push(headcount(people, storeId, d)), (last = d))
  if (last !== to) samples.push(headcount(people, storeId, to))
  return samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0
}

export interface Leaver {
  personId: number
  name: string
  hireDate: string | null
  leftDate: string
  daysEmployed: number | null
  reason: LeftReason | null
  early: boolean
}

export interface ManagerRow {
  managerId: number
  manager: string
  storeId: number
  from: string // the days counted: the report window ∩ their time as manager
  to: string
  current: boolean
  managingSince: string
  trainee: {
    graduated: number
    avgDays: number | null
    medianDays: number | null
    leftAsTrainee: number
    current: number // Trainees now (current manager only)
    longestCurrentDays: number | null
    list: TraineeOutcome[]
  }
  turnover: {
    left: number
    byReason: Partial<Record<LeftReason | 'unknown', number>>
    early: number // left within 90 days of being hired
    avgTeam: number
    rate: number | null // left ÷ average team, for these days
    annualRate: number | null // the same, scaled to a year
    leavers: Leaver[]
  }
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)
}
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null)

/** One row per manager stint that overlaps [from, to]. */
export function managerRows(stints: ManagerStint[], people: StatPerson[], changes: StatRoleChange[], from: string, to: string, today: string): ManagerRow[] {
  const trainees = traineeOutcomes(people, changes, today)
  const rows: ManagerRow[] = []
  for (const s of stints) {
    const a = s.startDate > from ? s.startDate : from
    const b = s.endDate && s.endDate < to ? s.endDate : to
    if (a > b) continue
    const atStore = new Set(people.filter((p) => p.storeId === s.storeId).map((p) => p.id))
    const inRange = (d: string | null) => d != null && d >= a && d <= b
    const current = s.endDate == null

    const t = trainees.filter((x) => atStore.has(x.personId))
    const graduated = t.filter((x) => x.outcome === 'graduated' && inRange(x.end))
    const leftT = t.filter((x) => x.outcome === 'left' && inRange(x.end))
    const now = current ? t.filter((x) => x.outcome === 'current') : []

    const leavers: Leaver[] = people
      .filter((p) => p.storeId === s.storeId && p.id !== s.userId && p.access !== 'manager' && inRange(p.leftDate))
      .map((p) => {
        const days = p.hireDate ? daysBetween(p.hireDate, p.leftDate!) : null
        return { personId: p.id, name: p.name, hireDate: p.hireDate, leftDate: p.leftDate!, daysEmployed: days, reason: p.leftReason, early: days != null && days <= EARLY_LEAVER_DAYS }
      })
      .sort((x, y) => y.leftDate.localeCompare(x.leftDate))
    const byReason: ManagerRow['turnover']['byReason'] = {}
    for (const l of leavers) byReason[l.reason ?? 'unknown'] = (byReason[l.reason ?? 'unknown'] ?? 0) + 1
    const avgTeam = averageHeadcount(people, s.storeId, a, b)
    const days = daysBetween(a, b) + 1
    const rate = avgTeam > 0 ? leavers.length / avgTeam : null

    rows.push({
      managerId: s.userId,
      manager: s.name,
      storeId: s.storeId,
      from: a,
      to: b,
      current,
      managingSince: s.startDate,
      trainee: {
        graduated: graduated.length,
        avgDays: avg(graduated.map((x) => x.days)),
        medianDays: median(graduated.map((x) => x.days)),
        leftAsTrainee: leftT.length,
        current: now.length,
        longestCurrentDays: now.length ? Math.max(...now.map((x) => x.days)) : null,
        list: [...graduated, ...leftT, ...now].sort((x, y) => (y.end ?? today).localeCompare(x.end ?? today)),
      },
      turnover: {
        left: leavers.length,
        byReason,
        early: leavers.filter((l) => l.early).length,
        avgTeam: Math.round(avgTeam * 10) / 10,
        rate,
        annualRate: rate == null ? null : (rate * 365) / days,
        leavers,
      },
    })
  }
  return rows
}

/** Comparison line across all rows: trainee days over every graduate, turnover over the combined team. */
export function averages(rows: ManagerRow[]) {
  const grads = rows.flatMap((r) => r.trainee.list.filter((x) => x.outcome === 'graduated').map((x) => x.days))
  const left = rows.reduce((n, r) => n + r.turnover.left, 0)
  const team = rows.reduce((n, r) => n + r.turnover.avgTeam, 0)
  const weightedDays = rows.reduce((n, r) => n + r.turnover.avgTeam * (daysBetween(r.from, r.to) + 1), 0)
  return {
    traineeAvgDays: avg(grads),
    traineeMedianDays: median(grads),
    graduated: grads.length,
    left,
    early: rows.reduce((n, r) => n + r.turnover.early, 0),
    annualRate: weightedDays > 0 ? (left * 365) / weightedDays : null,
    avgTeam: team,
  }
}
