import { describe, expect, it } from 'vitest'
import { availabilityWarnings, dayText, defaultAvailability, defaultPreferences, normalizeDay, outsideAvailability, preferenceSummary, shiftTimeOfDay, validateAvailability, validatePreferences } from '../shared/availability'

const avail = () => {
  const a = defaultAvailability()
  a.days[1] = { on: false, windows: [], maxMinutes: 0 } // Tuesday off
  a.days[0] = { on: true, windows: [{ from: 6 * 60, to: 14 * 60 }], maxMinutes: 6 * 60 } // Monday 6a–2p, up to 6h
  a.days[2] = { on: true, windows: [{ from: 330, to: 600 }, { from: 780, to: 1320 }], maxMinutes: 8 * 60 } // Wednesday: class 10a–1p
  return a
}

describe('validateAvailability', () => {
  it('accepts the default', () => expect(validateAvailability(defaultAvailability())).toEqual([]))
  it('needs To after From and a sensible max', () => {
    const a = defaultAvailability()
    a.days[2] = { on: true, windows: [{ from: 600, to: 540 }], maxMinutes: 60 }
    a.days[3] = { on: true, windows: [{ from: 600, to: 720 }], maxMinutes: 300 }
    a.days[4] = { on: true, windows: [{ from: 330, to: 600 }, { from: 540, to: 1320 }], maxMinutes: 480 }
    expect(validateAvailability(a)).toEqual([
      'Wednesday: "To" must be after "From".',
      'Thursday: max hours must be between 1 and 2.',
      'Friday: each block of time must start after the one before it ends.',
    ])
  })
  it('accepts a split day and caps max hours at the time available', () => {
    const a = defaultAvailability()
    a.days[0] = { on: true, windows: [{ from: 330, to: 600 }, { from: 780, to: 1320 }], maxMinutes: 8 * 60 }
    expect(validateAvailability(a)).toEqual([])
    a.days[0].maxMinutes = 14 * 60
    expect(validateAvailability(a)).toEqual(['Monday: max hours must be between 1 and 13.5.'])
  })
  it('needs at least one day and weekly hours', () => {
    const a = defaultAvailability()
    a.days.forEach((d) => (d.on = false))
    a.weekMinutes = 0
    expect(validateAvailability(a)).toEqual(['Mark at least one day as available.', 'Enter the hours you want per week (1 to 60).'])
  })
})

describe('availabilityWarnings', () => {
  it('warns about a day off, outside the window, and too long', () => {
    expect(availabilityWarnings(avail(), 'Caleb', { date: '2026-12-08', startMin: 360, endMin: 600 })).toEqual(['Caleb marked Tuesday as unavailable.'])
    expect(availabilityWarnings(avail(), 'Caleb', { date: '2026-12-07', startMin: 330, endMin: 14 * 60 + 30 })).toEqual([
      "This is outside Caleb's Monday availability (6a–2p).",
      'Caleb asked for at most 6h on Monday.',
    ])
    expect(availabilityWarnings(avail(), 'Caleb', { date: '2026-12-07', startMin: 360, endMin: 720 })).toEqual([])
  })
  it('a shift must fit in one block of a split day', () => {
    expect(availabilityWarnings(avail(), 'Caleb', { date: '2026-12-09', startMin: 330, endMin: 600 })).toEqual([])
    expect(availabilityWarnings(avail(), 'Caleb', { date: '2026-12-09', startMin: 780, endMin: 1260 })).toEqual([])
    expect(availabilityWarnings(avail(), 'Caleb', { date: '2026-12-09', startMin: 540, endMin: 840 })).toEqual(["This is outside Caleb's Wednesday availability (5:30a–10a, 1p–10p)."])
  })
  it('reads availability saved before split days', () => {
    expect(normalizeDay({ on: true, from: 330, to: 1320, maxMinutes: 480 })).toEqual({ on: true, windows: [{ from: 330, to: 1320 }], maxMinutes: 480 })
    expect(normalizeDay({ on: false, from: 0, to: 0, maxMinutes: 0 })).toEqual({ on: false, windows: [], maxMinutes: 0 })
  })
  it('says nothing when availability is not set', () => expect(availabilityWarnings(null, 'Caleb', { date: '2026-12-08', startMin: 0, endMin: 60 })).toEqual([]))
  it('outsideAvailability ignores max hours', () => {
    expect(outsideAvailability(avail(), { date: '2026-12-07', startMin: 360, endMin: 840 })).toBe(false)
    expect(outsideAvailability(avail(), { date: '2026-12-08', startMin: 360, endMin: 600 })).toBe(true)
  })
})

describe('preferences', () => {
  it('needs at least one position that is not Rather not', () => {
    const p = defaultPreferences()
    expect(validatePreferences(p)).toEqual([])
    for (const k of Object.keys(p.positions)) p.positions[k as keyof typeof p.positions] = 'avoid'
    expect(validatePreferences(p)).toEqual(['Leave at least one position as Fine or Favorite.'])
  })
  it('summarizes for managers', () => {
    const p = defaultPreferences()
    expect(preferenceSummary(p)).toBe('No strong preferences')
    p.positions.window = 'like'
    p.positions.hot_bar = 'like'
    p.positions.floater = 'avoid'
    p.time = 'am'
    expect(preferenceSummary(p)).toBe('Likes Window, Hot Bar · rather not Floater · Mornings')
  })
  it('classifies shift times', () => {
    expect(shiftTimeOfDay(330, 840)).toBe('am')
    expect(shiftTimeOfDay(13 * 60, 21 * 60)).toBe('pm')
    expect(shiftTimeOfDay(11 * 60, 16 * 60)).toBe('mid')
  })
  it('formats a day', () => {
    expect(dayText({ on: true, windows: [{ from: 330, to: 1320 }], maxMinutes: 480 })).toBe('5:30a–10p · up to 8h')
    expect(dayText({ on: true, windows: [{ from: 330, to: 600 }, { from: 780, to: 1320 }], maxMinutes: 480 })).toBe('5:30a–10a, 1p–10p · up to 8h')
    expect(dayText({ on: false, windows: [], maxMinutes: 0 })).toBe('Unavailable')
  })
})
