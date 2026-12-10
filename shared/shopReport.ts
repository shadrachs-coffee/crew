// Shop report: the regional manager's scorecard of each store and its manager (docs/shop-report.md).
// Decided by Dustin, Dec 10, 2026: regionals and admins only; Copy summary, no automatic sends; its own page.
// Thresholds live in settings.shopReport. Dustin's revisions (Dec 10, 2026): rates instead of counts where store size
// matters, a minimum number of items before rating a response time, unusual weeks skipped, build time shown but not
// rated, and stores new to Crew shown as New for their first weeks.

export type Rating = 'ok' | 'watch' | 'behind' | 'none'

export const RATING_LABEL: Record<Rating, string> = { ok: 'On track', watch: 'Watch', behind: 'Behind', none: 'No data' }
export const RATING_MARK: Record<Rating, string> = { ok: '✓', watch: '!', behind: '✕', none: '–' }

/** [on track up to, watch up to]. Above the second number is Behind. */
export type Band = [number, number]

export interface ShopReportSettings {
  timeOffAnswerDays: Band
  timeOffWaitingDays: number // a request counts as waiting after this many days
  timeOffWaiting: Band
  lateReviewDays: Band
  lateWaitingDays: number
  lateWaiting: Band
  alertAckDays: Band
  availabilityAnswerDays: Band
  minItems: number // response times are rated only when at least this many items reached the manager
  reviewsOverdue: Band
  raiseChecksOverdue: Band // raise checks past due with no decision (recommend or wait)
  raiseWaitsInARow: number // a person whose raise check ended in Wait this many times in a row is flagged
  repeatedWaits: Band // people at or past raiseWaitsInARow
  followUpsOverdue: Band
  onTimeWeeks: number // weeks looked back for "published on time"
  onTimePct: Band // [on track at least, watch at least]: higher is better
  outsideAvailability: Band // counts only people who have set availability
  outsideHours: Band
  perTeamMembers: number // over 40 is rated per this many team members
  over40: Band // per `perTeamMembers` team members
  missingCoreDays: Band
  hoursVsTypicalPct: Band // weeks with a holiday, closure, special hours or promo are skipped
  missedClockOuts: Band
  retroPunchPct: Band // % of punches in 30 days added or edited after the fact
  workedVsScheduledPct: Band
  salesDownPct: Band // drop vs the 4-week average: [on track down to, watch down to]; past that is Behind
  responseLookbackDays: number // how far back response times are averaged
  newStoreWeeks: number // a store's first weeks on Crew show New instead of ratings
}

export const DEFAULT_SHOP_REPORT: ShopReportSettings = {
  timeOffAnswerDays: [2, 4],
  timeOffWaitingDays: 3,
  timeOffWaiting: [0, 1],
  lateReviewDays: [2, 4],
  lateWaitingDays: 2,
  lateWaiting: [0, 2],
  alertAckDays: [2, 4],
  availabilityAnswerDays: [2, 4],
  minItems: 3,
  reviewsOverdue: [0, 1],
  raiseChecksOverdue: [0, 1],
  raiseWaitsInARow: 3,
  repeatedWaits: [0, 2],
  followUpsOverdue: [0, 2],
  onTimeWeeks: 6,
  onTimePct: [100, 80],
  outsideAvailability: [1, 4],
  outsideHours: [0, 2],
  perTeamMembers: 15,
  over40: [0, 1],
  missingCoreDays: [0, 2],
  hoursVsTypicalPct: [15, 25],
  missedClockOuts: [0, 1],
  retroPunchPct: [2, 5],
  workedVsScheduledPct: [5, 10],
  salesDownPct: [3, 10],
  responseLookbackDays: 90,
  newStoreWeeks: 4,
}

/** Lower is better. */
export function rateMax(v: number | null, [ok, watch]: Band): Rating {
  if (v == null || !Number.isFinite(v)) return 'none'
  return v <= ok ? 'ok' : v <= watch ? 'watch' : 'behind'
}

/** Higher is better. */
export function rateMin(v: number | null, [ok, watch]: Band): Rating {
  if (v == null || !Number.isFinite(v)) return 'none'
  return v >= ok ? 'ok' : v >= watch ? 'watch' : 'behind'
}

/** A % change where drops are bad: down up to `ok` = On track, up to `watch` = Watch, more = Behind. */
export function rateChange(pct: number | null, [ok, watch]: Band): Rating {
  if (pct == null || !Number.isFinite(pct)) return 'none'
  return pct >= -ok ? 'ok' : pct >= -watch ? 'watch' : 'behind'
}

/** Average of numbers, or null when there are none. */
export const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

