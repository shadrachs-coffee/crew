import { addDays, fmtDate, fmtMinutesOfDay, isSunday, isValidDate, weekdayIndex } from './dates'

/** Regular hours for one weekday (Mon–Sat). Times are minutes after midnight, store time. */
export interface RegularDay {
  isOpen: boolean
  openMin: number
  closeMin: number
}

export type ExceptionType = 'closed' | 'special'

/** A holiday, day off or special-hours entry set by a regional manager or admin. */
export interface StoreException {
  id: number
  name: string
  type: ExceptionType
  startDate: string
  endDate: string
  openMin: number | null // special hours only
  closeMin: number | null
  note: string | null
  createdAt: number
}

export type DayKind = 'sunday' | 'regular_closed' | 'closed' | 'special' | 'regular'

/** What a store's hours are on one date. */
export interface DayHours {
  date: string
  closed: boolean
  open: number | null
  close: number | null
  kind: DayKind
  name: string | null // holiday or special-hours name
  note: string | null
}

export type AlertKind = 'hours' | 'closed' | 'special' | 'promo' | 'removed'
export const ALERT_KIND_LABEL: Record<AlertKind, string> = { hours: 'Store hours', closed: 'Closed', special: 'Special hours', promo: 'Promo day', removed: 'Removed' }

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

export const DEFAULT_OPEN = 5 * 60 + 30
export const DEFAULT_CLOSE = 22 * 60
export const defaultRegular = (): RegularDay[] => WEEKDAY_SHORT.map(() => ({ isOpen: true, openMin: DEFAULT_OPEN, closeMin: DEFAULT_CLOSE }))

const t = (m: number) => fmtMinutesOfDay(m)
const tc = (m: number) => fmtMinutesOfDay(m, true)

/**
 * A store's hours on a date: Sunday is closed; otherwise the regular weekday hours,
 * replaced by a holiday or special-hours entry when one covers the date (the newest one wins).
 */
export function dayHours(date: string, regular: RegularDay[], exceptions: StoreException[]): DayHours {
  const base = { date, name: null, note: null }
  if (isSunday(date)) return { ...base, closed: true, open: null, close: null, kind: 'sunday' }
  const ex = exceptions.filter((e) => e.startDate <= date && date <= e.endDate).sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)[0]
  if (ex) {
    if (ex.type === 'closed') return { date, closed: true, open: null, close: null, kind: 'closed', name: ex.name, note: ex.note }
    return { date, closed: false, open: ex.openMin, close: ex.closeMin, kind: 'special', name: ex.name, note: ex.note }
  }
  const r = regular[weekdayIndex(date)]
  if (!r || !r.isOpen) return { ...base, closed: true, open: null, close: null, kind: 'regular_closed' }
  return { ...base, closed: false, open: r.openMin, close: r.closeMin, kind: 'regular' }
}

/** "5:30 AM–10:00 PM", "Closed · Christmas Day", "Closed every Sunday" */
export function dayHoursText(d: DayHours): string {
  if (d.kind === 'sunday') return 'Closed every Sunday'
  if (d.kind === 'regular_closed') return 'Closed (regular day closed)'
  if (d.closed) return `Closed · ${d.name}`
  const hours = `${t(d.open!)}–${t(d.close!)}`
  return d.kind === 'special' ? `${hours} · ${d.name}` : hours
}

/** Short form for the schedule header: "5:30a–10p", "Closed". */
export function dayHoursShort(d: DayHours): string {
  return d.closed ? 'Closed' : `${tc(d.open!)}–${tc(d.close!)}`
}

const regularText = (r: RegularDay) => (r.isOpen ? `${t(r.openMin)}–${t(r.closeMin)}` : 'Closed')

const validTime = (m: unknown) => Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 24 * 60 && (m as number) % 15 === 0

export function validateRegular(days: unknown): string[] {
  if (!Array.isArray(days) || days.length !== 6) return ['Set hours for Monday through Saturday.']
  const errors: string[] = []
  days.forEach((d: RegularDay, i) => {
    if (!d || typeof d.isOpen !== 'boolean') return errors.push(`${WEEKDAY_LONG[i]}: pick open or closed.`)
    if (!d.isOpen) return
    if (!validTime(d.openMin) || !validTime(d.closeMin)) return errors.push(`${WEEKDAY_LONG[i]}: times must be in 15-minute steps.`)
    if (d.closeMin <= d.openMin) errors.push(`${WEEKDAY_LONG[i]}: closing must be after opening.`)
  })
  return errors
}

