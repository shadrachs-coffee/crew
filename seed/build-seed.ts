// Builds seed/seed.sql: the 15 stores from docs/stores.md, the six admins, SAMPLE regionals and crews,
// and a live-looking current week (shifts, punches, time off) relative to today.
//
//   PIN_PEPPER=... npm run seed:build     (the pepper must match the Worker's PIN_PEPPER)
//
// Re-running replaces everything in the database.
import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { addDays, mondayOf, todayIn, weekDays, zonedToUtc, weekdayIndex } from '../shared/dates'
import type { Position, Role } from '../shared/constants'

const TZ = 'America/Chicago'
const pepper = process.env.PIN_PEPPER ?? readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/PIN_PEPPER=(.*)/)?.[1]?.trim()
if (!pepper) throw new Error('Set PIN_PEPPER')

const sql: string[] = []
const q = (v: unknown) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? '1' : '0') : `'${String(v).replace(/'/g, "''")}'`)
const insert = (table: string, row: Record<string, unknown>) => sql.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`)
const hm = (s: string) => {
  const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(s)!
  return ((Number(m[1]) % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(m[2])
}

for (const t of ['auto_schedule_configs', 'notifications', 'audit_log', 'settings', 'raise_requests', 'follow_ups', 'timesheet_approvals', 'punches', 'time_off', 'shifts', 'weeks', 'devices', 'login_codes', 'sessions', 'regional_stores', 'users', 'stores'])
  sql.push(`DELETE FROM ${t};`)
sql.push(`DELETE FROM sqlite_sequence;`)

// ---- Stores (docs/stores.md) ----
const storeTable = readFileSync(new URL('../docs/stores.md', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => /^\| \d+ \|/.test(l))
  .map((l) => l.split('|').slice(1, -1).map((x) => x.trim()))
const stores = storeTable.map(([num, name, address, phone, wk, sat]) => {
  const [wo, wc] = wk.split('–').map((x) => hm(x))
  const [so, sc] = sat.split('–').map((x) => hm(x))
  return { id: Number(num), name, address, phone: phone === '—' ? null : phone, weekdayOpen: wo, weekdayClose: wc, saturdayOpen: so, saturdayClose: sc }
})
for (const s of stores)
  insert('stores', { id: s.id, name: s.name, address: s.address, phone: s.phone, timezone: TZ, weekday_open: s.weekdayOpen, weekday_close: s.weekdayClose, saturday_open: s.saturdayOpen, saturday_close: s.saturdayClose, active: 1 })

// ---- People ----
const now = Date.now()
const today = todayIn(TZ)
let nextUserId = 1
let phoneSeq = 100
const phone = () => `+1555010${String(phoneSeq++).padStart(4, '0')}`
interface Person { id: number; first: string; last: string; role: Role | null; access: string; storeId: number | null; wage: number | null; hire: string | null; pin: string | null }
const people: Person[] = []
function addPerson(p: Omit<Person, 'id'>, extra: Record<string, unknown> = {}) {
  const id = nextUserId++
  const person = { ...p, id }
  people.push(person)
  insert('users', {
    id,
    first_name: p.first,
    last_name: p.last,
    phone: phone(),
    access: p.access,
    role: p.role,
    store_id: p.storeId,
    wage_cents: p.wage,
    hire_date: p.hire,
    last_review_date: extra.lastReview ?? null,
    last_raise_date: extra.lastRaise ?? null,
    pin_hash: p.pin && p.storeId ? createHmac('sha256', pepper!).update(`${p.storeId}:${p.pin}`).digest('hex') : null,
    active: 1,
    created_at: now,
  })
  return person
}

// Admins (from CLAUDE.md). Phone numbers are placeholders; update them in Team → Admins before switching on real texts.
for (const [first, last] of [['Robby', 'Myers'], ['Corey', 'Smith'], ['Dustin', 'Laster'], ['Larry', 'Billing'], ['Nathan', 'Maddox'], ['Caroline', 'Hockle']])
  addPerson({ first, last, role: null, access: 'admin', storeId: null, wage: null, hire: null, pin: null })

// SAMPLE regional managers (open question 6: real assignments TBD).
const regionals: [string, string, number[]][] = [
  ['Dana', 'Brooks', [1, 3, 7, 11, 12, 14]],
  ['Marcus', 'Hale', [2, 4, 6, 10, 15]],
  ['Tasha', 'Reed', [5, 8, 9, 13]],
]
for (const [first, last, ids] of regionals) {
  const p = addPerson({ first, last, role: null, access: 'regional', storeId: null, wage: null, hire: '2021-03-01', pin: null })
  for (const sid of ids) insert('regional_stores', { user_id: p.id, store_id: sid })
}

const FIRST = ['Ava', 'Liam', 'Mia', 'Noah', 'Sofia', 'Ethan', 'Isabella', 'Lucas', 'Harper', 'Wyatt', 'Zoe', 'Logan', 'Lily', 'Caleb', 'Abigail', 'Owen', 'Ella', 'Jackson', 'Chloe', 'Levi', 'Grace', 'Eli', 'Avery', 'Carter', 'Nora', 'Hudson', 'Riley', 'Asher', 'Layla', 'Jaxon', 'Aubrey', 'Brooks', 'Addison', 'Grayson', 'Stella', 'Cooper', 'Hazel', 'Ryder', 'Violet', 'Jace']
const LAST = ['Martinez', 'Johnson', 'Patel', 'Williams', 'Nguyen', 'Brown', 'Garcia', 'Davis', 'Wilson', 'Mitchell', 'Roberts', 'Moore', 'Campbell', 'Turner', 'Harris', 'Parker', 'Evans', 'Collins', 'Stewart', 'Morris', 'Rogers', 'Reed', 'Cook', 'Bell', 'Murphy', 'Bailey', 'Rivera', 'Cooper', 'Howard', 'Ward', 'Cox', 'Gray', 'James', 'Watson', 'Brooks', 'Kelly', 'Sanders', 'Price', 'Bennett', 'Wood']
const ROSTER: [Role, number, number][] = [
  // role, wage cents, months employed
  ['manager', 1900, 48],
  ['assistant_manager', 1600, 30],
  ['shift_leader', 1450, 20],
  ['shift_leader', 1425, 14],
  ['animal', 1325, 11],
  ['barista', 1250, 13],
  ['barista', 1225, 7],
  ['barista', 1200, 5],
  ['barista', 1200, 6],
  ['barista', 1175, 3],
  ['trainee', 1100, 2.6],
  ['trainee', 1100, 1],
]
const storeTeams = new Map<number, Person[]>()
let nameSeq = 0
for (const s of stores) {
  const team: Person[] = []
  ROSTER.forEach(([role, wage, months], i) => {
    const first = FIRST[(nameSeq * 17 + 5) % FIRST.length]
    const last = LAST[(nameSeq * 13 + Math.floor(nameSeq / LAST.length) * 7 + 11) % LAST.length]
    nameSeq++
    const hire = addDays(today, -Math.round(months * 30.4) - ((s.id * 3 + i) % 9))
    const lastRaise = months > 12 ? addDays(today, -(((s.id + i) * 37) % 380)) : null
    const lastReview = months > 6 ? addDays(today, -(((s.id + i) * 23) % 190)) : null
    team.push(addPerson({ first, last, role, access: role === 'manager' ? 'manager' : 'crew', storeId: s.id, wage: wage + ((s.id * 7 + i * 13) % 4) * 25, hire, pin: String(1001 + i) }, { lastRaise, lastReview }))
  })
  storeTeams.set(s.id, team)
  // SAMPLE availability and preferences, so auto-schedule has something to work with.
  const POS: Position[] = ['window', 'hot_bar', 'middle', 'line_buster', 'floater']
  team.forEach((p, i) => {
    if (p.role === 'manager') return
    if (i % 5 !== 4) {
      const offDays = [(i + s.id) % 6, ...(p.role === 'trainee' ? [(i + s.id + 2) % 6] : [])]
      const weekHours = p.role === 'trainee' ? 24 : p.role === 'barista' || p.role === 'animal' ? 30 : 36
      const late = i % 3 === 0 // some people can't open
      const availability = {
        weekMinutes: weekHours * 60,
        days: [0, 1, 2, 3, 4, 5].map((d) => ({ on: !offDays.includes(d), from: late ? 10 * 60 : 5 * 60, to: 22 * 60 + 30, maxMinutes: 9 * 60 })),
      }
      sql.push(`UPDATE users SET availability = ${q(JSON.stringify(availability))} WHERE id = ${p.id};`)
    }
    if (i % 4 !== 3) {
      const positions = Object.fromEntries(POS.map((x) => [x, 'ok']))
      positions[POS[(i + s.id) % 5]] = 'like'
      if (i % 2 === 0) positions[POS[(i + s.id + 2) % 5]] = 'avoid'
      const preferences = { positions, time: i % 3 === 0 ? 'pm' : i % 3 === 1 ? 'am' : 'any', updatedAt: now - (i + 3) * 86_400_000, updatedBy: null }
      sql.push(`UPDATE users SET preferences = ${q(JSON.stringify(preferences))} WHERE id = ${p.id};`)
    }
  })
}

// ---- Schedules: this week published, next week as a draft ----
const thisWeek = mondayOf(today)
const nextWeek = addDays(thisWeek, 7)
let shiftId = 1
interface Shift { id: number; storeId: number; userId: number; date: string; start: number; end: number; segments: { position: Position; minutes: number }[] }
const shifts: Shift[] = []
for (const s of stores) {
  const team = storeTeams.get(s.id)!
  for (const week of [thisWeek, nextWeek]) {
    insert('weeks', { store_id: s.id, week_start: week, status: week === thisWeek ? 'published' : 'draft', published_at: week === thisWeek ? now - 5 * 86_400_000 : null, edited_since_publish: 0 })
    const load = new Map<number, number>()
    weekDays(week).forEach((date, di) => {
      const sat = weekdayIndex(date) === 5
      const open = sat ? s.saturdayOpen : s.weekdayOpen
      const close = sat ? s.saturdayClose : s.weekdayClose
      const span = close - open
      const blocks: { start: number; end: number; segs: [Position, number][] }[] = []
      const openEnd = Math.min(open + 8 * 60, close + 30)
      blocks.push({ start: open - 30, end: openEnd, segs: [['window', openEnd - open + 30]] })
      blocks.push({ start: open - 30, end: openEnd, segs: [['hot_bar', openEnd - open + 30]] })
      if (span > 9 * 60) {
        const ms = open + 3 * 60
        blocks.push({ start: ms, end: ms + 6 * 60, segs: [['middle', 3 * 60], ['line_buster', 3 * 60]] }) // hybrid
        const cs = Math.max(close - 8 * 60, open + 4 * 60)
        blocks.push({ start: cs, end: close + 30, segs: [['window', close + 30 - cs]] })
        blocks.push({ start: cs, end: close + 30, segs: [['hot_bar', 4 * 60], ['floater', close + 30 - cs - 4 * 60]] })
      } else {
        blocks.push({ start: open + 60, end: close, segs: [['middle', close - open - 60]] })
      }
      blocks.forEach((b, bi) => {
        // Rotate through the team; nobody over 5 shifts.
        for (let k = 0; k < team.length; k++) {
          const p = team[(di * 3 + bi * 2 + k + s.id) % team.length]
          if ((load.get(p.id) ?? 0) >= 5) continue
          if (shifts.some((x) => x.userId === p.id && x.date === date)) continue
          load.set(p.id, (load.get(p.id) ?? 0) + 1)
          shifts.push({ id: shiftId++, storeId: s.id, userId: p.id, date, start: b.start, end: b.end, segments: b.segs.map(([position, minutes]) => ({ position, minutes })) })
          break
        }
      })
    })
  }
}
for (const sh of shifts)
  insert('shifts', { id: sh.id, store_id: sh.storeId, user_id: sh.userId, date: sh.date, starts_at: zonedToUtc(sh.date, sh.start, TZ), ends_at: zonedToUtc(sh.date, sh.end, TZ), segments: JSON.stringify(sh.segments), note: null, created_at: now })

// ---- Punches for this week's past shifts (and anyone mid-shift right now) ----
const forgotDate = weekdayIndex(addDays(today, -1)) === 6 ? addDays(today, -2) : addDays(today, -1)
const jitter = (seed: number) => ((seed * 7919) % 11) - 5
for (const sh of shifts) {
  if (sh.date > today) continue
  const startsAt = zonedToUtc(sh.date, sh.start, TZ)
  const endsAt = zonedToUtc(sh.date, sh.end, TZ)
  if (startsAt > now) continue
  const inAt = startsAt + jitter(sh.id) * 60_000
  const pun = (type: string, at: number, extra: Record<string, unknown> = {}) =>
    insert('punches', { user_id: sh.userId, store_id: sh.storeId, type, at, break_paid: null, source: 'kiosk', device_id: null, deleted_at: null, created_at: at, ...extra })
  pun('clock_in', inAt)
  const mid = startsAt + (endsAt - startsAt) / 2
  const len = sh.end - sh.start
  if (len >= 6 * 60 && mid < now) {
    pun('break_start', mid, { break_paid: 0 })
    if (mid + 30 * 60_000 < now) pun('break_end', mid + 30 * 60_000)
  }
  // One forgotten clock-out per store on the last workday, so "missed punches" has something to show.
  const forgot = sh.date === forgotDate && sh.userId === shifts.find((x) => x.storeId === sh.storeId && x.date === sh.date)?.userId
  if (endsAt < now && !forgot) pun('clock_out', endsAt + jitter(sh.id + 3) * 60_000)
}

// ---- Time off ----
let toId = 1
for (const s of stores) {
  const team = storeTeams.get(s.id)!
  const a = team[5]
  const b = team[8]
  const c = team[3]
  insert('time_off', { id: toId++, user_id: a.id, store_id: s.id, start_date: addDays(nextWeek, 2), end_date: addDays(nextWeek, 3), type: 'unpaid', note: 'Family trip', status: 'pending', created_by: a.id, created_at: now - 86_400_000, decided_by: null, decided_at: null, decision_note: null })
  insert('time_off', { id: toId++, user_id: b.id, store_id: s.id, start_date: addDays(nextWeek, 9), end_date: addDays(nextWeek, 9), type: 'paid', note: 'Doctor appointment', status: 'pending', created_by: b.id, created_at: now - 3_600_000, decided_by: null, decided_at: null, decision_note: null })
  insert('time_off', { id: toId++, user_id: c.id, store_id: s.id, start_date: addDays(nextWeek, 14), end_date: addDays(nextWeek, 18), type: 'paid', note: 'Vacation', status: 'approved', created_by: c.id, created_at: now - 9 * 86_400_000, decided_by: team[0].id, decided_at: now - 8 * 86_400_000, decision_note: null })
}

// ---- Follow-ups and a raise request at each store ----
for (const s of stores) {
  const team = storeTeams.get(s.id)!
  insert('follow_ups', { user_id: team[10].id, store_id: s.id, note: 'Check in on Hot Bar drink times after training', due_date: addDays(today, 3), done_at: null, created_by: team[0].id, created_at: now })
  insert('follow_ups', { user_id: team[6].id, store_id: s.id, note: 'Talk about closing checklist', due_date: addDays(today, -1), done_at: null, created_by: team[0].id, created_at: now })
  if (s.id % 3 === 1) {
    const p = team[4]
    insert('raise_requests', { user_id: p.id, store_id: s.id, requested_by: team[0].id, from_role: 'animal', to_role: 'shift_leader', from_wage_cents: p.wage, to_wage_cents: (p.wage ?? 0) + 125, note: 'Has been running Saturday closes on their own and training new hires. Ready to lead.', status: 'pending', decided_by: null, decided_at: null, decision_note: null, created_at: now - 2 * 86_400_000 })
  }
}

writeFileSync(new URL('./seed.sql', import.meta.url), sql.join('\n') + '\n')
console.log(`seed.sql: ${stores.length} stores, ${people.length} people, ${shifts.length} shifts. Today is ${today}.`)
console.log('Demo PINs: each store team uses 1001 (manager) through 1012 (newest trainee).')
