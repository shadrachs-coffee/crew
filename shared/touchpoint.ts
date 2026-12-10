// Touchpoint POS: Timecard Audit Log parsing (docs/touchpoint-import.md). Pure, so it's tested in test/.
// Times in the file are the store's local wall-clock time; the API converts them to UTC.
import type { Role } from './constants'
import { daysBetween, fmtDate, fmtMinutesOfDay } from './dates'

/** Touchpoint "Role ID" → Crew role. Edit when Touchpoint adds role names. */
export const TOUCHPOINT_ROLE: Record<string, Role> = {
  'training mode': 'trainee',
  trainee: 'trainee',
  barista: 'barista',
  animal: 'animal',
  'shift leader': 'shift_leader',
  'assistant manager': 'assistant_manager',
  manager: 'manager',
}

export const TIMECARD_COLUMNS = ['employee name', 'action', 'role id', 'shift id', 'action time', 'shift start', 'shift end'] as const

interface LocalTime {
  date: string // YYYY-MM-DD
  min: number // minutes after midnight (seconds dropped)
  ts: number // sortable value (not a real UTC time)
}

/** "11/23/2026 5:32:10 AM" → local date and minutes. */
export function parseTouchpointTime(v: string | undefined): LocalTime | null {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(String(v ?? ''))
  if (!m) return null
  let h = Number(m[4])
  const ap = (m[7] ?? '').toUpperCase()
  if (ap === 'PM' && h < 12) h += 12
  if (ap === 'AM' && h === 12) h = 0
  const date = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  const min = h * 60 + Number(m[5])
  return { date, min, ts: Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), h, Number(m[5]), Number(m[6] ?? 0)) }
}

