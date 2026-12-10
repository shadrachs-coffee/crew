import { describe, expect, it } from 'vitest'
import { parseCsv } from '../shared/csv'
import { analyzeTimecards, parseTouchpointTime, touchpointName, type TimecardAnalysis } from '../shared/touchpoint'
import { DEFAULT_FOLLOW_UP_RULES as R, lateTrigger, minutesLate, newHireFollowUps, nextRoleCheckin, nextTraineeCheckin } from '../shared/followups'

// Made-up people only: real Touchpoint exports must never be committed (the repo is public).
const HEADER = 'Employee Name,Action,Role ID,Shift ID,Action Time,Shift Start,Shift End'
const row = (name: string, action: string, role: string, sid: string, at: string, st: string, en: string) => `"${name}",${action},${role},${sid},${at},${st},${en}`
const csv = [
  HEADER,
  row('Sample, Jordan', 'Clock In', 'Barista', '101', '12/07/2026 5:42:10 AM', '', ''),
  row('Sample, Jordan', 'Clock Out', 'Barista', '101', '12/07/2026 1:31:00 PM', '12/07/2026 5:42:10 AM', '12/07/2026 1:31:00 PM'),
  // Edited later: final times come from the edit
  row('Example, Riley', 'Clock Out', 'Shift Leader', '102', '12/07/2026 2:00:00 PM', '12/07/2026 6:00:00 AM', '12/07/2026 2:00:00 PM'),
  row('Example, Riley', 'Edit Shift', 'Shift Leader', '102', '12/08/2026 9:00:00 AM', '12/07/2026 6:15:00 AM', '12/07/2026 2:00:00 PM'),
  // Missed clock-out: ends the next day
  row('Test, Casey', 'Clock Out', 'Training Mode', '103', '12/08/2026 6:00:00 AM', '12/07/2026 12:00:00 PM', '12/08/2026 6:00:00 AM'),
  // Entered after the fact (clocked out 3 hours after the shift end)
  row('Sample, Jordan', 'Clock Out', 'Barista', '104', '12/08/2026 5:00:00 PM', '12/08/2026 6:00:00 AM', '12/08/2026 2:00:00 PM'),
  // Duplicate under 15 minutes
  row('Sample, Jordan', 'Clock Out', 'Barista', '105', '12/08/2026 6:05:00 AM', '12/08/2026 6:00:00 AM', '12/08/2026 6:05:00 AM'),
  // Still on the clock
  row('Example, Riley', 'Clock In', 'Shift Leader', '106', '12/09/2026 5:30:00 AM', '', ''),
].join('\n')

describe('Touchpoint Timecard Audit Log', () => {
  const a = analyzeTimecards(parseCsv(csv)) as TimecardAnalysis

  it('reads times and names', () => {
    expect(parseTouchpointTime('11/23/2026 5:32:10 AM')).toMatchObject({ date: '2026-11-23', min: 332 })
    expect(parseTouchpointTime('11/23/2026 12:05 AM')).toMatchObject({ min: 5 })
    expect(parseTouchpointTime('11/23/2026 12:05 PM')).toMatchObject({ min: 725 })
    expect(touchpointName('Moore, Ethan')).toBe('Ethan Moore')
  })

  it('groups rows by shift and uses the last edit', () => {
    expect(a.shifts.map((s) => [s.shiftId, s.date, s.inMin, s.outMin])).toEqual([
      ['101', '2026-12-07', 342, 811],
      ['102', '2026-12-07', 375, 840],
      ['103', '2026-12-07', 720, null],
      ['104', '2026-12-08', 360, 840],
    ])
    expect(a.shifts.find((s) => s.shiftId === '103')).toMatchObject({ missedOut: true, role: 'trainee', minutes: 0 })
    expect(a.duplicates).toBe(1)
    expect(a.open).toEqual([{ shiftId: '106', name: 'Riley Example', role: 'shift_leader', date: '2026-12-09', inMin: 330 }])
    expect([a.from, a.to]).toEqual(['2026-12-07', '2026-12-09'])
  })

  it('flags missed clock-outs, after-the-fact entries and edits', () => {
    expect(a.flags.map((f) => f.kind)).toEqual(['missed_out', 'retro', 'edit'])
    expect(a.flags[0].text).toMatch(/Casey Test clocked in Mon, Dec 7 at 12:00 PM .* Likely a missed clock-out/)
    expect(a.flags[2].text).toBe("Riley Example's Mon, Dec 7 shift was edited on Tue, Dec 8 to 6:15 AM–2:00 PM.")
  })

  it('totals people', () => {
    expect(a.people.find((p) => p.name === 'Jordan Sample')).toMatchObject({ shifts: 2, minutes: 469 + 480 })
  })

  it('rejects other files', () => {
    expect(analyzeTimecards(parseCsv('Hour of Day,Sunday,Monday\n5,10,20'))).toHaveProperty('error')
    expect(analyzeTimecards(parseCsv('Employee Name,Action,Shift Start,Shift End\nx,y,z,w'))).toEqual({ error: 'This Timecard Audit Log is missing columns: role id, shift id, action time.' })
  })
})

