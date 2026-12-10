import { describe, expect, it } from 'vitest'
import { promoAlertText, promoCancelledText, promoChanges, promoRushText, promosOn, promoUpdatedText, validatePromo, type PromoInput } from '../shared/promos'

const today = '2026-12-10' // Thursday
const base: PromoInput = {
  name: 'Peppermint menu launch',
  details: 'New seasonal menu with a social media push',
  startDate: '2026-12-11',
  endDate: '2026-12-12',
  rushStartMin: null,
  rushEndMin: null,
  extraStaff: null,
}
const v = (p: Partial<PromoInput>, originalStart?: string) => validatePromo({ ...base, ...p }, today, originalStart)

describe('validatePromo', () => {
  it('accepts a normal promo, including one starting today', () => {
    expect(v({})).toEqual([])
    expect(v({ startDate: today, endDate: today })).toEqual([])
  })

  it('needs a name and at least 10 characters of details', () => {
    expect(v({ name: '  ' })[0]).toMatch(/name/)
    expect(v({ details: 'Busy day' })[0]).toMatch(/details/)
  })

  it('rejects past, Sunday and backwards dates', () => {
    expect(v({ startDate: '2026-12-09' })[0]).toMatch(/past/)
    expect(v({ startDate: '2026-12-13', endDate: '2026-12-14' })[0]).toMatch(/Sunday/)
    expect(v({ startDate: '2026-12-12', endDate: '2026-12-11' })[0]).toMatch(/on or after/)
  })

  it('lets a running promo keep its past first day when edited, but not move to another past day', () => {
    expect(v({ startDate: '2026-12-08', endDate: '2026-12-12' }, '2026-12-08')).toEqual([])
    expect(v({ startDate: '2026-12-07', endDate: '2026-12-12' }, '2026-12-08')[0]).toMatch(/past/)
    expect(v({ startDate: '2026-12-08', endDate: '2026-12-09' }, '2026-12-08')[0]).toMatch(/last day can't be in the past/)
  })

  it('limits length and how far ahead', () => {
    expect(v({ endDate: '2027-01-10' })).toEqual([]) // Dec 11 – Jan 10 is 31 days
    expect(v({ endDate: '2027-01-11' })[0]).toMatch(/at most 31 days/)
    expect(v({ startDate: '2027-12-14', endDate: '2027-12-14' })[0]).toMatch(/one year/)
  })

  it('checks the rush window and extra staff', () => {
    expect(v({ rushStartMin: 7 * 60, rushEndMin: 10 * 60, extraStaff: 2 })).toEqual([])
    expect(v({ rushStartMin: 7 * 60 })[0]).toMatch(/both a start and an end/)
    expect(v({ rushStartMin: 10 * 60, rushEndMin: 7 * 60 })[0]).toMatch(/end after/)
    expect(v({ rushStartMin: 7 * 60 + 5, rushEndMin: 10 * 60 })[0]).toMatch(/15-minute/)
    expect(v({ extraStaff: 0 })[0]).toMatch(/Extra staff/)
    expect(v({ extraStaff: 1.5 })[0]).toMatch(/Extra staff/)
    expect(v({ extraStaff: 3 })).toEqual([]) // extra staff without a rush window is fine
  })
})

describe('promo text', () => {
  it('formats the rush and the alert', () => {
    expect(promoRushText(base)).toBeNull()
    expect(promoRushText({ rushStartMin: 420, rushEndMin: 600, extraStaff: 1 })).toBe('Rush 7:00 AM–10:00 AM · 1 extra person')
    expect(promoAlertText(base)).toBe('Peppermint menu launch (Fri, Dec 11 – Sat, Dec 12): New seasonal menu with a social media push.')
    expect(promoAlertText({ ...base, endDate: base.startDate, details: 'Free size upgrade all day!', extraStaff: 2 })).toBe('Peppermint menu launch (Fri, Dec 11): Free size upgrade all day! 2 extra people.')
    expect(promoCancelledText(base)).toBe('Promo cancelled: Peppermint menu launch (Fri, Dec 11 – Sat, Dec 12).')
  })

  it('lists what changed, and nothing when nothing did', () => {
    expect(promoChanges(base, { ...base })).toEqual([])
    expect(promoUpdatedText(base, { ...base, name: ' Peppermint menu launch ' })).toBeNull()
    expect(promoChanges(base, { ...base, endDate: '2026-12-11', rushStartMin: 420, rushEndMin: 600 })).toEqual(['dates', 'rush and staffing'])
    expect(promoUpdatedText(base, { ...base, endDate: '2026-12-11' })).toBe('Promo updated (dates). Peppermint menu launch (Fri, Dec 11): New seasonal menu with a social media push. Was Fri, Dec 11 – Sat, Dec 12.')
    expect(promoUpdatedText(base, { ...base, details: 'Double rewards all day long' })).toBe('Promo updated (details). Peppermint menu launch (Fri, Dec 11 – Sat, Dec 12): Double rewards all day long.')
  })

  it('finds promos running on a date', () => {
    const ps = [{ ...base, id: 1 }, { ...base, id: 2, startDate: '2026-12-12', endDate: '2026-12-12' }]
    expect(promosOn('2026-12-10', ps)).toEqual([])
    expect(promosOn('2026-12-11', ps).map((p) => p.id)).toEqual([1])
    expect(promosOn('2026-12-12', ps).map((p) => p.id)).toEqual([1, 2])
  })
})
