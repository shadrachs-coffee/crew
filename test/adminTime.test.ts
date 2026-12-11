import { describe, expect, it } from 'vitest'
import { addedLater, entryMinutes, overlapMinutes, validateEntry, weekStatus } from '../shared/adminTime'
import { zonedToUtc } from '../shared/dates'

const TZ = 'America/Chicago'
const TODAY = '2026-12-10' // Thursday
const at = (date: string, h: number, m = 0) => zonedToUtc(date, h * 60 + m, TZ)
const NOW = at(TODAY, 14)
const ctx = { today: TODAY, now: NOW, tz: TZ }
const e = (date: string, from: number, to: number | null, note = 'Weekly order', id?: number) => ({ id, date, inAt: at(date, from), outAt: to == null ? null : at(date, to), note })

describe('validateEntry', () => {
  it('accepts a normal past entry and an open one today', () => {
    expect(validateEntry(e('2026-12-08', 13, 15), [], ctx)).toBeNull()
    expect(validateEntry(e(TODAY, 9, null), [], ctx)).toBeNull()
  })

  it('needs a note', () => {
    expect(validateEntry(e('2026-12-08', 13, 15, '  '), [], ctx)).toBe('Say what you worked on.')
  })

  it('rejects future days and times later than now', () => {
    expect(validateEntry(e('2026-12-11', 9, 10), [], ctx)).toMatch(/future day/)
    expect(validateEntry(e(TODAY, 15, null), [], ctx)).toMatch(/clock-in can't be later than now/)
    expect(validateEntry(e(TODAY, 9, 16), [], ctx)).toMatch(/clock-out can't be later than now/)
  })

  it('needs a clock-out after the clock-in, and by midnight', () => {
    expect(validateEntry(e('2026-12-08', 15, 13), [], ctx)).toMatch(/after the clock-in/)
    expect(validateEntry({ ...e('2026-12-08', 22, null), outAt: at('2026-12-09', 1) }, [], ctx)).toMatch(/same day/)
    expect(validateEntry({ ...e('2026-12-08', 22, null), outAt: at('2026-12-09', 0) }, [], ctx)).toBeNull()
  })

  it('only today can be left open, and only one open entry at a time', () => {
    expect(validateEntry(e('2026-12-08', 9, null), [], ctx)).toMatch(/Only today can be left open/)
    expect(validateEntry(e(TODAY, 12, null), [e(TODAY, 8, null, 'x', 1)], ctx)).toBe("You're already clocked in.")
  })

  it("entries can't overlap (an open one runs until now), but an entry may be edited in place", () => {
    const others = [e('2026-12-08', 13, 15, 'x', 1)]
    expect(validateEntry(e('2026-12-08', 14, 16), others, ctx)).toMatch(/overlaps/)
    expect(validateEntry(e('2026-12-08', 15, 16), others, ctx)).toBeNull() // back to back is fine
    expect(validateEntry(e('2026-12-08', 13, 16, 'x', 1), others, ctx)).toBeNull()
    expect(validateEntry(e(TODAY, 13, 13.5 as number), [e(TODAY, 12, null, 'x', 2)], ctx)).toMatch(/overlaps/)
  })
})

describe('overlap with in-shop time', () => {
  it('counts minutes inside Touchpoint sessions', () => {
    const shop = [{ from: at('2026-12-08', 5, 30), to: at('2026-12-08', 14) }]
    expect(overlapMinutes(at('2026-12-08', 13), at('2026-12-08', 15), shop)).toBe(60)
    expect(overlapMinutes(at('2026-12-08', 14), at('2026-12-08', 15), shop)).toBe(0)
  })

  it('minutes of an open entry run until now', () => {
    expect(entryMinutes(e(TODAY, 12, null), NOW)).toBe(120)
  })
})

describe('tags and week status', () => {
  it('"Added" when entered more than a day after it happened', () => {
    expect(addedLater({ date: '2026-12-07', live: false, createdAt: at('2026-12-08', 20) }, TZ)).toBe(false)
    expect(addedLater({ date: '2026-12-07', live: false, createdAt: at('2026-12-09', 8) }, TZ)).toBe(true)
    expect(addedLater({ date: '2026-12-07', live: true, createdAt: at('2026-12-09', 8) }, TZ)).toBe(false)
  })

  it('a week is approved after it ends (Sunday counts) and nothing is still open', () => {
    const w = { entries: 2, open: false, approved: false, weekStart: '2026-11-30', today: TODAY }
    expect(weekStatus(w)).toBe('waiting')
    expect(weekStatus({ ...w, entries: 0 })).toBe('none')
    expect(weekStatus({ ...w, open: true })).toBe('open')
    expect(weekStatus({ ...w, approved: true })).toBe('approved')
    expect(weekStatus({ ...w, weekStart: '2026-12-07' })).toBe('this_week')
    expect(weekStatus({ ...w, weekStart: '2026-12-07', today: '2026-12-13' })).toBe('this_week') // Sunday
    expect(weekStatus({ ...w, weekStart: '2026-12-07', today: '2026-12-14' })).toBe('waiting')
  })
})
