import { POSITION_LABEL, POSITIONS, type Position } from './constants'
import { fmtMinutesOfDay, weekdayIndex } from './dates'

/** One day of weekly availability. Times are minutes after midnight, store time. */
export interface AvailabilityDay {
  on: boolean
  from: number
  to: number
  maxMinutes: number // most hours they want that day
}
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

export const defaultDay = (): AvailabilityDay => ({ on: true, from: 5 * 60 + 30, to: 22 * 60, maxMinutes: 8 * 60 })
export const defaultAvailability = (): Availability => ({ days: DAY_NAMES.map(defaultDay), weekMinutes: 30 * 60 })
export const defaultPreferences = (): Preferences => ({ positions: Object.fromEntries(POSITIONS.map((p) => [p, 'ok'])) as Record<Position, PositionPref>, time: 'any' })

/** Problems with an availability form, in plain words. Empty when it's fine. */
export function validateAvailability(a: unknown): string[] {
  const v = a as Availability
  if (!v || !Array.isArray(v.days) || v.days.length !== 6) return ['Fill in Monday through Saturday.']
  const errors: string[] = []
  v.days.forEach((d, i) => {
    if (!d || typeof d.on !== 'boolean') return errors.push(`${DAY_NAMES[i]}: pick available or not.`)
    if (!d.on) return
    if (![d.from, d.to, d.maxMinutes].every(Number.isInteger) || d.from < 0 || d.to > 24 * 60) return errors.push(`${DAY_NAMES[i]}: enter a time within the day.`)
    if (d.to <= d.from) return errors.push(`${DAY_NAMES[i]}: "To" must be after "From".`)
    if (d.maxMinutes < 60 || d.maxMinutes > d.to - d.from) errors.push(`${DAY_NAMES[i]}: max hours must be between 1 and ${(d.to - d.from) / 60}.`)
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

/** "5:30a–10p · up to 8h", "Unavailable" */
export function dayText(d: AvailabilityDay | undefined): string {
  if (!d) return 'Not set'
  return d.on ? `${short(d.from)}–${short(d.to)} · up to ${hrs(d.maxMinutes)}` : 'Unavailable'
}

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
  if (shift.startMin < d.from || shift.endMin > d.to) out.push(`This is outside ${firstName}'s ${day} availability (${short(d.from)}–${short(d.to)}).`)
  if (shift.endMin - shift.startMin > d.maxMinutes) out.push(`${firstName} asked for at most ${hrs(d.maxMinutes)} on ${day}.`)
  return out
}

/** Whether a shift sits outside someone's availability (day off or outside the window). */
export function outsideAvailability(a: Availability, shift: { date: string; startMin: number; endMin: number }): boolean {
  const d = a.days[weekdayIndex(shift.date)]
  return !!d && (!d.on || shift.startMin < d.from || shift.endMin > d.to)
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