export interface ExceptionInput {
  name: string
  type: ExceptionType
  startDate: string
  endDate: string
  openMin: number | null
  closeMin: number | null
  note: string | null
}

export function validateException(e: ExceptionInput, today: string): string[] {
  const errors: string[] = []
  if (!e.name?.trim()) errors.push('Give it a name, e.g. "Christmas Day".')
  if (e.type !== 'closed' && e.type !== 'special') errors.push('Pick closed all day or special hours.')
  if (!isValidDate(e.startDate) || !isValidDate(e.endDate)) return [...errors, 'Pick the first and last day.']
  if (e.startDate < today) errors.push("The first day can't be in the past.")
  if (e.startDate > addDays(today, 365)) errors.push('Add these at most one year ahead.')
  if (e.endDate < e.startDate) errors.push('The last day must be on or after the first day.')
  if (e.type === 'special') {
    if (!validTime(e.openMin) || !validTime(e.closeMin)) errors.push('Special hours need an opening and closing time in 15-minute steps.')
    else if (e.closeMin! <= e.openMin!) errors.push('Closing must be after opening.')
  }
  return errors
}

/** "Regular store hours changed: Mon 5:30 AM–10:00 PM → 6:00 AM–10:00 PM; Sat …", or null if nothing changed. */
export function regularChangeText(before: RegularDay[], after: RegularDay[]): string | null {
  const parts = after.flatMap((a, i) => {
    const b = before[i]
    const same = b && b.isOpen === a.isOpen && (!a.isOpen || (b.openMin === a.openMin && b.closeMin === a.closeMin))
    return same ? [] : [`${WEEKDAY_SHORT[i]} ${b ? regularText(b) : 'not set'} → ${regularText(a)}`]
  })
  return parts.length ? `Regular store hours changed: ${parts.join('; ')}` : null
}

const datesText = (e: { startDate: string; endDate: string }) => (e.startDate === e.endDate ? fmtDate(e.startDate, true) : `${fmtDate(e.startDate, true)} – ${fmtDate(e.endDate, true)}`)

/** "Christmas Eve (Thu, Dec 24): special hours 5:30a–2p. Close at 2p." */
export function exceptionAlertText(e: ExceptionInput): string {
  const what = e.type === 'closed' ? 'store closed all day' : `special hours ${tc(e.openMin!)}–${tc(e.closeMin!)}`
  return `${e.name} (${datesText(e)}): ${what}.${e.note ? ` ${e.note}` : ''}`
}

export function removalAlertText(e: { name: string; startDate: string; endDate: string }): string {
  return `Removed: ${e.name} (${datesText(e)}). The store keeps its regular hours those days.`
}

/** Shift limits around store hours, from settings.scheduling. Null = no limit. */
export interface HoursLimits {
  minutesBeforeOpen: number | null
  minutesAfterClose: number | null
}

/** True when a shift is on a closed day or goes further outside store hours than the limits allow. */
export function outsideStoreHours(d: DayHours, startMin: number, endMin: number, limits: HoursLimits): boolean {
  if (d.closed) return true
  if (limits.minutesBeforeOpen != null && startMin < d.open! - limits.minutesBeforeOpen) return true
  if (limits.minutesAfterClose != null && endMin > d.close! + limits.minutesAfterClose) return true
  return false
}

/** Soft warning for a hand-built shift that goes too far outside store hours. Closed days are blocked elsewhere. */
export function storeHoursWarning(d: DayHours, startMin: number, endMin: number, limits: HoursLimits): string | null {
  if (d.closed || !outsideStoreHours(d, startMin, endMin, limits)) return null
  const label = d.name ? ` (${d.name})` : ''
  const before = limits.minutesBeforeOpen ?? limits.minutesAfterClose
  const after = limits.minutesAfterClose ?? limits.minutesBeforeOpen
  const allowance = before === after ? `${before} min` : `${before} min before or ${after} min after`
  return `The store is open ${t(d.open!)}–${t(d.close!)} that day${label}, and this shift goes more than ${allowance} outside that.`
}
