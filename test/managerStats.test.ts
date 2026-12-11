import { describe, expect, it } from 'vitest'
import { averageHeadcount, averages, managerRows, traineeOutcomes, type StatPerson, type StatRoleChange } from '../shared/managerStats'

const P = (id: number, o: Partial<StatPerson>): StatPerson => ({ id, name: `P${id}`, storeId: 1, role: 'barista', access: 'crew', hireDate: '2026-01-01', leftDate: null, leftReason: null, ...o })
const today = '2026-12-10'

describe('trainee time', () => {
  const people = [
    P(1, { hireDate: '2026-06-01' }), // trainee → barista after 30 days
    P(2, { hireDate: '2026-07-01', role: 'animal' }), // trainee → barista (61 days) → animal
    P(3, { hireDate: '2026-11-01', role: 'trainee' }), // still a trainee
    P(4, { hireDate: '2026-08-01', role: 'trainee', leftDate: '2026-08-20', leftReason: 'quit' }), // left as a trainee
    P(5, { hireDate: '2025-01-01', role: 'barista' }), // never a trainee on record
  ]
  const changes: StatRoleChange[] = [
    { userId: 1, fromRole: 'trainee', toRole: 'barista', date: '2026-07-01' },
    { userId: 2, fromRole: 'barista', toRole: 'animal', date: '2026-11-01' },
    { userId: 2, fromRole: 'trainee', toRole: 'barista', date: '2026-08-31' },
  ]
  it('measures hire to first promotion', () => {
    expect(traineeOutcomes(people, changes, today).map((t) => [t.personId, t.outcome, t.days])).toEqual([
      [1, 'graduated', 30],
      [2, 'graduated', 61],
      [3, 'current', 39],
      [4, 'left', 19],
    ])
  })

  it('credits each event to the manager on that day', () => {
    const stints = [
      { storeId: 1, userId: 90, name: 'Old Manager', startDate: '2025-01-01', endDate: '2026-08-15' },
      { storeId: 1, userId: 91, name: 'New Manager', startDate: '2026-08-15', endDate: null },
    ]
    const rows = managerRows(stints, [...people, P(90, { access: 'manager', role: 'manager' }), P(91, { access: 'manager', role: 'manager' })], changes, '2026-01-01', today, today)
    const [old, cur] = rows
    expect([old.trainee.graduated, old.trainee.avgDays, old.trainee.current]).toEqual([1, 30, 0])
    expect([cur.trainee.graduated, cur.trainee.avgDays, cur.trainee.leftAsTrainee, cur.trainee.current, cur.trainee.longestCurrentDays]).toEqual([1, 61, 1, 1, 39])
    expect([old.turnover.left, cur.turnover.left, cur.turnover.early, cur.turnover.byReason]).toEqual([0, 1, 1, { quit: 1 }])
    expect(cur.from).toBe('2026-08-15')
  })
})

describe('turnover', () => {
  it('averages the team over the period, without the manager', () => {
    const people = [P(1, { hireDate: '2026-01-01' }), P(2, { hireDate: '2026-01-01', leftDate: '2026-01-15' }), P(9, { access: 'manager' })]
    // 1 Jan: 2 people, 8 Jan: 2, 15 Jan: 1 (left that day), 22 Jan: 1, 29 Jan: 1, 31 Jan: 1
    expect(averageHeadcount(people, 1, '2026-01-01', '2026-01-31')).toBeCloseTo(8 / 6)
  })

  it('scales the rate to a year and averages across managers', () => {
    const people = [...Array.from({ length: 10 }, (_, i) => P(i + 1, { hireDate: '2025-01-01' })), P(11, { hireDate: '2025-01-01', leftDate: '2026-12-01', leftReason: 'let_go' })]
    const rows = managerRows([{ storeId: 1, userId: 99, name: 'M', startDate: '2020-01-01', endDate: null }], people, [], '2026-09-11', today, today)
    expect(rows[0].turnover.left).toBe(1)
    expect(rows[0].turnover.early).toBe(0)
    expect(rows[0].turnover.annualRate!).toBeGreaterThan(0.3)
    expect(rows[0].turnover.annualRate!).toBeLessThan(0.45)
    expect(averages(rows).left).toBe(1)
  })
})
