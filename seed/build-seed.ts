// Builds seed/seed.sql: the 15 stores from docs/stores.md, Headquarters (3 admins, 2 staff, 1 regional) and SAMPLE crews,
// and a live-looking current week (shifts, punches, time off) relative to today.
//
//   PIN_PEPPER=... npm run seed:build     (the pepper must match the Worker's PIN_PEPPER)
//
// Re-running replaces everything in the database.
import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { addDays, daysBetween, fmtDate, fmtMinutesOfDay, mondayOf, todayIn, weekDays, zonedToUtc, weekdayIndex } from '../shared/dates'
import { DEFAULT_SETTINGS, type Role, type ShiftPosition } from '../shared/constants'
import type { ShopLayout } from '../shared/shopLayout'
import { deadlinePhase, lastEndedPeriod } from '../shared/payroll'
import { promoAlertText, type PromoInput } from '../shared/promos'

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

for (const t of ['auto_schedule_runs', 'auto_schedule_settings', 'schedule_notices', 'role_changes', 'admin_time_weeks', 'admin_time', 'store_managers', 'attendance_log', 'attendance_flags', 'touchpoint_flags', 'touchpoint_imports', 'promo_stores', 'promos', 'store_alerts', 'store_exception_stores', 'store_exceptions', 'store_hours', 'availability_requests', 'availability', 'preferences', 'pay_period_notices', 'day_notes', 'notifications', 'audit_log', 'settings', 'follow_ups', 'raise_requests', 'timesheet_approvals', 'punches', 'time_off', 'shifts', 'weeks', 'devices', 'login_codes', 'sessions', 'regional_stores', 'users', 'stores'])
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
const HQ_ID = stores.length + 1
// Demo shop layouts: every third store has two drive-thru lanes (Left and Right) and no Line Buster.
// Real layouts are set by each manager in Store settings → Shop layout.
const demoLayout = (storeId: number): ShopLayout | null => (storeId % 3 === 2 ? { windows: 2, hotBars: 2, middle: true, lineBuster: false, floater: true } : null)
insert('stores', { id: HQ_ID, name: 'Headquarters', address: 'Jonesboro, AR', phone: null, timezone: TZ, weekday_open: 0, weekday_close: 1440, saturday_open: 0, saturday_close: 1440, active: 1, kind: 'hq' })
for (const s of stores)
  insert('stores', { id: s.id, name: s.name, address: s.address, phone: s.phone, timezone: TZ, weekday_open: s.weekdayOpen, weekday_close: s.weekdayClose, saturday_open: s.saturdayOpen, saturday_close: s.saturdayClose, active: 1, layout: demoLayout(s.id) ? JSON.stringify(demoLayout(s.id)) : null })
// Regular hours per weekday (0 = Monday … 5 = Saturday).
for (const s of stores)
  for (let d = 0; d < 6; d++)
    insert('store_hours', { store_id: s.id, weekday: d, is_open: 1, open_min: d === 5 ? s.saturdayOpen : s.weekdayOpen, close_min: d === 5 ? s.saturdayClose : s.weekdayClose })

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
    active: extra.leftDate ? 0 : 1,
    left_date: extra.leftDate ?? null,
    left_reason: extra.leftReason ?? null,
    left_note: null,
    created_at: now,
  })
  return person
}

// Headquarters (from CLAUDE.md). Phone numbers are placeholders; update them in Team before switching on real texts.
// Three admins, two HQ staff (Corey is the accountant), and Nathan, the Regional Manager over every store.
for (const [first, last, access] of [['Robby', 'Myers', 'admin'], ['Corey', 'Smith', 'crew'], ['Dustin', 'Laster', 'admin'], ['Larry', 'Billing', 'admin'], ['Nathan', 'Maddox', 'regional'], ['Caroline', 'Hockle', 'crew']] as const) {
  const p = addPerson({ first, last, role: null, access, storeId: HQ_ID, wage: null, hire: null, pin: null })
  if (access === 'regional') for (const s of stores) insert('regional_stores', { user_id: p.id, store_id: s.id })
}
// Corey (accountant) approves Headquarters timesheets.
insert('settings', { key: 'hq', value: JSON.stringify({ timesheetApproverId: people.find((p) => p.first === 'Corey')!.id }) })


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
  ['trainee', 1100, 0.35], // hired in the last few weeks: gets the new-hire follow-ups
]
const storeTeams = new Map<number, Person[]>()
let nameSeq = 0
for (const s of stores) {
  const team: Person[] = []
  ROSTER.forEach(([role, wage, months], i) => {
    // The demo Crew account (first barista at the first store) is Caleb Farley.
    const demoCrew = s.id === 1 && role === 'barista' && !team.some((p) => p.role === 'barista')
    const first = demoCrew ? 'Caleb' : FIRST[(nameSeq * 17 + 5) % FIRST.length]
    const last = demoCrew ? 'Farley' : LAST[(nameSeq * 13 + Math.floor(nameSeq / LAST.length) * 7 + 11) % LAST.length]
    nameSeq++
    const hire = addDays(today, -Math.round(months * 30.4) - ((s.id * 3 + i) % 9))
    const lastRaise = months > 12 ? addDays(today, -(((s.id + i) * 37) % 380)) : null
    const lastReview = months > 6 ? addDays(today, -(((s.id + i) * 23) % 190)) : null
    team.push(addPerson({ first, last, role, access: role === 'manager' ? 'manager' : 'crew', storeId: s.id, wage: wage + ((s.id * 7 + i * 13) % 4) * 25, hire, pin: String(1001 + i) }, { lastRaise, lastReview }))
  })
  storeTeams.set(s.id, team)
}

