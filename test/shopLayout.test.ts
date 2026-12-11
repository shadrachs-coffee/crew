import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, POSITION_BASE, SHIFT_POSITIONS } from '../shared/constants'
import { dayHours } from '../shared/calendar'
import { zonedToUtc } from '../shared/dates'
import { coverage, validateShift } from '../shared/rules'
import { DEFAULT_SHOP_LAYOUT, layoutPositions, positionsOutsideLayout, shopLayout, validateLayout } from '../shared/shopLayout'

describe('shop layout', () => {
  it('defaults to one lane with every other position', () => {
    expect(shopLayout(null)).toEqual(DEFAULT_SHOP_LAYOUT)
    expect(layoutPositions(DEFAULT_SHOP_LAYOUT)).toEqual(['window', 'hot_bar', 'middle', 'line_buster', 'floater'])
  })

  it('two lanes split Window and Hot Bar into Left and Right', () => {
    const two = { windows: 2, hotBars: 2, middle: true, lineBuster: false, floater: true } as const
    expect(layoutPositions(two)).toEqual(['window_left', 'window_right', 'hot_bar_left', 'hot_bar_right', 'middle', 'floater'])
  })

  it('windows and hot bars are set separately', () => {
    expect(layoutPositions({ windows: 2, hotBars: 1, middle: false, lineBuster: false, floater: false })).toEqual(['window_left', 'window_right', 'hot_bar'])
  })

  it('fills missing or bad stored values from the default', () => {
    expect(shopLayout({ windows: 2, middle: false, floater: 'yes' })).toEqual({ windows: 2, hotBars: 1, middle: false, lineBuster: true, floater: true })
    expect(shopLayout({ windows: 3 }).windows).toBe(1)
  })

  it('validates what a client sends', () => {
    expect(validateLayout(DEFAULT_SHOP_LAYOUT)).toEqual([])
    expect(validateLayout(null)).toEqual(['Pick a layout.'])
    expect(validateLayout({ ...DEFAULT_SHOP_LAYOUT, windows: 3 })).toContain('Pick one or two windows.')
    expect(validateLayout({ ...DEFAULT_SHOP_LAYOUT, middle: 'no' })).toContain('Pick which other positions you use.')
  })

  it('finds positions in use that a new layout drops', () => {
    const two = { ...DEFAULT_SHOP_LAYOUT, windows: 2 as const, lineBuster: false }
    expect(positionsOutsideLayout(two, ['window', 'hot_bar', 'line_buster', 'window_left'])).toEqual(['window', 'line_buster'])
    expect(positionsOutsideLayout(DEFAULT_SHOP_LAYOUT, ['window', 'middle'])).toEqual([])
  })

  it('every shift position has a base position for colors and preferences', () => {
    for (const p of SHIFT_POSITIONS) expect(POSITION_BASE[p]).toBeDefined()
    expect(POSITION_BASE.window_right).toBe('window')
    expect(POSITION_BASE.hot_bar_left).toBe('hot_bar')
  })
})

describe('shifts and the shop layout', () => {
  const TZ = 'America/Chicago'
  const regular = [0, 1, 2, 3, 4, 5].map(() => ({ isOpen: true, openMin: 6 * 60, closeMin: 18 * 60 }))
  const check = (position: string, positions?: readonly string[]) => {
    const shift = { userId: 5, date: '2026-12-02', startMin: 6 * 60, endMin: 14 * 60, segments: [{ position, minutes: 480 }] }
    return validateShift({
      shift,
      startsAt: zonedToUtc(shift.date, shift.startMin, TZ),
      endsAt: zonedToUtc(shift.date, shift.endMin, TZ),
      otherShifts: [],
      approvedTimeOff: [],
      day: dayHours(shift.date, regular, []),
      today: '2026-12-01',
      settings: structuredClone(DEFAULT_SETTINGS),
      positions,
    })
  }
  const twoLanes = layoutPositions({ ...DEFAULT_SHOP_LAYOUT, windows: 2, hotBars: 2 })

  it('accepts a Left or Right position at a two-lane shop', () => {
    expect(check('window_left', twoLanes)).toEqual([])
    expect(check('hot_bar_right', twoLanes)).toEqual([])
  })

  it('rejects a position the shop does not use', () => {
    expect(check('window', twoLanes).join()).toMatch(/Window isn’t part of this shop’s layout/)
    expect(check('window_left', layoutPositions(DEFAULT_SHOP_LAYOUT)).join()).toMatch(/Left Window isn’t part/)
    expect(check('line_buster', layoutPositions({ ...DEFAULT_SHOP_LAYOUT, lineBuster: false })).join()).toMatch(/Line Buster/)
  })

  it('still rejects unknown positions', () => {
    expect(check('barista')).toContain('Unknown position.')
  })

  it('counts Left and Right separately in coverage', () => {
    const c = coverage([
      { date: 'd', userId: 1, segments: [{ position: 'window_left', minutes: 60 }] },
      { date: 'd', userId: 2, segments: [{ position: 'window_right', minutes: 60 }] },
      { date: 'd', userId: 3, segments: [{ position: 'window_right', minutes: 60 }] },
    ]).get('d')!
    expect(c.window_left).toBe(1)
    expect(c.window_right).toBe(2)
    expect(c.window).toBeUndefined()
  })
})