/** "Moore, Ethan" → "Ethan Moore". */
export function touchpointName(v: string | undefined): string {
  const parts = String(v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
  return (parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(' ')).replace(/\s+/g, ' ')
}

export const normalizeName = (n: string) => n.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()

export interface TimecardShift {
  shiftId: string
  name: string // "First Last"
  role: Role
  date: string // business date (the day the shift started)
  inMin: number
  outDate: string | null // null when there's no usable clock-out (missed)
  outMin: number | null
  minutes: number // time on the clock; 0 when the clock-out is missing
  missedOut: boolean
}

export type TimecardFlagKind = 'missed_out' | 'retro' | 'edit'
export interface TimecardFlag {
  kind: TimecardFlagKind
  name: string
  date: string
  text: string
}

export interface TimecardAnalysis {
  shifts: TimecardShift[]
  open: { shiftId: string; name: string; role: Role; date: string; inMin: number }[] // clocked in, no clock-out yet
  flags: TimecardFlag[]
  people: { name: string; role: Role; shifts: number; minutes: number }[]
  duplicates: number // shifts under 15 minutes, ignored
  from: string
  to: string
}

const t = (m: number) => fmtMinutesOfDay(m)
const day = (d: string) => fmtDate(d, true)

export function isTimecardAuditLog(header: string[]): boolean {
  const h = header.map((x) => x.trim().toLowerCase())
  return h.includes('action') && h.includes('shift start') && h.includes('shift end')
}

/**
 * Reads a Timecard Audit Log. Rows are grouped by Shift ID; the last "clock out" or "edit shift"
 * row sets the shift's final times. Returns an error message instead when the file can't be used.
 */
export function analyzeTimecards(rows: string[][]): TimecardAnalysis | { error: string } {
  if (!rows.length || !isTimecardAuditLog(rows[0])) return { error: "This doesn't look like a Touchpoint Timecard Audit Log (it needs Action, Shift Start and Shift End columns)." }
  const h = rows[0].map((x) => x.trim().toLowerCase())
  const ix = Object.fromEntries(TIMECARD_COLUMNS.map((k) => [k, h.indexOf(k)])) as Record<(typeof TIMECARD_COLUMNS)[number], number>
  const missing = TIMECARD_COLUMNS.filter((k) => ix[k] < 0)
  if (missing.length) return { error: `This Timecard Audit Log is missing columns: ${missing.join(', ')}.` }

  interface Rec {
    sid: string
    name: string
    role: Role
    act: string
    at: LocalTime
    st: LocalTime | null
    en: LocalTime | null
  }
  const bySid = new Map<string, Rec[]>()
  const clockIns = new Map<string, Rec>()
  rows.slice(1).forEach((r, i) => {
    const at = parseTouchpointTime(r[ix['action time']])
    if (!at) return
    const act = (r[ix.action] ?? '').trim().toLowerCase()
    const rec: Rec = {
      sid: (r[ix['shift id']] ?? '').trim() || `row-${i}`,
      name: touchpointName(r[ix['employee name']]),
      role: TOUCHPOINT_ROLE[(r[ix['role id']] ?? '').trim().toLowerCase()] ?? 'barista',
      act,
      at,
      st: parseTouchpointTime(r[ix['shift start']]),
      en: parseTouchpointTime(r[ix['shift end']]),
    }
    if (act === 'clock in') {
      clockIns.set(rec.sid, rec)
      return
    }
    if ((act !== 'clock out' && act !== 'edit shift') || !rec.st || !rec.en) return
    bySid.set(rec.sid, [...(bySid.get(rec.sid) ?? []), rec])
  })

  const shifts: TimecardShift[] = []
  const flags: TimecardFlag[] = []
  let duplicates = 0
  for (const list of bySid.values()) {
    list.sort((a, b) => a.at.ts - b.at.ts)
    const f = list[list.length - 1]
    const st = f.st!
    const en = f.en!
    const minutes = Math.round((en.ts - st.ts) / 60_000)
    if (minutes < 15) {
      duplicates++
      continue
    }
    const missedOut = en.date !== st.date || minutes > 16 * 60
    shifts.push({ shiftId: f.sid, name: f.name, role: f.role, date: st.date, inMin: st.min, outDate: missedOut ? null : en.date, outMin: missedOut ? null : en.min, minutes: missedOut ? 0 : minutes, missedOut })
    if (missedOut)
      flags.push({
        kind: 'missed_out',
        name: f.name,
        date: st.date,
        text: `${f.name} clocked in ${day(st.date)} at ${t(st.min)} and wasn't clocked out until ${day(en.date)} ${t(en.min)} (${Math.round(minutes / 60)} hrs). Likely a missed clock-out; fix the time before payroll.`,
      })
    const out = list.find((x) => x.act === 'clock out')
    if (out && out.en && out.at.ts - out.en.ts > 3_600_000)
      flags.push({ kind: 'retro', name: f.name, date: st.date, text: `${f.name}'s ${day(st.date)} shift (${t(st.min)}–${missedOut ? '?' : t(en.min)}) was entered after the fact on ${day(out.at.date)}.` })
    for (const e of list.filter((x) => x.act === 'edit shift'))
      flags.push({ kind: 'edit', name: f.name, date: st.date, text: `${f.name}'s ${day(e.st!.date)} shift was edited on ${day(e.at.date)} to ${t(e.st!.min)}–${t(e.en!.min)}.` })
  }
  const open = [...clockIns.values()].filter((r) => !bySid.has(r.sid)).map((r) => ({ shiftId: r.sid, name: r.name, role: r.role, date: r.at.date, inMin: r.at.min }))
  if (!shifts.length && !open.length) return { error: 'No shifts found in this Timecard Audit Log.' }

  const people = new Map<string, { name: string; role: Role; shifts: number; minutes: number }>()
  for (const s of [...shifts, ...open.map((o) => ({ ...o, minutes: 0 }))]) {
    const p = people.get(s.name) ?? { name: s.name, role: s.role, shifts: 0, minutes: 0 }
    p.shifts++
    p.minutes += s.minutes
    people.set(s.name, p)
  }
  const order: Record<TimecardFlagKind, number> = { missed_out: 0, retro: 1, edit: 2 }
  flags.sort((a, b) => order[a.kind] - order[b.kind] || a.date.localeCompare(b.date))
  const dates = [...shifts.map((s) => s.date), ...open.map((o) => o.date)].sort()
  return { shifts: shifts.sort((a, b) => a.date.localeCompare(b.date) || a.inMin - b.inMin), open, flags, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)), duplicates, from: dates[0], to: dates[dates.length - 1] }
}

/** Touchpoint allows 7 days per pull; anything longer is probably the wrong file or store. */
export const MAX_IMPORT_DAYS = 31
export function importRangeProblem(a: TimecardAnalysis): string | null {
  return daysBetween(a.from, a.to) > MAX_IMPORT_DAYS ? `This file covers ${a.from} to ${a.to}. Import at most ${MAX_IMPORT_DAYS} days at a time.` : null
}