/** Percent change from a to b (null when a is 0 or missing). */
export function pctChange(from: number | null, to: number | null): number | null {
  if (from == null || to == null || from === 0) return null
  return ((to - from) / from) * 100
}

// ---------------------------------------------------------------------------
// The facts the server gathers for each store. Null means no data.
// ---------------------------------------------------------------------------

export interface WeekRow {
  week: string
  editCount: number
  buildMinutes: number
  firstPublishedAt: number | null
  daysAhead: number | null // days between first publish and the week's Monday
  onTime: boolean | null
  inCrew: boolean // false for weeks from before the store used Crew (no record at all)
}

export interface StoreFacts {
  // Manager tasks
  timeOffAnswerDays: number | null
  timeOffCount: number // requests behind the average
  timeOffWaiting: number
  lateReviewDays: number | null // attendance flags: found → logged or disregarded (still waiting counts up to now)
  lateReviewCount: number
  lateWaiting: number | null // null when the store has no Touchpoint timecards
  alertAckDays: number | null
  alertCount: number
  availabilityAnswerDays: number | null
  availabilityCount: number
  reviewsOverdue: number
  raiseChecksOverdue: number
  repeatedWaits: number // people whose raise check ended in Wait raiseWaitsInARow+ times in a row
  followUpsOverdue: number
  // Scheduling
  weeksOverdue: number
  onTimePct: number | null
  onTimeWeeks: number // weeks counted
  avgDaysAhead: number | null
  nextDeadline: { week: string; at: number; msLeft: number; urgent: boolean } | null
  buildMinutesAvg: number | null
  outsideAvailability: number
  outsideHours: number
  over40: number
  missingCoreDays: number
  nextWeekMinutes: number
  typicalWeekMinutes: number | null // average of the last 4 usual weeks
  unusualNextWeek: string | null // why next week isn't compared (holiday, special hours, promo)
  weeks: WeekRow[]
  // Timecards (Touchpoint)
  timecards: boolean // false when no Touchpoint timecards were imported in 30 days
  missedClockOuts: number
  retroPunches: number
  punches30: number // all punches in the same 30 days
  lastWeekWorked: number | null
  lastWeekScheduled: number | null
  lateClockIns4w: number
  // Trend (needs Touchpoint sales; not built yet). Last week vs the average of the 4 usual weeks before it.
  sales: null | { lastWeekCents: number; typicalWeekCents: number | null; splh: number | null; typicalSplh: number | null; laborPct: number | null }
  // Store age
  crewSince: string | null // the first week the store has on Crew
  newToCrew: boolean // in its first `newStoreWeeks` weeks: shown as New, not rated
  // Team
  headcount: number
  avgTenureMonths: number | null
  trainees: number
  noAvailability: number
  raiseRequestsWaiting: number
}

export type Section = 'tasks' | 'scheduling' | 'timecards' | 'trend'
export const SECTION_LABEL: Record<Section, string> = { tasks: 'Manager tasks', scheduling: 'Scheduling', timecards: 'Timecards', trend: 'How the shop is trending' }

export interface Check {
  key: string
  section: Section
  label: string
  value: string // shown next to the rating
  rating: Rating
  /** Short text for "Needs attention" and the summary, e.g. "time-off requests waiting 3+ days — 2". */
  attention: string
  link: string // where to go to fix it (store-relative)
  note?: string // why there's no data, etc.
  info?: boolean // shown for context, never rated
}