// ---- Schedules: this week published, next week as a draft ----
const thisWeek = mondayOf(today)
const nextWeek = addDays(thisWeek, 7)
// The pay period being finalized now: worked, punched, and (mostly) approved. Two stores run late.
const payPeriod = lastEndedPeriod(today, DEFAULT_SETTINGS.payroll)
const LATE_STORES = [3, 12]
let shiftId = 1
interface Shift { id: number; storeId: number; userId: number; date: string; start: number; end: number; segments: { position: ShiftPosition; minutes: number }[] }
const shifts: Shift[] = []
for (const s of stores) {
  const team = storeTeams.get(s.id)!
  const scheduledWeeks = [...payPeriod.weeks.filter((w) => w < thisWeek), thisWeek, nextWeek]
  // Four earlier published weeks (rows only, no shifts) so the stores aren't "new to Crew" in the shop report
  // and the on-time history has six weeks. The 2nd store published one of them late.
  for (let i = 4; i >= 1; i--) {
    const week = addDays(scheduledWeeks[0], -7 * i)
    const publishedAt = s.id === 2 && i === 3 ? zonedToUtc(addDays(week, -6), 9 * 60, TZ) : zonedToUtc(addDays(week, -10), 15 * 60, TZ)
    insert('weeks', { store_id: s.id, week_start: week, status: 'published', published_at: publishedAt, edited_since_publish: 0, first_published_at: publishedAt, first_published_by: team[0].id, publish_count: 1, edit_count: 30 + ((s.id * 5 + i) % 30), build_minutes: 30 + ((s.id * 13 + i * 7) % 60), last_edit_at: publishedAt })
  }
  for (const week of scheduledWeeks) {
    // Publishing deadline samples (docs/schedule-deadlines.md): most weeks published the Friday before the Saturday deadline;
    // every 5th store published late; next week is still a draft (overdue) except at every 3rd store.
    const published = week !== nextWeek || s.id % 3 === 0
    const late = s.id % 5 === 0 && week !== nextWeek
    const publishedAt = published ? (late ? zonedToUtc(addDays(week, -5), 10 * 60, TZ) : zonedToUtc(addDays(week, -10), 15 * 60, TZ)) : null
    insert('weeks', {
      store_id: s.id,
      week_start: week,
      status: published ? 'published' : 'draft',
      published_at: publishedAt,
      edited_since_publish: 0,
      first_published_at: publishedAt,
      first_published_by: published ? team[0].id : null,
      publish_count: published ? 1 + (s.id % 2) : 0,
      edit_count: 40 + ((s.id * 7) % 30),
      build_minutes: 35 + ((s.id * 11) % 50),
      last_edit_at: publishedAt ?? now - 3 * 86_400_000,
    })
    const load = new Map<number, number>()
    weekDays(week).forEach((date, di) => {
      const sat = weekdayIndex(date) === 5
      const open = sat ? s.saturdayOpen : s.weekdayOpen
      const close = sat ? s.saturdayClose : s.weekdayClose
      const span = close - open
      const blocks: { start: number; end: number; segs: [ShiftPosition, number][] }[] = []
      const two = !!demoLayout(s.id) // two drive-thru lanes: Left and Right
      const openEnd = Math.min(open + 8 * 60, close + 30)
      for (const p of two ? (['window_left', 'window_right', 'hot_bar_left', 'hot_bar_right'] as const) : (['window', 'hot_bar'] as const))
        blocks.push({ start: open - 30, end: openEnd, segs: [[p, openEnd - open + 30]] })
      if (span > 9 * 60) {
        const ms = open + 3 * 60
        blocks.push({ start: ms, end: ms + 6 * 60, segs: [['middle', 3 * 60], [two ? 'floater' : 'line_buster', 3 * 60]] }) // hybrid
        const cs = Math.max(close - 8 * 60, open + 4 * 60)
        if (two) {
          blocks.push({ start: cs, end: close + 30, segs: [['window_left', close + 30 - cs]] })
          blocks.push({ start: cs, end: close + 30, segs: [['window_right', close + 30 - cs]] })
          blocks.push({ start: cs, end: close + 30, segs: [['hot_bar_left', close + 30 - cs]] })
          blocks.push({ start: cs, end: close + 30, segs: [['hot_bar_right', 4 * 60], ['middle', close + 30 - cs - 4 * 60]] })
        } else {
          blocks.push({ start: cs, end: close + 30, segs: [['window', close + 30 - cs]] })
          blocks.push({ start: cs, end: close + 30, segs: [['hot_bar', 4 * 60], ['floater', close + 30 - cs - 4 * 60]] })
        }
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

// ---- Punches for past shifts (and anyone mid-shift right now) ----
const worked = new Map<string, number>() // userId:storeId:week -> minutes, for approvals
const forgotDate = weekdayIndex(addDays(today, -1)) === 6 ? addDays(today, -2) : addDays(today, -1)
const jitter = (seed: number) => ((seed * 7919) % 11) - 5
// Late clock-ins at Caraway Road: one barista 4 times in the last 30 days (triggers the late follow-up),
// another twice (doesn't).
const LATE_PEOPLE = new Map([[storeTeams.get(1)![7].id, 4], [storeTeams.get(1)![9].id, 2]])
const lateLeft = new Map(LATE_PEOPLE)
const lateShiftIds = new Set<number>()
for (const sh of [...shifts].sort((a, b) => b.date.localeCompare(a.date))) {
  const left = lateLeft.get(sh.userId) ?? 0
  if (left > 0 && sh.date < today && sh.date >= addDays(today, -30)) (lateShiftIds.add(sh.id), lateLeft.set(sh.userId, left - 1))
}
// Attendance (docs/attendance.md): at every store, one no clock-in waiting for review, one late clock-in the
// manager logged to the record and one disregarded (a shift swap).
const DAY_MS = 86_400_000
const NO_SHOW = new Set<number>()
const REVIEWED = new Map<number, 'logged' | 'disregarded'>()
for (const s of stores) {
  const team = storeTeams.get(s.id)!
  const past = shifts.filter((x) => x.storeId === s.id && x.date <= addDays(today, -3) && x.date >= addDays(today, -16) && x.userId !== team[0].id && !lateShiftIds.has(x.id) && !LATE_PEOPLE.has(x.userId))
  const used = new Set<number>()
  const pick = (i: number) => {
    for (let k = 0; k < past.length; k++) {
      const x = past[(s.id * 7 + i * 13 + k) % past.length]
      if (!used.has(x.userId)) return used.add(x.userId), x
    }
    return null
  }
  const ns = pick(0)
  if (ns) NO_SHOW.add(ns.id)
  const lg = pick(1)
  if (lg) REVIEWED.set(lg.id, 'logged')
  const dg = pick(2)
  if (dg) REVIEWED.set(dg.id, 'disregarded')
}
let flagId = 1
// Each store's last Touchpoint timecard import (by the regional), through yesterday; its timecard problems below.
const regionalId = people.find((p) => p.first === 'Nathan' && p.access === 'regional')!.id
for (const s of stores)
  insert('touchpoint_imports', { id: s.id, store_id: s.id, user_id: regionalId, kind: 'timecards', from_date: addDays(today, -7), to_date: addDays(today, -1), shifts: 60, unmatched: 0, created_at: zonedToUtc(today, 8 * 60, TZ) - DAY_MS })
const tcName = (userId: number) => {
  const p = people.find((x) => x.id === userId)!
  return `${p.first} ${p.last}`
}
for (const sh of shifts) {
  if (sh.date > today) continue
  const startsAt = zonedToUtc(sh.date, sh.start, TZ)
  const endsAt = zonedToUtc(sh.date, sh.end, TZ)
  if (startsAt > now) continue
  // Flags are found when the Touchpoint import runs, the day after.
  const foundAt = Math.min(now - 3_600_000, zonedToUtc(addDays(sh.date, 1), 9 * 60, TZ))
  if (NO_SHOW.has(sh.id)) {
    insert('attendance_flags', { id: flagId++, store_id: sh.storeId, user_id: sh.userId, shift_id: sh.id, date: sh.date, kind: 'no_show', scheduled_at: startsAt, clock_in_at: null, minutes_late: 0, status: 'open', created_at: foundAt })
    continue // never clocked in
  }
  const lateNow = lateShiftIds.has(sh.id) || REVIEWED.has(sh.id)
  const inAt = startsAt + (lateNow ? 8 + (sh.id % 4) * 4 : jitter(sh.id)) * 60_000
  if (lateNow) {
    const review = REVIEWED.get(sh.id)
    const id = flagId++
    const mgr = storeTeams.get(sh.storeId)![0].id
    const decided = review ? foundAt + DAY_MS : null
    const minutes = Math.round((inAt - startsAt) / 60_000)
    insert('attendance_flags', {
      id, store_id: sh.storeId, user_id: sh.userId, shift_id: sh.id, date: sh.date, kind: 'late', scheduled_at: startsAt, clock_in_at: inAt, minutes_late: minutes,
      status: review ?? 'open',
      disregard_reason: review === 'disregarded' ? 'swap' : null,
      disregard_note: review === 'disregarded' ? 'Swapped to the later shift with a teammate; I approved it by text.' : null,
      decided_by: review ? mgr : null, decided_at: decided, created_at: foundAt,
    })
    if (review === 'logged')
      insert('attendance_log', { user_id: sh.userId, store_id: sh.storeId, date: sh.date, kind: 'late', text: `Clocked in ${minutes} min late on ${fmtDate(sh.date, true)} (scheduled ${fmtMinutesOfDay(sh.start)}, clocked in ${fmtMinutesOfDay(sh.start + minutes)}).`, comment: 'Talked with them about leaving earlier.', flag_id: id, created_by: mgr, created_at: decided })
  }
  const pun = (type: string, at: number, extra: Record<string, unknown> = {}) =>
    insert('punches', { user_id: sh.userId, store_id: sh.storeId, type, at, break_paid: null, source: 'touchpoint', external_id: `seed-${sh.id}`, device_id: null, deleted_at: null, created_at: at, ...extra })
  pun('clock_in', inAt)
  const mid = startsAt + (endsAt - startsAt) / 2
  const len = sh.end - sh.start
  let breakMs = 0
  if (len >= 6 * 60 && mid < now) {
    pun('break_start', mid, { break_paid: 0 })
    if (mid + 30 * 60_000 < now) (pun('break_end', mid + 30 * 60_000), (breakMs = 30 * 60_000))
  }
  // One forgotten clock-out per store on the last workday, so "missed punches" has something to show.
  // A late store also left one open at the end of the pay period.
  const firstOnDay = sh.userId === shifts.find((x) => x.storeId === sh.storeId && x.date === sh.date)?.userId
  const forgot = firstOnDay && (sh.date === forgotDate || (LATE_STORES[1] === sh.storeId && sh.date === addDays(payPeriod.end, -1)))
  if (forgot && sh.date === forgotDate)
    insert('touchpoint_flags', { store_id: sh.storeId, import_id: sh.storeId, user_id: sh.userId, date: sh.date, kind: 'missed_out', text: `${tcName(sh.userId)} clocked in ${fmtDate(sh.date, true)} at ${fmtMinutesOfDay(sh.start)} and has no clock-out. Likely a missed clock-out; fix the time before payroll.` })
  if (REVIEWED.get(sh.id) === 'disregarded')
    insert('touchpoint_flags', { store_id: sh.storeId, import_id: sh.storeId, user_id: sh.userId, date: sh.date, kind: 'edit', text: `${tcName(sh.userId)}'s ${fmtDate(sh.date, true)} shift was edited on ${fmtDate(addDays(sh.date, 1), true)} to ${fmtMinutesOfDay(sh.start + 60)}–${fmtMinutesOfDay(sh.end)}.` })
  if (endsAt < now && !forgot) {
    const outAt = endsAt + jitter(sh.id + 3) * 60_000
    pun('clock_out', outAt)
    const key = `${sh.userId}:${sh.storeId}:${mondayOf(sh.date)}`
    worked.set(key, (worked.get(key) ?? 0) + Math.round((outAt - inAt - breakMs) / 60_000))
  }
}

// ---- Manager admin time (docs/manager-admin-time.md) ----
// Each store manager does admin work on Tuesdays and Thursdays after their shift. The two oldest weeks are
// approved by Nathan; last week waits for him (some stores already approved). At the first store, one entry
// overlaps in-store time and one was added days later.
{
  const thisWeek = mondayOf(today)
  const NOTES = ['Weekly order and invoices', 'Interviews', 'Bank deposit and change order', 'Manager meeting at HQ', 'Schedule and payroll review', 'Trainee check-ins and paperwork']
  let id = 1
  for (const s of stores) {
    const m = storeTeams.get(s.id)![0]
    for (const [k, w] of [0, 1, 2, 3].map((i) => [i, addDays(thisWeek, -7 * (3 - i))] as const)) {
      let minutes = 0
      for (const d of [1, 3].map((n) => addDays(w, n))) {
        if (d >= today) continue
        const sh = shifts.find((x) => x.userId === m.id && x.date === d)
        const overlap = !!sh && s.id === 1 && w === addDays(thisWeek, -7) && d === addDays(w, 1)
        const start = sh ? (overlap ? sh.end - 60 : sh.end + 30) : 10 * 60
        const end = Math.min(start + 90 + ((s.id + k) % 3) * 30, 23 * 60)
        const inAt = zonedToUtc(d, start, TZ)
        const late = s.id === 1 && w === addDays(thisWeek, -7) && d === addDays(w, 3)
        const created = late ? zonedToUtc(addDays(d, 3), 9 * 60, TZ) : inAt
        insert('admin_time', { id: id++, user_id: m.id, store_id: s.id, date: d, in_at: inAt, out_at: zonedToUtc(d, end, TZ), note: NOTES[(s.id + k * 2 + Number(d.slice(-2))) % NOTES.length], live: late ? 0 : 1, created_at: created, updated_at: created })
        minutes += end - start
      }
      const approved = k < 2 || (k === 2 && s.id % 3 === 0)
      if (approved && minutes) insert('admin_time_weeks', { user_id: m.id, week_start: w, approved_by: regionalId, approved_at: zonedToUtc(addDays(w, 8), 10 * 60, TZ), minutes })
    }
  }
}

// ---- Approvals for the pay period being finalized ----
{
  const due = zonedToUtc(payPeriod.deadlineDate, payPeriod.deadlineMinutes, TZ)
  const pastDue = deadlinePhase(payPeriod, today, Math.floor((now - zonedToUtc(today, 0, TZ)) / 60_000), DEFAULT_SETTINGS.payroll) === 'past'
  for (const [key, minutes] of worked) {
    const [userId, storeId, week] = key.split(':')
    if (!payPeriod.weeks.includes(week)) continue
    // Late stores approved their first week only.
    if (LATE_STORES.includes(Number(storeId)) && week !== payPeriod.weeks[0]) continue
    const manager = storeTeams.get(Number(storeId))![0]
    insert('timesheet_approvals', { user_id: Number(userId), store_id: Number(storeId), week_start: week, approved_by: manager.id, approved_at: Math.min(now, due) - (3 + (Number(storeId) % 5)) * 3_600_000, worked_minutes: minutes })
  }
  if (pastDue)
    for (const s of stores) {
      const late = LATE_STORES.includes(s.id)
      insert('pay_period_notices', { payday: payPeriod.payday, store_id: s.id, kind: 'late', detail: JSON.stringify({ finalized: !late, unapproved: late ? 6 : 0, needsFix: late && s.id === LATE_STORES[1] ? 1 : 0 }), at: due + 15 * 60_000 })
      if (late) insert('audit_log', { actor_id: null, store_id: s.id, action: 'late', entity: 'pay_period', entity_id: `${s.id}:${payPeriod.payday}`, before: null, after: JSON.stringify({ open: 'unapproved timesheets' }), reason: null, at: due + 15 * 60_000 })
    }
}

// ---- Availability and preferences ----
// Most crew have availability set; one per store hasn't; one per store has a change waiting.
{
  const P = ['window', 'hot_bar', 'middle', 'line_buster', 'floater'] as const
  const day = (on: boolean, from = 330, to = 1320, max = 480) => (on ? { on, windows: [{ from, to }], maxMinutes: max } : { on: false, windows: [] as { from: number; to: number }[], maxMinutes: 0 })
  // Students in class mid-morning: open to 10a, then 1p to close.
  const split = (max = 480) => ({ on: true, windows: [{ from: 330, to: 600 }, { from: 780, to: 1320 }], maxMinutes: max })
  for (const s of stores) {
    const team = storeTeams.get(s.id)!
    const set = new Map<number, ReturnType<typeof day>[]>()
    team.forEach((p, i) => {
      if (i === 11) return // the newest trainee hasn't set availability yet
      const student = i % 4 === 2 // students: class mid-morning Mon/Wed/Fri, afternoons Tue/Thu, all day Saturday
      const days = [0, 1, 2, 3, 4, 5].map((d) => (student ? (d === 5 ? day(true, 360, 1260, 540) : d % 2 === 0 ? split() : day(true, 780, 1320, 480)) : day(d !== (i + s.id) % 6 || i === 0)))
      const week = p.role === 'trainee' ? 24 : p.role === 'barista' || p.role === 'animal' ? 30 : 36
      set.set(p.id, days)
      insert('availability', { user_id: p.id, days: JSON.stringify(days), week_minutes: week * 60, set_at: addDays(today, -40 - ((i * 7 + s.id) % 60)), updated_at: now - 40 * 86_400_000 })
      if (i % 3 !== 1) {
        const positions = Object.fromEntries(P.map((x, k) => [x, (k + i + s.id) % 5 === 0 ? 'like' : (k * 2 + i) % 7 === 0 ? 'avoid' : 'ok']))
        insert('preferences', { user_id: p.id, positions: JSON.stringify(positions), time: student ? 'pm' : i % 3 === 0 ? 'am' : 'any', updated_at: now - 10 * 86_400_000, updated_by: p.id })
      }
    })
    // A barista asks to drop Tuesdays and cut back hours.
    const asker = team[6]
    const req = set.get(asker.id)!.map((d, k) => (k === 1 ? day(false) : d))
    insert('availability_requests', { user_id: asker.id, store_id: s.id, days: JSON.stringify(req), week_minutes: 24 * 60, note: 'Starting a Tuesday night class in January, and need fewer hours.', status: 'pending', created_at: now - 26 * 3_600_000, decided_by: null, decided_at: null, decision_note: null })
  }
}

// ---- Time off ----
let toId = 1
for (const s of stores) {
  const team = storeTeams.get(s.id)!
  const a = team[5]
  const b = team[0] // the store manager: paid time off is for managers and above
  const c = team[3]
  insert('time_off', { id: toId++, user_id: a.id, store_id: s.id, start_date: addDays(nextWeek, 2), end_date: addDays(nextWeek, 3), type: 'unpaid', note: 'Family trip', status: 'pending', created_by: a.id, created_at: now - 86_400_000, decided_by: null, decided_at: null, decision_note: null })
  insert('time_off', { id: toId++, user_id: b.id, store_id: s.id, start_date: addDays(nextWeek, 9), end_date: addDays(nextWeek, 9), type: 'paid', note: 'Doctor appointment', status: 'pending', created_by: b.id, created_at: now - 3_600_000, decided_by: null, decided_at: null, decision_note: null })
  insert('time_off', { id: toId++, user_id: c.id, store_id: s.id, start_date: addDays(nextWeek, 14), end_date: addDays(nextWeek, 18), type: 'unpaid', note: 'Vacation', status: 'approved', created_by: c.id, created_at: now - 9 * 86_400_000, decided_by: team[0].id, decided_at: now - 8 * 86_400_000, decision_note: null })
}

// ---- History for the manager report: promotions out of Trainee, people who left, manager changes ----
{
  const REASONS = ['quit', 'let_go', 'no_show', 'moved', 'school', 'quit', 'other'] as const
  const change = (userId: number, storeId: number, from: string, to: string, date: string) =>
    insert('role_changes', { user_id: userId, store_id: storeId, from_role: from, to_role: to, date, created_by: null, created_at: now })
  for (const s of stores) {
    const team = storeTeams.get(s.id)!
    // Each store promotes Trainees at its own pace (about 3 to 9 weeks).
    const pace = 21 + ((s.id * 9) % 40)
    team.forEach((p, i) => {
      if (i < 2 || p.role === 'trainee' || !p.hire || p.hire < addDays(today, -730)) return
      change(p.id, s.id, 'trainee', 'barista', addDays(p.hire, pace + ((i * 5) % 15)))
    })
    // People who've left in the last year (more at some stores than others).
    const n = 2 + ((s.id * 7) % 5)
    for (let k = 0; k < n; k++) {
      const hire = addDays(today, -(60 + ((s.id * 31 + k * 47) % 300)))
      const stayed = Math.min(8 + ((s.id * 13 + k * 29) % 200), daysBetween(hire, today) - 1)
      const asTrainee = stayed < pace
      const first = FIRST[(nameSeq * 17 + 5) % FIRST.length]
      const last = LAST[(nameSeq * 13 + Math.floor(nameSeq / LAST.length) * 7 + 11) % LAST.length]
      nameSeq++
      const p = addPerson(
        { first, last, role: asTrainee ? 'trainee' : 'barista', access: 'crew', storeId: s.id, wage: 1150, hire, pin: null },
        { leftDate: addDays(hire, stayed), leftReason: REASONS[(s.id + k) % REASONS.length] },
      )
      if (!asTrainee) change(p.id, s.id, 'trainee', 'barista', addDays(hire, pace))
    }
    // Who managed the store when. Conway changed managers 5 months ago.
    const manager = team[0]
    if (s.id === 2) {
      const since = addDays(today, -152)
      const prev = addPerson({ first: 'Dana', last: 'Whitfield', role: 'manager', access: 'manager', storeId: s.id, wage: 1900, hire: addDays(today, -900), pin: null }, { leftDate: since, leftReason: 'moved' })
      insert('store_managers', { store_id: s.id, user_id: prev.id, start_date: prev.hire, end_date: since })
      insert('store_managers', { store_id: s.id, user_id: manager.id, start_date: since, end_date: null })
    } else insert('store_managers', { store_id: s.id, user_id: manager.id, start_date: manager.hire, end_date: null })
  }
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

// ---- Raise checks (decided Dec 10, 2026): one person at the first store was told to wait twice; the job creates the rest ----
{
  const team = storeTeams.get(1)!
  // Someone at the same role and wage for well over a year, so the earlier checks fall inside it.
  // (hired over 2 years ago, so no promotion is recorded, and last raised 14 months ago).
  const p = team.find((x, i) => i > 0 && x.hire && daysBetween(x.hire, today) > 760) ?? team[1]
  sql.push(`UPDATE users SET last_raise_date = '${addDays(today, -420)}' WHERE id = ${p.id};`)
  const day = 86_400_000
  insert('follow_ups', { user_id: p.id, store_id: 1, kind: 'raise_check', audience: 'manager', note: 'Raises are based on performance: recommend a raise or promotion, or wait and look again later.', due_date: addDays(today, -95), done_at: now - 95 * day, done_by: team[0].id, decision: 'wait', outcome: `Wait until ${fmtDate(addDays(today, -35))}: Needs to learn Hot Bar before a raise.`, created_by: null, created_at: now - 100 * day })
  insert('follow_ups', { user_id: p.id, store_id: 1, kind: 'raise_check', audience: 'manager', note: 'Waited once. Last time: “Needs to learn Hot Bar before a raise.” Look again: recommend a raise or promotion, or wait.', due_date: addDays(today, -35), done_at: now - 34 * day, done_by: team[0].id, decision: 'wait', outcome: `Wait until ${fmtDate(addDays(today, 5))}: Learning Hot Bar; late three times last month.`, created_by: team[0].id, created_at: now - 95 * day })
  insert('follow_ups', { user_id: p.id, store_id: 1, kind: 'raise_check', audience: 'manager', note: 'Waited 2 times in a row. Last time: “Learning Hot Bar; late three times last month.” Look again: recommend a raise or promotion, or wait.', due_date: addDays(today, 5), done_at: null, created_by: team[0].id, created_at: now - 34 * day })
}

// ---- Headquarters: clocked days so far this week, a day added later, notes, and time off ----
{
  const admins = people.filter((p) => p.storeId === HQ_ID)
  const HQ_LAT = 35.842
  const HQ_LON = -90.704
  let n = 0
  const hqPunch = (userId: number, type: 'clock_in' | 'clock_out', at: number, source: 'web' | 'self_entry') =>
    insert('punches', { user_id: userId, store_id: HQ_ID, type, at, break_paid: null, source, device_id: null, deleted_at: null, created_at: at, lat: source === 'web' ? HQ_LAT : null, lon: source === 'web' ? HQ_LON : null })
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(thisWeek, i)).filter((d) => d < today)
  for (const a of admins) {
    for (const d of days) {
      if (weekdayIndex(d) >= 5) continue // most of HQ is off on weekends
      if (a.first === 'Robby' && d === days[0]) continue // Robby took Monday off (below)
      const j = (k: number) => ((a.id * 7 + k * 13 + n++) % 11) - 5
      const self = a.first === 'Larry' && d === days.at(-1)
      hqPunch(a.id, 'clock_in', zonedToUtc(d, 8 * 60 + j(1), TZ), self ? 'self_entry' : 'web')
      hqPunch(a.id, 'clock_out', zonedToUtc(d, 12 * 60 + j(2), TZ), self ? 'self_entry' : 'web')
      hqPunch(a.id, 'clock_in', zonedToUtc(d, 12 * 60 + 45 + j(3), TZ), self ? 'self_entry' : 'web')
      hqPunch(a.id, 'clock_out', zonedToUtc(d, 17 * 60 + j(4), TZ), self ? 'self_entry' : 'web')
    }
  }
  // Someone clocked in this morning and is still working.
  const dustin = admins.find((p) => p.first === 'Dustin')!
  if (now > zonedToUtc(today, 8 * 60, TZ)) hqPunch(dustin.id, 'clock_in', zonedToUtc(today, 8 * 60 + 2, TZ), 'web')
  if (days.length) insert('day_notes', { user_id: dustin.id, date: days.at(-1), note: 'Reviewed Conway labor numbers with Robby. Started the January schedule template.', updated_at: now })
  const robby = admins.find((p) => p.first === 'Robby')!
  const nathan = admins.find((p) => p.first === 'Nathan')!
  const offRow = (u: Person, start: string, end: string, type: 'paid' | 'unpaid', note: string) =>
    insert('time_off', { id: toId++, user_id: u.id, store_id: HQ_ID, start_date: start, end_date: end, type, note, status: 'approved', created_by: u.id, created_at: now - 5 * 86_400_000, decided_by: u.id, decided_at: now - 5 * 86_400_000, decision_note: 'Headquarters: recorded by employee' })
  offRow(robby, thisWeek, thisWeek, 'paid', 'Dentist')
  offRow(nathan, addDays(today, 1), addDays(today, 2), 'paid', 'Family trip')
}

// ---- Store calendar: Christmas Eve special hours, Christmas Day and New Year's Day closed ----
{
  const nathan = people.find((p) => p.first === 'Nathan')!
  const year = today <= `${today.slice(0, 4)}-12-25` ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) + 1
  const holidays = [
    { id: 1, name: 'Christmas Eve', type: 'special', start: `${year}-12-24`, open: 330, close: 840, note: 'Close at 2p. Last drinks at 1:45p.', daysAgo: 3 },
    { id: 2, name: 'Christmas Day', type: 'closed', start: `${year}-12-25`, open: null, close: null, note: null, daysAgo: 3 },
    { id: 3, name: "New Year's Day", type: 'closed', start: `${year + 1}-01-01`, open: null, close: null, note: null, daysAgo: 1 },
  ] as const
  const fmtShort = (m: number) => fmtMinutesOfDay(m, true)
  const dow = (d: string) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekdayIndex(d)]
  const monthDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  let alertId = 1
  for (const h of holidays) {
    const at = now - h.daysAgo * 86_400_000
    insert('store_exceptions', { id: h.id, name: h.name, type: h.type, start_date: h.start, end_date: h.start, open_min: h.open, close_min: h.close, note: h.note, created_by: nathan.id, created_at: at, deleted_by: null, deleted_at: null })
    const what = h.type === 'closed' ? 'store closed all day' : `special hours ${fmtShort(h.open!)}–${fmtShort(h.close!)}`
    const text = `${h.name} (${dow(h.start)}, ${monthDay(h.start)}): ${what}.${h.note ? ` ${h.note}` : ''}`
    for (const st of stores) {
      insert('store_exception_stores', { exception_id: h.id, store_id: st.id })
      // Christmas alerts were acknowledged at odd-numbered stores; New Year's is new everywhere.
      const acked = h.id !== 3 && st.id % 2 === 1
      const manager = storeTeams.get(st.id)![0]
      insert('store_alerts', { id: alertId++, store_id: st.id, kind: h.type, text, related_date: h.start, created_by: nathan.id, created_at: at, acknowledged_by: acked ? manager.id : null, acknowledged_at: acked ? at + 3_600_000 : null })
    }
  }
  // Promo days (docs/promos.md): one this week at every store, one next week with a rush window at the first five stores.
  const notSunday = (d: string) => (weekdayIndex(d) === 6 ? addDays(d, 1) : d)
  const p1 = notSunday(addDays(today, 1))
  const p2 = addDays(mondayOf(today), 10) // next Thursday
  const promos: (PromoInput & { id: number; storeIds: number[]; daysAgo: number })[] = [
    { id: 1, name: 'Peppermint menu launch', details: 'New seasonal menu launches with a social media push. Expect a steady morning rush and lots of first-time orders.', startDate: p1, endDate: p1, rushStartMin: null, rushEndMin: null, extraStaff: null, storeIds: stores.map((st) => st.id), daysAgo: 4 },
    { id: 2, name: 'Double rewards', details: 'Rewards members earn double points both days. The app push goes out at 6:45 AM, so plan for a big breakfast line.', startDate: p2, endDate: addDays(p2, 1), rushStartMin: 7 * 60, rushEndMin: 10 * 60, extraStaff: 2, storeIds: stores.slice(0, 5).map((st) => st.id), daysAgo: 1 },
  ]
  for (const p of promos) {
    const at = now - p.daysAgo * 86_400_000
    insert('promos', { id: p.id, name: p.name, details: p.details, start_date: p.startDate, end_date: p.endDate, rush_start_min: p.rushStartMin, rush_end_min: p.rushEndMin, extra_staff: p.extraStaff, created_by: nathan.id, created_at: at, updated_by: null, updated_at: null, deleted_by: null, deleted_at: null })
    for (const storeId of p.storeIds) {
      insert('promo_stores', { promo_id: p.id, store_id: storeId })
      const acked = p.id === 1 && storeId % 2 === 1
      const manager = storeTeams.get(storeId)![0]
      insert('store_alerts', { id: alertId++, store_id: storeId, kind: 'promo', text: promoAlertText(p), related_date: p.startDate, created_by: nathan.id, created_at: at, acknowledged_by: acked ? manager.id : null, acknowledged_at: acked ? at + 3_600_000 : null })
    }
  }
  // A shift already built on Christmas Eve that runs past the special hours, so the "fix before publishing" flag has something to show.
  const crew1 = storeTeams.get(1)![4]
  const eve = `${year}-12-24`
  if (eve >= today) insert('shifts', { id: 900_001, store_id: 1, user_id: crew1.id, date: eve, starts_at: zonedToUtc(eve, 15 * 60, TZ), ends_at: zonedToUtc(eve, 21 * 60, TZ), segments: JSON.stringify([{ position: 'window', minutes: 360 }]), note: null, created_at: now })
}

// Same role and wage since: the latest of hire, last raise and last promotion (as migration 0010 backfills).
sql.push("UPDATE users SET grade_since = NULLIF(MAX(COALESCE(hire_date, ''), COALESCE(last_raise_date, ''), COALESCE((SELECT MAX(date) FROM role_changes WHERE role_changes.user_id = users.id), '')), '');")
// Auto-schedule is on at Caraway Road (store 1) so it can be tried; other stores start off (docs/auto-schedule.md).
insert('auto_schedule_settings', { store_id: 1, enabled: 1, rules: null, updated_by: null, updated_at: null })

writeFileSync(new URL('./seed.sql', import.meta.url), sql.join('\n') + '\n')
console.log(`seed.sql: ${stores.length} stores, ${people.length} people, ${shifts.length} shifts. Today is ${today}.`)
console.log('Demo PINs: each store team uses 1001 (manager) through 1012 (newest trainee).')
