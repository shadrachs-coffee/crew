import { describe, expect, it } from 'vitest'
import {
  dayHours,
  dayHoursText,
  defaultRegular,
  exceptionAlertText,
  outsideStoreHours,
  regularChangeText,
  removalAlertText,
  storeHoursWarning,
  validateException,
  validateRegular,
  type StoreException,
} from '../shared/calendar'

const ex = (o: Partial<StoreException>): StoreException => ({ id: 1, name: 'Christmas Eve', type: 'special', startDate: '2026-12-24', endDate: '2026-12-24', openMin: 330, closeMin: 840, note: null, createdAt: 1, ...o })
const limits = { minutesBeforeOpen: 60, minutesAfterClose: 60 }

describe('dayHours', () => {
  const regular = defaultRegular()
  regular[5] = { isOpen: true, openMin: 360, closeMin: 1260 } // Saturday 6a–9p
  regular[2] = { isOpen: false, openMin: 0, closeMin: 0 } // closed Wednesdays

  it('uses regular weekday hours', () => {
    expect(dayHours('2026-12-14', regular, [])).toMatchObject({ closed: false, open: 330, close: 1320, kind: 'regular' })
    expect(dayHours('2026-12-19', regular, [])).toMatchObject({ open: 360, close: 1260 })
  })
  it('Sundays and regular closed days are closed', () => {
    expect(dayHours('2026-12-20', regular, [])).toMatchObject({ closed: true, kind: 'sunday' })
    expect(dayHours('2026-12-16', regular, [])).toMatchObject({ closed: true, kind: 'regular_closed' })
  })
  it('applies holidays and special hours, newest entry winning', () => {
    expect(dayHours('2026-12-24', regular, [ex({})])).toMatchObject({ closed: false, open: 330, close: 840, kind: 'special', name: 'Christmas Eve' })
    const closed = ex({ id: 2, name: 'Snow day', type: 'closed', openMin: null, closeMin: null, createdAt: 5 })
    expect(dayHours('2026-12-24', regular, [ex({}), closed])).toMatchObject({ closed: true, kind: 'closed', name: 'Snow day' })
    expect(dayHours('2026-12-22', regular, [ex({})]).kind).toBe('regular')
  })
  it('describes a day', () => {
    expect(dayHoursText(dayHours('2026-12-24', regular, [ex({})]))).toBe('5:30 AM–2:00 PM · Christmas Eve')
    expect(dayHoursText(dayHours('2026-12-25', regular, [ex({ name: 'Christmas Day', type: 'closed', startDate: '2026-12-25', endDate: '2026-12-25' })]))).toBe('Closed · Christmas Day')
  })
})

describe('validation', () => {
  it('regular hours need 15-minute steps and closing after opening', () => {
    const days = defaultRegular()
    expect(validateRegular(days)).toEqual([])
    days[0] = { isOpen: true, openMin: 600, closeMin: 540 }
    days[1] = { isOpen: true, openMin: 335, closeMin: 1320 }
    days[2] = { isOpen: false, openMin: 0, closeMin: 0 }
    expect(validateRegular(days)).toEqual(['Monday: closing must be after opening.', 'Tuesday: times must be in 15-minute steps.'])
  })
  it('holidays: name, dates from today up to a year, special hours times', () => {
    const today = '2026-12-10'
    const ok = { name: 'Christmas Eve', type: 'special' as const, startDate: '2026-12-24', endDate: '2026-12-24', openMin: 330, closeMin: 840, note: null }
    expect(validateException(ok, today)).toEqual([])
    expect(validateException({ ...ok, name: ' ' }, today)[0]).toMatch(/name/)
    expect(validateException({ ...ok, startDate: '2026-12-09' }, today)).toEqual(["The first day can't be in the past."])
    expect(validateException({ ...ok, startDate: '2027-12-11', endDate: '2027-12-11' }, today)).toEqual(['Add these at most one year ahead.'])
    expect(validateException({ ...ok, endDate: '2026-12-23' }, today)).toEqual(['The last day must be on or after the first day.'])
    expect(validateException({ ...ok, closeMin: 300 }, today)).toEqual(['Closing must be after opening.'])
    expect(validateException({ ...ok, type: 'closed', openMin: null, closeMin: null }, today)).toEqual([])
  })
})

describe('alerts', () => {
  it('lists only what changed in regular hours', () => {
    const before = defaultRegular()
    expect(regularChangeText(before, defaultRegular())).toBeNull()
    const after = defaultRegular()
    after[0] = { isOpen: true, openMin: 360, closeMin: 1320 }
    after[5] = { isOpen: false, openMin: 0, closeMin: 0 }
    expect(regularChangeText(before, after)).toBe('Regular store hours changed: Mon 5:30 AM–10:00 PM → 6:00 AM–10:00 PM; Sat 5:30 AM–10:00 PM → Closed')
  })
  it('describes holidays and removals', () => {
    expect(exceptionAlertText({ ...ex({}), note: 'Close at 2p. Last drinks at 1:45p.' })).toBe('Christmas Eve (Thu, Dec 24): special hours 5:30a–2p. Close at 2p. Last drinks at 1:45p.')
    expect(exceptionAlertText(ex({ name: 'Christmas break', type: 'closed', startDate: '2026-12-25', endDate: '2026-12-26' }))).toBe('Christmas break (Fri, Dec 25 – Sat, Dec 26): store closed all day.')
    expect(removalAlertText(ex({}))).toBe('Removed: Christmas Eve (Thu, Dec 24). The store keeps its regular hours those days.')
  })
})

describe('shifts around store hours', () => {
  const eve = dayHours('2026-12-24', defaultRegular(), [ex({})]) // 5:30a–2p
  it('allows up to 60 minutes each side', () => {
    expect(outsideStoreHours(eve, 270, 900, limits)).toBe(false) // 4:30a–3p
    expect(outsideStoreHours(eve, 255, 900, limits)).toBe(true) // 4:15a
    expect(outsideStoreHours(eve, 600, 915, limits)).toBe(true) // until 3:15p
    expect(outsideStoreHours(eve, 0, 1440, { minutesBeforeOpen: null, minutesAfterClose: null })).toBe(false)
  })
  it('warns with the day and the limit', () => {
    expect(storeHoursWarning(eve, 600, 1080, limits)).toBe('The store is open 5:30 AM–2:00 PM that day (Christmas Eve), and this shift goes more than 60 min outside that.')
    expect(storeHoursWarning(eve, 330, 840, limits)).toBeNull()
  })
})
