// Calendar-date helpers. Dates are 'YYYY-MM-DD' strings; arithmetic is done in UTC so it never drifts.

export function parseDate(d: string): Date {
  const [y, m, day] = d.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day))
}

export function formatDate(dt: Date): string {
  return dt.toISOString().slice(0, 10)
}

export function addDays(d: string, n: number): string {
  const dt = parseDate(d)
  dt.setUTCDate(dt.getUTCDate() + n)
  return formatDate(dt)
}

/** 0 = Monday … 6 = Sunday */
export function weekdayIndex(d: string): number {
  return (parseDate(d).getUTCDay() + 6) % 7
}

export function isSunday(d: string): boolean {
  return weekdayIndex(d) === 6
}

export function mondayOf(d: string): string {
  return addDays(d, -weekdayIndex(d))
}

/** Monday–Saturday of the week starting `weekStart`. Sundays never appear. */
export function weekDays(weekStart: string): string[] {
  return [0, 1, 2, 3, 4, 5].map((i) => addDays(weekStart, i))
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86_400_000)
}

export function isValidDate(d: unknown): d is string {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && formatDate(parseDate(d)) === d
}

// ---- Time zones ----

const dtfCache = new Map<string, Intl.DateTimeFormat>()
function dtf(tz: string) {
  let f = dtfCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    dtfCache.set(tz, f)
  }
  return f
}

function offsetMs(utcMs: number, tz: string): number {
  const parts = dtf(tz).formatToParts(new Date(utcMs))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/** Local wall-clock (date + minutes from midnight) in `tz` → UTC epoch ms. Minutes may exceed 1440. */
export function zonedToUtc(date: string, minutes: number, tz: string): number {
  const guess = parseDate(date).getTime() + minutes * 60_000
  let utc = guess - offsetMs(guess, tz)
  const second = guess - offsetMs(utc, tz)
  if (second !== utc) utc = second
  return utc
}

/** UTC epoch ms → local date and minutes from midnight in `tz`. */
export function utcToZoned(ms: number, tz: string): { date: string; minutes: number } {
  const local = ms + offsetMs(ms, tz)
  const dt = new Date(local)
  return { date: formatDate(dt), minutes: dt.getUTCHours() * 60 + dt.getUTCMinutes() }
}

export function todayIn(tz: string, now = Date.now()): string {
  return utcToZoned(now, tz).date
}

// ---- Display ----

export function fmtMinutesOfDay(m: number, compact = false): string {
  const h24 = Math.floor(m / 60) % 24
  const mm = m % 60
  const ap = h24 < 12 ? (compact ? 'a' : ' AM') : compact ? 'p' : ' PM'
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  if (compact && mm === 0) return `${h}${ap}`
  return `${h}:${String(mm).padStart(2, '0')}${ap}`
}

export function fmtTimeIn(ms: number, tz: string, compact = false): string {
  return fmtMinutesOfDay(utcToZoned(ms, tz).minutes, compact)
}

export function fmtDuration(min: number): string {
  const sign = min < 0 ? '-' : ''
  const a = Math.abs(Math.round(min))
  const h = Math.floor(a / 60)
  const m = a % 60
  return m === 0 ? `${sign}${h}h` : `${sign}${h}h ${m}m`
}

export function fmtHours(min: number): string {
  return (Math.round((min / 60) * 100) / 100).toFixed(2)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function fmtDate(d: string, withDow = false): string {
  const dt = parseDate(d)
  const s = `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`
  return withDow ? `${DOW[weekdayIndex(d)]}, ${s}` : s
}

export function fmtDateLong(d: string): string {
  const dt = parseDate(d)
  return `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`
}

export function dowLabel(d: string): string {
  return DOW[weekdayIndex(d)]
}

export function fmtWeek(weekStart: string): string {
  return `${fmtDate(weekStart)} – ${fmtDate(addDays(weekStart, 5))}`
}

export function fmtMoney(cents: number | null | undefined): string {
  if (cents == null) return '—'
  return `$${(cents / 100).toFixed(2)}`
}

export function fmtPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164)
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164
}

/** Accepts common US formats; returns E.164 or null. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '')
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return null
}
