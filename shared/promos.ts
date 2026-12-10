import { addDays, fmtDate, fmtMinutesOfDay, isSunday, isValidDate } from './dates'

/** A promo day (or days) a regional manager or admin set for one or more stores. See docs/promos.md. */
export interface Promo {
  id: number
  name: string
  details: string
  startDate: string
  endDate: string
  rushStartMin: number | null // optional busiest window, minutes after midnight, store time
  rushEndMin: number | null
  extraStaff: number | null // optional: extra people to schedule during the rush
}

export type PromoInput = Omit<Promo, 'id'>

export const PROMO_MIN_DETAILS = 10
export const PROMO_MAX_DAYS = 31
export const PROMO_MAX_EXTRA_STAFF = 10

const validTime = (m: unknown) => Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 24 * 60 && (m as number) % 15 === 0

/**
 * Problems with a promo, in the order a person would fix them.
 * `originalStart` is the saved first day when editing: a promo that has already started can still be edited
 * without moving its first day.
 */
export function validatePromo(p: PromoInput, today: string, originalStart?: string): string[] {
  const errors: string[] = []
  if (!p.name?.trim()) errors.push('Give the promo a name, e.g. "Peppermint menu launch".')
  if (!isValidDate(p.startDate) || !isValidDate(p.endDate)) errors.push('Pick the first and last day.')
  else {
    const keptStart = originalStart != null && p.startDate === originalStart
    if (p.startDate < today && !keptStart) errors.push("The first day can't be in the past.")
    if (isSunday(p.startDate)) errors.push('Stores are closed Sundays. Start the promo on another day.')
    if (p.endDate < p.startDate) errors.push('The last day must be on or after the first day.')
    else if (p.endDate < today) errors.push("The last day can't be in the past.")
    if (p.startDate > addDays(today, 365)) errors.push('Add promos at most one year ahead.')
    if (p.endDate > addDays(p.startDate, PROMO_MAX_DAYS - 1)) errors.push(`A promo can run at most ${PROMO_MAX_DAYS} days.`)
  }
  if ((p.details ?? '').trim().length < PROMO_MIN_DETAILS) errors.push('Add details (at least 10 characters): what it is, when the rush is expected and how to staff for it.')
  const hasStart = p.rushStartMin != null
  const hasEnd = p.rushEndMin != null
  if (hasStart !== hasEnd) errors.push('Give the rush both a start and an end time, or leave both blank.')
  else if (hasStart) {
    if (!validTime(p.rushStartMin) || !validTime(p.rushEndMin)) errors.push('Rush times must be in 15-minute steps.')
    else if (p.rushEndMin! <= p.rushStartMin!) errors.push('The rush must end after it starts.')
  }
  if (p.extraStaff != null && (!Number.isInteger(p.extraStaff) || p.extraStaff < 1 || p.extraStaff > PROMO_MAX_EXTRA_STAFF)) errors.push(`Extra staff must be a whole number from 1 to ${PROMO_MAX_EXTRA_STAFF}.`)
  return errors
}

/** "Thu, Dec 10" or "Thu, Dec 10 – Sat, Dec 12" */
export function promoDates(p: { startDate: string; endDate: string }): string {
  return p.startDate === p.endDate ? fmtDate(p.startDate, true) : `${fmtDate(p.startDate, true)} – ${fmtDate(p.endDate, true)}`
}

/** "Rush 7:00 AM–10:00 AM · 2 extra people", or null when neither is set. */
export function promoRushText(p: Pick<Promo, 'rushStartMin' | 'rushEndMin' | 'extraStaff'>): string | null {
  const parts: string[] = []
  if (p.rushStartMin != null && p.rushEndMin != null) parts.push(`Rush ${fmtMinutesOfDay(p.rushStartMin)}–${fmtMinutesOfDay(p.rushEndMin)}`)
  if (p.extraStaff) parts.push(`${p.extraStaff} extra ${p.extraStaff === 1 ? 'person' : 'people'}`)
  return parts.length ? parts.join(' · ') : null
}

/** Alert text for store managers: "Peppermint menu launch (Thu, Dec 10): details. Rush 7:00 AM–10:00 AM · 2 extra people." */
export function promoAlertText(p: PromoInput): string {
  const rush = promoRushText(p)
  const details = p.details.trim().replace(/[.!?]?$/, (m) => m || '.')
  return `${p.name.trim()} (${promoDates(p)}): ${details}${rush ? ` ${rush}.` : ''}`
}

/** What changed between two versions of a promo, for the "updated" alert. Empty when nothing a manager cares about changed. */
export function promoChanges(before: PromoInput, after: PromoInput): string[] {
  const changes: string[] = []
  if (before.name.trim() !== after.name.trim()) changes.push('name')
  if (before.startDate !== after.startDate || before.endDate !== after.endDate) changes.push('dates')
  if (before.details.trim() !== after.details.trim()) changes.push('details')
  if (before.rushStartMin !== after.rushStartMin || before.rushEndMin !== after.rushEndMin || before.extraStaff !== after.extraStaff) changes.push('rush and staffing')
  return changes
}

export function promoUpdatedText(before: PromoInput, after: PromoInput): string | null {
  const changes = promoChanges(before, after)
  if (!changes.length) return null
  const was = changes.includes('dates') ? ` Was ${promoDates(before)}.` : ''
  return `Promo updated (${changes.join(', ')}). ${promoAlertText(after)}${was}`
}

export function promoCancelledText(p: { name: string; startDate: string; endDate: string }): string {
  return `Promo cancelled: ${p.name} (${promoDates(p)}).`
}

/** Promos running on a date. */
export function promosOn<T extends { startDate: string; endDate: string }>(date: string, promos: T[]): T[] {
  return promos.filter((p) => p.startDate <= date && date <= p.endDate)
}
