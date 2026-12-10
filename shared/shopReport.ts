// Shop report: the regional manager's scorecard of each store and its manager (docs/shop-report.md).
// Decided by Dustin, Dec 10, 2026: regionals and admins only; Copy summary, no automatic sends; its own page.
// Thresholds start as the spec's placeholders and live in settings.shopReport.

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
  reviewsOverdue: Band
  raisesOverdue: Band
  followUpsOverdue: Band
  onTimeWeeks: number // weeks looked back for "published on time"
  onTimePct: Band // [on track at least, watch at least]: higher is better
  buildMinutes: Band
  outsideAvailability: Band
  outsideHours: Band
  over40: Band
  missingCoreDays: Band
  hoursVsTypicalPct: Band
  missedClockOuts: Band
  retroPunches: Band
  workedVsScheduledPct: Band
  salesDownPct: number // week-over-week drop at or past this is Behind; any smaller drop is Watch
  responseLookbackDays: number // how far back response times are averaged
}

export const DEFAULT_SHOP_REPORT: ShopReportSettings = {
  timeOffAnswerDays: [2, 4],
  timeOffWaitingDays: 3,
  timeOffWaiting: [0, 1],
  lateReviewDays: [2, 4],
  lateWaitingDays: 2,
  lateWaiting: [0, 2],
  alertAckDays: [1, 3],
  availabilityAnswerDays: [2, 4],
  reviewsOverdue: [0, 2],
  raisesOverdue: [0, 2],
  followUpsOverdue: [0, 2],
  onTimeWeeks: 6,
  onTimePct: [100, 80],
  buildMinutes: [60, 120],
  outsideAvailability: [0, 3],
  outsideHours: [0, 2],
  over40: [0, 2],
  missingCoreDays: [0, 2],
  hoursVsTypicalPct: [10, 20],
  missedClockOuts: [0, 1],
  retroPunches: [0, 3],
  workedVsScheduledPct: [5, 12],
  salesDownPct: 5,
  responseLookbackDays: 90,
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

/** Week-over-week change: up = On track, down less than `downPct` = Watch, down more = Behind. */
export function rateChange(pct: number | null, downPct: number): Rating {
  if (pct == null || !Number.isFinite(pct)) return 'none'
  return pct >= 0 ? 'ok' : pct > -downPct ? 'watch' : 'behind'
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
  timeOffWaiting: number
  lateReviewDays: number | null // null until the attendance review page exists
  lateWaiting: number | null
  alertAckDays: number | null
  availabilityAnswerDays: number | null
  reviewsOverdue: number
  raisesOverdue: number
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
  typicalWeekMinutes: number | null
  weeks: WeekRow[]
  // Timecards (Touchpoint)
  timecards: boolean // false when no Touchpoint timecards were imported in 30 days
  missedClockOuts: number
  retroPunches: number
  lastWeekWorked: number | null
  lastWeekScheduled: number | null
  lateClockIns4w: number
  // Trend (needs Touchpoint sales; not built yet)
  sales: null | { lastWeekCents: number; prevWeekCents: number; splh: number | null; prevSplh: number | null; laborPct: number | null }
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
}

const n = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`
const days = (v: number | null) => (v == null ? '—' : `${v < 10 ? v.toFixed(1).replace(/\.0$/, '') : Math.round(v)} day${v === 1 ? '' : 's'}`)
const pct = (v: number | null, signed = false) => (v == null ? '—' : `${signed && v > 0 ? '+' : ''}${Math.round(v)}%`)
const mins = (v: number | null) => (v == null ? '—' : v < 60 ? `${Math.round(v)} min` : `${Math.floor(v / 60)} hr${Math.round(v % 60) ? ` ${Math.round(v % 60)} min` : ''}`)

export function storeChecks(f: StoreFacts, t: ShopReportSettings): Check[] {
  const hoursVsTypical = f.typicalWeekMinutes ? pctChange(f.typicalWeekMinutes, f.nextWeekMinutes) : null
  const workedVsSched = f.lastWeekScheduled ? pctChange(f.lastWeekScheduled, f.lastWeekWorked) : null
  const tc = (v: number) => (f.timecards ? v : null)
  const noTimecards = f.timecards ? undefined : 'No Touchpoint timecards imported in the last 30 days.'
  const noSales = 'Needs the Touchpoint sales import (not built yet).'
  const salesPct = f.sales ? pctChange(f.sales.prevWeekCents, f.sales.lastWeekCents) : null
  const splhPct = f.sales ? pctChange(f.sales.prevSplh, f.sales.splh) : null
  const checks: Check[] = [
    // Manager tasks
    { key: 'timeOffAnswer', section: 'tasks', label: 'Time-off requests answered in (avg)', value: days(f.timeOffAnswerDays), rating: rateMax(f.timeOffAnswerDays, t.timeOffAnswerDays), attention: `time-off requests take ${days(f.timeOffAnswerDays)} to answer`, link: '/time-off' },
    { key: 'timeOffWaiting', section: 'tasks', label: `Time-off requests waiting ${t.timeOffWaitingDays}+ days`, value: String(f.timeOffWaiting), rating: rateMax(f.timeOffWaiting, t.timeOffWaiting), attention: `time-off requests waiting ${t.timeOffWaitingDays}+ days — ${f.timeOffWaiting}`, link: '/time-off' },
    { key: 'lateReview', section: 'tasks', label: 'Late clock-ins reviewed in (avg)', value: days(f.lateReviewDays), rating: rateMax(f.lateReviewDays, t.lateReviewDays), attention: `late clock-ins take ${days(f.lateReviewDays)} to review`, link: '/dashboard', note: f.lateReviewDays == null ? 'Needs the attendance review page (not built yet).' : undefined },
    { key: 'lateWaiting', section: 'tasks', label: `Late clock-ins waiting ${t.lateWaitingDays}+ days`, value: f.lateWaiting == null ? '—' : String(f.lateWaiting), rating: rateMax(f.lateWaiting, t.lateWaiting), attention: `late clock-ins waiting ${t.lateWaitingDays}+ days — ${f.lateWaiting}`, link: '/dashboard', note: f.lateWaiting == null ? 'Needs the attendance review page (not built yet).' : undefined },
    { key: 'alertAck', section: 'tasks', label: 'Regional updates acknowledged in (avg)', value: days(f.alertAckDays), rating: rateMax(f.alertAckDays, t.alertAckDays), attention: `regional updates take ${days(f.alertAckDays)} to acknowledge`, link: '/dashboard' },
    { key: 'availabilityAnswer', section: 'tasks', label: 'Availability changes answered in (avg)', value: days(f.availabilityAnswerDays), rating: rateMax(f.availabilityAnswerDays, t.availabilityAnswerDays), attention: `availability changes take ${days(f.availabilityAnswerDays)} to answer`, link: '/dashboard' },
    { key: 'reviewsOverdue', section: 'tasks', label: 'Reviews overdue', value: String(f.reviewsOverdue), rating: rateMax(f.reviewsOverdue, t.reviewsOverdue), attention: `reviews overdue — ${f.reviewsOverdue}`, link: '/team' },
    { key: 'raisesOverdue', section: 'tasks', label: 'Raises overdue (not yet recommended)', value: String(f.raisesOverdue), rating: rateMax(f.raisesOverdue, t.raisesOverdue), attention: `raises overdue — ${f.raisesOverdue}`, link: '/team' },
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
    { key: 'buildTime', section: 'scheduling', label: 'Time spent building a week (avg)', value: mins(f.buildMinutesAvg), rating: rateMax(f.buildMinutesAvg, t.buildMinutes), attention: `building a week takes ${mins(f.buildMinutesAvg)}`, link: '/schedule' },
    { key: 'outsideAvailability', section: 'scheduling', label: 'Shifts outside availability (this week and next)', value: String(f.outsideAvailability), rating: rateMax(f.outsideAvailability, t.outsideAvailability), attention: `shifts outside availability — ${f.outsideAvailability}`, link: '/schedule' },
    { key: 'outsideHours', section: 'scheduling', label: 'Shifts outside store hours (this week and next)', value: String(f.outsideHours), rating: rateMax(f.outsideHours, t.outsideHours), attention: `shifts outside store hours — ${f.outsideHours}`, link: '/schedule' },
    { key: 'over40', section: 'scheduling', label: 'People over 40 hours (this week and next)', value: String(f.over40), rating: rateMax(f.over40, t.over40), attention: `people scheduled over 40 hours — ${f.over40}`, link: '/schedule' },
    { key: 'missingCore', section: 'scheduling', label: 'Days missing Window, Hot Bar or Middle (this week and next)', value: String(f.missingCoreDays), rating: rateMax(f.missingCoreDays, t.missingCoreDays), attention: `days missing Window, Hot Bar or Middle — ${f.missingCoreDays}`, link: '/schedule' },
    {
      key: 'hoursVsTypical',
      section: 'scheduling',
      label: 'Hours scheduled next week vs a typical week',
      value: hoursVsTypical == null ? '—' : `${Math.round(f.nextWeekMinutes / 60)}h vs ${Math.round(f.typicalWeekMinutes! / 60)}h (${pct(hoursVsTypical, true)})`,
      rating: rateMax(hoursVsTypical == null ? null : Math.abs(hoursVsTypical), t.hoursVsTypicalPct),
      attention: `next week's hours are ${pct(hoursVsTypical, true)} vs a typical week`,
      link: '/schedule',
      note: hoursVsTypical == null ? 'Needs a few published weeks to compare against.' : undefined,
    },
    // Timecards
    { key: 'missedClockOuts', section: 'timecards', label: 'Missed clock-outs (30 days)', value: f.timecards ? String(f.missedClockOuts) : '—', rating: rateMax(tc(f.missedClockOuts), t.missedClockOuts), attention: `missed clock-outs in 30 days — ${f.missedClockOuts}`, link: '/timesheets', note: noTimecards },
    { key: 'retroPunches', section: 'timecards', label: 'Punches added or edited after the fact (30 days)', value: f.timecards ? String(f.retroPunches) : '—', rating: rateMax(tc(f.retroPunches), t.retroPunches), attention: `punches added or edited after the fact — ${f.retroPunches}`, link: '/timesheets', note: noTimecards },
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
    { key: 'salesWow', section: 'trend', label: 'Sales, week over week', value: pct(salesPct, true), rating: rateChange(salesPct, t.salesDownPct), attention: `sales ${pct(salesPct, true)} week over week`, link: '/dashboard', note: f.sales ? undefined : noSales },
    { key: 'splhWow', section: 'trend', label: 'Sales per labor hour, week over week', value: pct(splhPct, true), rating: rateChange(splhPct, t.salesDownPct), attention: `sales per labor hour ${pct(splhPct, true)} week over week`, link: '/dashboard', note: f.sales ? undefined : noSales },
  ]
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
export function summaryText(stores: { id: number; name: string; manager: string | null; checks: Check[] }[], generatedFor: string): string {
  const lines = [`Shop report · ${generatedFor}`, '']
  for (const s of stores) {
    const sc = score(s.checks)
    lines.push(`${s.name}${s.manager ? ` (${s.manager})` : ''}: ${sc.onTrack}/${sc.rated} on track${sc.behind ? `, ${sc.behind} behind` : ''}${sc.watch ? `, ${sc.watch} to watch` : ''}`)
  }
  const behind = stores.flatMap((s) => s.checks.filter((c) => c.rating === 'behind').map((c) => `- ${s.name}: ${c.attention}`))
  if (behind.length) lines.push('', 'Behind:', ...behind)
  return lines.join('\n')
}
