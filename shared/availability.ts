import { POSITION_LABEL, POSITIONS, type Position } from './constants'
import { fmtMinutesOfDay, weekdayIndex } from './dates'

/** A block of time someone can work, in minutes after midnight, store time. */
export interface TimeWindow {
  from: number
  to: number
}
/** One day of weekly availability. A day can be split, e.g. 5:30a–10a, then class, then 1p–10p. */
export interface AvailabilityDay {
  on: boolean
  windows: TimeWindow[] // 1 to MAX_WINDOWS, in order, not overlapping
  maxMinutes: number // most hours they want that day
}
export const MAX_WINDOWS = 3
export interface Availability {
  days: AvailabilityDay[] // Mon–Sat
  weekMinutes: number
}

export type PositionPref = 'like' | 'ok' | 'avoid'
export type TimePref = 'am' | 'pm' | 'any'
export interface Preferences {
  positions: Record<Position, PositionPref>
  time: TimePref
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
export const POSITION_PREF_LABEL: Record<PositionPref, string> = { like: 'Favorite', ok: 'Fine', avoid: 'Rather not' }
export const TIME_PREF_LABEL: Record<TimePref, string> = { am: 'Mornings', pm: 'Evenings', any: 'No preference' }
export const TIME_PREF_HINT: Record<TimePref, string> = { am: 'open to early afternoon', pm: 'afternoon to close', any: '' }

export const defaultDay = (): AvailabilityDay => ({ on: true, windows: [{ from: 5 * 60 + 30, to: 22 * 60 }], maxMinutes: 8 * 60 })
export const offDay = (): AvailabilityDay => ({ on: false, windows: [], maxMinutes: 0 })

/** Reads a stored day in either format (single from/to, before split days existed, or windows). */
export function normalizeDay(raw: unknown): AvailabilityDay {
  const d = (raw ?? {}) as Partial<AvailabilityDay> & { from?: number; to?: number }
  if (!d.on) return offDay()
  const windows = Array.isArray(d.windows) ? d.windows.map((w) => ({ from: w.from, to: w.to })) : d.from != null && d.to != null ? [{ from: d.from, to: d.to }] : []
  return { on: true, windows, maxMinutes: d.maxMinutes ?? 0 }
}
export function normalizeAvailability<T extends { days: unknown[] }>(a: T): T & { days: AvailabilityDay[] } {
  return { ...a, days: a.days.map(normalizeDay) }
}
const available = (d: AvailabilityDay) => d.windows.reduce((a, w) => a + (w.to - w.from), 0)
export const defaultAvailability = (): Availability => ({ days: DAY_NAMES.map(defaultDay), weekMinutes: 30 * 60 })
export const defaultPreferences = (): Preferences => ({ positions: Object.fromEntries(POSITIONS.map((p) => [p, 'ok'])) as Record<Position, PositionPref>, time: 'any' })

/** Problems with an availability form, in plain words. Empty when it's fine. */
export function validateAvailability(a: unknown): string[] {
  const v = a as Availability
  if (!v || !Array.isArray(v.days) || v.days.length !== 6) return ['Fill in Monday through Saturday.']
  const errors: string[] = []
  v.days.forEach((d, i) => {
    const day = DAY_NAMES[i]
    if (!d || typeof d.on !== 'boolean') return errors.push(`${day}: pick available or not.`)
    if (!d.on) return
    if (!Array.isArray(d.windows) || d.windows.length === 0) return errors.push(`${day}: add the times you're available.`)
    if (d.windows.length > MAX_WINDOWS) return errors.push(`${day}: use at most ${MAX_WINDOWS} blocks of time.`)
    for (const [k, w] of d.windows.entries()) {
      if (![w?.from, w?.to].every(Number.isInteger) || w.from < 0 || w.to > 24 * 60) return errors.push(`${day}: enter a time within the day.`)
      if (w.to <= w.from) return errors.push(`${day}: "To" must be after "From".`)
      if (k > 0 && w.from < d.windows[k - 1].to) return errors.push(`${day}: each block of time must start after the one before it ends.`)
    }
    const total = available(d)
    if (!Number.isInteger(d.maxMinutes) || d.maxMinutes < 60 || d.maxMinutes > total) errors.push(`${day}: max hours must be between 1 and ${hrs(total).slice(0, -1)}.`)
  })
  if (!v.days.some((d) => d?.on)) errors.push('Mark at least one day as available.')
  if (!Number.isInteger(v.weekMinutes) || v.weekMinutes < 60 || v.weekMinutes > 60 * 60) errors.push('Enter the hours you want per week (1 to 60).')
  return errors
}

export function validatePreferences(p: unknown): string[] {
  const v = p as Preferences
  if (!v || typeof v.positions !== 'object' || !['am', 'pm', 'any'].includes(v.time)) return ['Pick a preference for each position and a time of day.']
  if (POSITIONS.some((pos) => !['like', 'ok', 'avoid'].includes(v.positions[pos]))) return ['Pick a preference for each position.']
  if (POSITIONS.every((pos) => v.positions[pos] === 'avoid')) return ['Leave at least one position as Fine or Favorite.']
  return []
}

const short = (m: number) => fmtMinutesOfDay(m, true)
const hrs = (m: number) => `${Number.isInteger(m / 60) ? m / 60 : (m / 60).toFixed(1)}h`

const windowsText = (d: AvailabilityDay) => d.windows.map((w) => `${short(w.from)}–${short(w.to)}`).join(', ')

/** "5:30a–10a, 1p–10p · up to 8h", "Unavailable" */
export function dayText(d: AvailabilityDay | undefined): string {
  if (!d) return 'Not set'
  return d.on ? `${windowsText(d)} · up to ${hrs(d.maxMinutes)}` : 'Unavailable'
}

/** A shift fits when it sits inside one block of time (it can't span a class in the middle). */
const fits = (d: AvailabilityDay, startMin: number, endMin: number) => d.windows.some((w) => startMin >= w.from && endMin <= w.to)

/** The availability entry for a Mon–Sat date. */
export function dayFor(a: Availability, date: string): AvailabilityDay | undefined {
  return a.days[weekdayIndex(date)]
}

/** Soft warnings for scheduling someone outside their availability. Managers can still schedule. */
export function availabilityWarnings(a: Availability | null, firstName: string, shift: { date: string; startMin: number; endMin: number }): string[] {
  if (!a) return []
  const i = weekdayIndex(shift.date)
  const d = a.days[i]
  if (!d) return []
  const day = DAY_NAMES[i]
  if (!d.on) return [`${firstName} marked ${day} as unavailable.`]
  const out: string[] = []
  if (!fits(d, shift.startMin, shift.endMin)) out.push(`This is outside ${firstName}'s ${day} availability (${windowsText(d)}).`)
  if (shift.endMin - shift.startMin > d.maxMinutes) out.push(`${firstName} asked for at most ${hrs(d.maxMinutes)} on ${day}.`)
  return out
}

/** Whether a shift sits outside someone's availability (day off or outside the window). */
export function outsideAvailability(a: Availability, shift: { date: string; startMin: number; endMin: number }): boolean {
  const d = a.days[weekdayIndex(shift.date)]
  return !!d && (!d.on || !fits(d, shift.startMin, shift.endMin))
}

/** Morning if it starts before 11; evening if it ends at 5 PM or later; otherwise mid. */
export function shiftTimeOfDay(startMin: number, endMin: number): 'am' | 'pm' | 'mid' {
  if (startMin < 11 * 60) return 'am'
  if (endMin >= 17 * 60) return 'pm'
  return 'mid'
}

/** "Likes Window, Hot Bar · rather not Floater · Mornings" */
export function preferenceSummary(p: Preferences | null): string {
  if (!p) return ''
  const likes = POSITIONS.filter((x) => p.positions[x] === 'like').map((x) => POSITION_LABEL[x])
  const avoids = POSITIONS.filter((x) => p.positions[x] === 'avoid').map((x) => POSITION_LABEL[x])
  const parts = [likes.length ? `Likes ${likes.join(', ')}` : '', avoids.length ? `rather not ${avoids.join(', ')}` : '', p.time !== 'any' ? TIME_PREF_LABEL[p.time] : ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'No strong preferences'
}