const n = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`
const days = (v: number | null) => (v == null ? '—' : `${v < 10 ? v.toFixed(1).replace(/\.0$/, '') : Math.round(v)} day${v === 1 ? '' : 's'}`)
const pct = (v: number | null, signed = false) => (v == null ? '—' : `${signed && v > 0 ? '+' : ''}${Math.round(v)}%`)
const fmt1 = (v: number) => v.toFixed(1).replace(/\.0$/, '')
const mins = (v: number | null) => (v == null ? '—' : v < 60 ? `${Math.round(v)} min` : `${Math.floor(v / 60)} hr${Math.round(v % 60) ? ` ${Math.round(v % 60)} min` : ''}`)

export function storeChecks(f: StoreFacts, t: ShopReportSettings): Check[] {
  const hoursVsTypical = f.typicalWeekMinutes ? pctChange(f.typicalWeekMinutes, f.nextWeekMinutes) : null
  const workedVsSched = f.lastWeekScheduled ? pctChange(f.lastWeekScheduled, f.lastWeekWorked) : null
  const tc = (v: number) => (f.timecards ? v : null)
  const noTimecards = f.timecards ? undefined : 'No Touchpoint timecards imported in the last 30 days.'
  const noSales = 'Needs the Touchpoint sales import (not built yet).'
  const salesPct = f.sales ? pctChange(f.sales.typicalWeekCents, f.sales.lastWeekCents) : null
  const splhPct = f.sales ? pctChange(f.sales.typicalSplh, f.sales.splh) : null
  // Response times need a few items before they mean anything.
  const enough = (v: number | null, count: number) => (count >= t.minItems ? v : null)
  const few = (count: number, what: string) => (count >= t.minItems ? undefined : count ? `Only ${n(count, what)} in ${t.responseLookbackDays} days; rated from ${t.minItems}.` : `No ${what}s in ${t.responseLookbackDays} days.`)
  const per = t.perTeamMembers
  const over40Rate = f.headcount ? (f.over40 * per) / f.headcount : null
  const retroPct = f.punches30 ? (f.retroPunches / f.punches30) * 100 : null
  const checks: Check[] = [
    // Manager tasks
    { key: 'timeOffAnswer', section: 'tasks', label: 'Time-off requests answered in (avg)', value: days(f.timeOffAnswerDays), rating: rateMax(enough(f.timeOffAnswerDays, f.timeOffCount), t.timeOffAnswerDays), attention: `time-off requests take ${days(f.timeOffAnswerDays)} to answer`, link: '/time-off', note: few(f.timeOffCount, 'request') },
    { key: 'timeOffWaiting', section: 'tasks', label: `Time-off requests waiting ${t.timeOffWaitingDays}+ days`, value: String(f.timeOffWaiting), rating: rateMax(f.timeOffWaiting, t.timeOffWaiting), attention: `time-off requests waiting ${t.timeOffWaitingDays}+ days — ${f.timeOffWaiting}`, link: '/time-off' },
    { key: 'lateReview', section: 'tasks', label: 'Attendance flags reviewed in (avg)', value: days(f.lateReviewDays), rating: rateMax(enough(f.lateReviewDays, f.lateReviewCount), t.lateReviewDays), attention: `attendance flags take ${days(f.lateReviewDays)} to review`, link: '/attendance', note: f.timecards ? few(f.lateReviewCount, 'flag') : noTimecards },
    { key: 'lateWaiting', section: 'tasks', label: `Attendance flags waiting ${t.lateWaitingDays}+ days`, value: f.lateWaiting == null ? '—' : String(f.lateWaiting), rating: rateMax(f.lateWaiting, t.lateWaiting), attention: `attendance flags waiting ${t.lateWaitingDays}+ days — ${f.lateWaiting}`, link: '/attendance', note: f.lateWaiting == null ? noTimecards : undefined },
    { key: 'alertAck', section: 'tasks', label: 'Regional updates acknowledged in (avg)', value: days(f.alertAckDays), rating: rateMax(enough(f.alertAckDays, f.alertCount), t.alertAckDays), attention: `regional updates take ${days(f.alertAckDays)} to acknowledge`, link: '/dashboard', note: few(f.alertCount, 'update') },
    { key: 'availabilityAnswer', section: 'tasks', label: 'Availability changes answered in (avg)', value: days(f.availabilityAnswerDays), rating: rateMax(enough(f.availabilityAnswerDays, f.availabilityCount), t.availabilityAnswerDays), attention: `availability changes take ${days(f.availabilityAnswerDays)} to answer`, link: '/dashboard', note: few(f.availabilityCount, 'change') },
    { key: 'reviewsOverdue', section: 'tasks', label: 'Reviews overdue', value: String(f.reviewsOverdue), rating: rateMax(f.reviewsOverdue, t.reviewsOverdue), attention: `reviews overdue — ${f.reviewsOverdue}`, link: '/team' },
    { key: 'raiseChecksOverdue', section: 'tasks', label: 'Raise checks overdue (no decision yet)', value: String(f.raiseChecksOverdue), rating: rateMax(f.raiseChecksOverdue, t.raiseChecksOverdue), attention: `raise checks overdue — ${f.raiseChecksOverdue}`, link: '/team' },
    { key: 'repeatedWaits', section: 'tasks', label: `People told to wait ${t.raiseWaitsInARow}+ times in a row`, value: String(f.repeatedWaits), rating: rateMax(f.repeatedWaits, t.repeatedWaits), attention: `people told to wait on a raise ${t.raiseWaitsInARow}+ times in a row — ${f.repeatedWaits}`, link: '/team' },
    { key: 'followUpsOverdue', section: 'tasks', label: 'Follow-ups overdue', value: String(f.followUpsOverdue), rating: rateMax(f.followUpsOverdue, t.followUpsOverdue), attention: `follow-ups overdue — ${f.followUpsOverdue}`, link: '/team' },
    // Scheduling
    { key: 'weeksOverdue', section: 'scheduling', label: 'Weeks past deadline, not published', value: String(f.weeksOverdue), rating: rateMax(f.weeksOverdue, [0, 0]), attention: `schedules overdue — ${f.weeksOverdue}`, link: '/schedule' },
    {
      key: 'onTime',
      section: 'scheduling',
      label: `Published on time, last ${t.onTimeWeeks} weeks`,
      value: f.onTimePct == null ? '—' : `${pct(f.onTimePct)} of ${n(f.onTimeWeeks, 'week')}${f.avgDaysAhead != null ? ` · ${days(f.avgDaysAhead)} ahead on average` : ''}`,
      rating: rateMin(f.onTimePct, t.onTimePct),
      attention: `schedules published on time ${pct(f.onTimePct)} of the last ${n(f.onTimeWeeks, 'week')}`,
      link: '/schedule',
    },
    {
      key: 'nextDeadline',
      section: 'scheduling',
      label: 'Next deadline',
      value: f.nextDeadline ? `${hoursLeft(f.nextDeadline.msLeft)} left` : '—',
      rating: f.nextDeadline ? (f.nextDeadline.urgent ? 'watch' : 'ok') : 'none',
      attention: f.nextDeadline ? `next schedule due in ${hoursLeft(f.nextDeadline.msLeft)}` : '',
      link: f.nextDeadline ? `/schedule?week=${f.nextDeadline.week}` : '/schedule',
    },
    { key: 'buildTime', section: 'scheduling', label: 'Time spent building a week (avg)', value: mins(f.buildMinutesAvg), rating: 'none', attention: '', link: '/schedule', info: true, note: 'For context, not rated: fast can mean last week was copied without a look.' },
    { key: 'outsideAvailability', section: 'scheduling', label: 'Shifts outside availability (this week and next)', note: 'Counts only people who have set availability.', value: String(f.outsideAvailability), rating: rateMax(f.outsideAvailability, t.outsideAvailability), attention: `shifts outside availability — ${f.outsideAvailability}`, link: '/schedule' },
    { key: 'outsideHours', section: 'scheduling', label: 'Shifts outside store hours (this week and next)', value: String(f.outsideHours), rating: rateMax(f.outsideHours, t.outsideHours), attention: `shifts outside store hours — ${f.outsideHours}`, link: '/schedule' },
    { key: 'over40', section: 'scheduling', label: 'People over 40 hours (this week and next)', value: f.over40 && f.headcount ? `${f.over40} (${fmt1(over40Rate!)} per ${per} people)` : String(f.over40), rating: rateMax(over40Rate, t.over40), note: `Rated per ${per} team members.`, attention: `people scheduled over 40 hours — ${f.over40}`, link: '/schedule' },
    { key: 'missingCore', section: 'scheduling', label: 'Days missing Window, Hot Bar or Middle (this week and next)', value: String(f.missingCoreDays), rating: rateMax(f.missingCoreDays, t.missingCoreDays), attention: `days missing Window, Hot Bar or Middle — ${f.missingCoreDays}`, link: '/schedule' },
    {
      key: 'hoursVsTypical',
      section: 'scheduling',
      label: 'Hours scheduled next week vs a typical week',
      value: hoursVsTypical == null ? '—' : `${Math.round(f.nextWeekMinutes / 60)}h vs ${Math.round(f.typicalWeekMinutes! / 60)}h (${pct(hoursVsTypical, true)})`,
      rating: f.unusualNextWeek ? 'none' : rateMax(hoursVsTypical == null ? null : Math.abs(hoursVsTypical), t.hoursVsTypicalPct),
      attention: `next week's hours are ${pct(hoursVsTypical, true)} vs a typical week`,
      link: '/schedule',
      note: f.unusualNextWeek ? `Not rated: next week has ${f.unusualNextWeek}.` : hoursVsTypical == null ? 'Needs a few usual weeks to compare against (holiday and promo weeks are skipped).' : undefined,
    },
    // Timecards
    { key: 'missedClockOuts', section: 'timecards', label: 'Missed clock-outs (30 days)', value: f.timecards ? String(f.missedClockOuts) : '—', rating: rateMax(tc(f.missedClockOuts), t.missedClockOuts), attention: `missed clock-outs in 30 days — ${f.missedClockOuts}`, link: '/timesheets', note: noTimecards },
    {
      key: 'retroPunches',
      section: 'timecards',
      label: 'Punches added or edited after the fact (30 days)',
      value: f.timecards ? (retroPct == null ? String(f.retroPunches) : `${f.retroPunches} of ${f.punches30} (${fmt1(retroPct)}%)`) : '—',
      rating: rateMax(f.timecards ? retroPct : null, t.retroPunchPct),
      attention: `${fmt1(retroPct ?? 0)}% of punches added or edited after the fact (${f.retroPunches})`,
      link: '/timesheets',
      note: noTimecards,
    },
    {
      key: 'workedVsScheduled',
      section: 'timecards',
      label: 'Hours worked vs scheduled (last full week)',
      value: f.timecards && workedVsSched != null ? `${Math.round(f.lastWeekWorked! / 60)}h vs ${Math.round(f.lastWeekScheduled! / 60)}h (${pct(workedVsSched, true)})` : '—',
      rating: rateMax(f.timecards && workedVsSched != null ? Math.abs(workedVsSched) : null, t.workedVsScheduledPct),
      attention: `hours worked were ${pct(workedVsSched, true)} vs scheduled last week`,
      link: '/timesheets',
      note: noTimecards,
    },
    // Trend
    { key: 'salesWow', section: 'trend', label: 'Sales last week vs the 4-week average', value: pct(salesPct, true), rating: rateChange(salesPct, t.salesDownPct), attention: `sales ${pct(salesPct, true)} vs the 4-week average`, link: '/dashboard', note: f.sales ? undefined : noSales },
    { key: 'splhWow', section: 'trend', label: 'Sales per labor hour vs the 4-week average', value: pct(splhPct, true), rating: rateChange(splhPct, t.salesDownPct), attention: `sales per labor hour ${pct(splhPct, true)} vs the 4-week average`, link: '/dashboard', note: f.sales ? undefined : noSales },
  ]
  // A store in its first weeks on Crew shows New instead of ratings: one rough first week shouldn't follow it for months.
  if (f.newToCrew) {
    const note = `New to Crew${f.crewSince ? ` (since the week of ${f.crewSince})` : ''}; rated after ${t.newStoreWeeks} weeks.`
    return checks.map((c) => (c.rating === 'none' ? c : { ...c, rating: 'none' as const, note }))
  }
  return checks
}