describe('automatic follow-ups', () => {
  it('late means more than 5 minutes after the scheduled start', () => {
    expect(minutesLate(0, 5 * 60_000, 5)).toBe(0)
    expect(minutesLate(0, 6 * 60_000, 5)).toBe(6)
    expect(minutesLate(0, -10 * 60_000, 5)).toBe(0)
  })

  it('triggers on the 4th late clock-in within 30 days, never on the same lates twice', () => {
    expect(lateTrigger(['2026-11-01', '2026-11-10', '2026-11-20'], null, R)).toBeNull()
    expect(lateTrigger(['2026-11-01', '2026-11-10', '2026-11-20', '2026-11-30'], null, R)).toEqual({ date: '2026-11-30', dates: ['2026-11-01', '2026-11-10', '2026-11-20', '2026-11-30'] })
    // 4 lates spread over more than 30 days: no
    expect(lateTrigger(['2026-11-01', '2026-11-10', '2026-11-20', '2026-12-01'], null, R)).toBeNull()
    // A sliding window finds the later group
    expect(lateTrigger(['2026-10-01', '2026-11-10', '2026-11-12', '2026-11-20', '2026-12-01'], null, R)?.date).toBe('2026-12-01')
    // Lates already covered by the last late follow-up don't count again
    expect(lateTrigger(['2026-11-01', '2026-11-10', '2026-11-20', '2026-11-30', '2026-12-02'], '2026-11-30', R)).toBeNull()
  })

  it('new hires get 2-week and 1-month follow-ups during their first month', () => {
    expect(newHireFollowUps({ role: 'barista', hireDate: '2026-12-01' }, '2026-12-10', R).map((f) => [f.kind, f.dueDate])).toEqual([
      ['new_hire_2w', '2026-12-15'],
      ['new_hire_1m', '2026-12-31'],
    ])
    // Trainees get the repeating trainee check-in instead
    expect(newHireFollowUps({ role: 'trainee', hireDate: '2026-12-01' }, '2026-12-10', R)).toEqual([])
    expect(newHireFollowUps({ role: 'barista', hireDate: '2026-06-01' }, '2026-12-10', R)).toEqual([])
    expect(newHireFollowUps({ role: 'manager', hireDate: '2026-12-01' }, '2026-12-10', R)).toEqual([])
  })

  it('Trainees check in every 2 weeks', () => {
    const t = { role: 'trainee' as const, hireDate: '2026-12-01' }
    expect(nextTraineeCheckin(t, null, '2026-12-10', R)).toBe('2026-12-15') // 2 weeks after hire
    expect(nextTraineeCheckin(t, null, '2026-12-01', R)).toBe('2026-12-15') // hired today
    expect(nextTraineeCheckin({ ...t, hireDate: '2026-11-24' }, null, '2026-12-10', R)).toBe('2026-12-08') // first one just passed: still due
    expect(nextTraineeCheckin({ ...t, hireDate: '2026-10-05' }, null, '2026-12-10', R)).toBe('2026-12-14') // next 2-week mark
    expect(nextTraineeCheckin(t, '2026-12-16', '2026-12-16', R)).toBe('2026-12-30') // repeats after the last one
    expect(nextTraineeCheckin({ ...t, role: 'barista' }, null, '2026-12-10', R)).toBeNull()
  })

  it('Animals, Shift Leaders and Assistant Managers check in every 2 months', () => {
    const p = { role: 'shift_leader' as const, hireDate: '2025-01-01', lastRaiseDate: '2026-11-01' }
    expect(nextRoleCheckin(p, null, '2026-12-10', R)).toBe('2026-12-31') // 60 days after the promotion
    expect(nextRoleCheckin({ ...p, lastRaiseDate: null }, null, '2026-12-10', R)).toBe('2026-12-24') // long past: in two weeks
    expect(nextRoleCheckin(p, '2026-12-05', '2026-12-10', R)).toBe('2027-02-03') // repeats after the last one
    expect(nextRoleCheckin({ ...p, role: 'barista' }, null, '2026-12-10', R)).toBeNull()
  })
})
