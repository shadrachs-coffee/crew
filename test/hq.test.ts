import { describe, expect, it } from 'vitest'
import { backOn, hqSessions, overlapsSession, overtimeNotice, roundCoord, type HqPunchLike } from '../shared/hq'
import { canHavePaidTimeOff } from '../shared/rules'

const H = 3_600_000
const p = (id: number, type: HqPunchLike['type'], hour: number, source = 'web'): HqPunchLike => ({ id, type, at: hour * H, source })

describe('hqSessions', () => {
  it('pairs several clock-ins and clock-outs on one day', () => {
    const { sessions, orphans } = hqSessions([p(1, 'clock_in', 8), p(2, 'clock_out', 12), p(3, 'clock_in', 12.75), p(4, 'clock_out', 17)], 20 * H)
    expect(sessions.map((s) => s.minutes)).toEqual([240, 255])
    expect(orphans).toEqual([])
  })
  it('keeps an open session running until now', () => {
    const { sessions } = hqSessions([p(1, 'clock_in', 8)], 9.5 * H)
    expect(sessions[0]).toMatchObject({ out: null, minutes: 90 })
  })
  it('closes a forgotten clock-in when the next clock-in arrives, and reports stray clock-outs', () => {
    const { sessions, orphans } = hqSessions([p(1, 'clock_out', 7), p(2, 'clock_in', 8), p(3, 'clock_in', 30), p(4, 'clock_out', 34)], 40 * H)
    expect(orphans.map((o) => o.id)).toEqual([1])
    expect(sessions.map((s) => [s.in.id, s.out?.id ?? null])).toEqual([
      [2, null],
      [3, 4],
    ])
  })
  it('marks sessions with any self-entered punch', () => {
    const { sessions } = hqSessions([p(1, 'clock_in', 8, 'web'), p(2, 'clock_out', 17, 'self_entry')], 20 * H)
    expect(sessions[0].selfEntered).toBe(true)
  })
})

describe('overlapsSession', () => {
  const { sessions } = hqSessions([p(1, 'clock_in', 8), p(2, 'clock_out', 12), p(3, 'clock_in', 13)], 15 * H)
  it('catches overlap with closed and open sessions', () => {
    expect(overlapsSession(sessions, 11 * H, 12.5 * H, 15 * H)).toBe(true)
    expect(overlapsSession(sessions, 14 * H, 16 * H, 15 * H)).toBe(true)
  })
  it('allows a gap between sessions', () => {
    expect(overlapsSession(sessions, 12 * H, 13 * H, 15 * H)).toBe(false)
  })
})

describe('overtimeNotice', () => {
  it('warns the person as they near and pass the threshold', () => {
    expect(overtimeNotice(35 * 60, 40 * 60)).toBe('')
    expect(overtimeNotice(36 * 60, 40 * 60)).toBe('near')
    expect(overtimeNotice(40 * 60, 40 * 60)).toBe('over')
  })
})

describe('HQ helpers', () => {
  it('backOn is the day after time off ends', () => expect(backOn('2026-12-11')).toBe('2026-12-12'))
  it('rounds locations to about 100 m and ignores junk', () => {
    expect(roundCoord(35.842345)).toBe(35.842)
    expect(roundCoord('35')).toBeNull()
    expect(roundCoord(500)).toBeNull()
  })
  it('everyone at HQ can take paid time off', () => {
    expect(canHavePaidTimeOff({ access: 'crew', role: null }, true)).toBe(true)
    expect(canHavePaidTimeOff({ access: 'crew', role: null })).toBe(false)
  })
})