function hoursLeft(ms: number): string {
  const h = Math.max(0, Math.floor(ms / 3_600_000))
  return h >= 48 ? `${Math.floor(h / 24)} days` : `${h} hr`
}

export interface StoreScore {
  onTrack: number
  rated: number
  behind: number
  watch: number
}

export function score(checks: Check[]): StoreScore {
  const rated = checks.filter((c) => c.rating !== 'none')
  return { onTrack: rated.filter((c) => c.rating === 'ok').length, rated: rated.length, behind: rated.filter((c) => c.rating === 'behind').length, watch: rated.filter((c) => c.rating === 'watch').length }
}

export interface AttentionItem {
  storeId: number
  storeName: string
  rating: Rating
  text: string
  link: string
}

/** Up to `limit` Behind and Watch items across stores, Behind first. */
export function needsAttention(stores: { id: number; name: string; checks: Check[] }[], limit = 10): AttentionItem[] {
  const items = stores.flatMap((s) => s.checks.filter((c) => c.rating === 'behind' || c.rating === 'watch').map((c) => ({ storeId: s.id, storeName: s.name, rating: c.rating, text: c.attention, link: c.link })))
  return items.sort((a, b) => (a.rating === b.rating ? 0 : a.rating === 'behind' ? -1 : 1)).slice(0, limit)
}

/** Plain-text summary to paste into an email or text. */
export function summaryText(stores: { id: number; name: string; manager: string | null; checks: Check[]; newToCrew?: boolean }[], generatedFor: string): string {
  const lines = [`Shop report · ${generatedFor}`, '']
  for (const s of stores) {
    const sc = score(s.checks)
    if (s.newToCrew) {
      lines.push(`${s.name}${s.manager ? ` (${s.manager})` : ''}: new to Crew, not rated yet`)
      continue
    }
    lines.push(`${s.name}${s.manager ? ` (${s.manager})` : ''}: ${sc.onTrack}/${sc.rated} on track${sc.behind ? `, ${sc.behind} behind` : ''}${sc.watch ? `, ${sc.watch} to watch` : ''}`)
  }
  const behind = stores.flatMap((s) => s.checks.filter((c) => c.rating === 'behind').map((c) => `- ${s.name}: ${c.attention}`))
  if (behind.length) lines.push('', 'Behind:', ...behind)
  return lines.join('\n')
}
