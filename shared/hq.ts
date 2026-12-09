// Headquarters time clock: people clock in and out from their own devices, as many times a day as they need.
// Shared by the API and the UI. Tested in test/hq.test.ts.
import { addDays } from './dates'

/** HQ uses all seven days. */
export const HQ_DAYS = 7

export interface HqPunchLike {
  id: number
  type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end'
  at: number
  source: string
  lat?: number | null
  lon?: number | null
}

export interface HqSession<P extends HqPunchLike = HqPunchLike> {
  in: P
  out: P | null // null while still clocked in (or if they never clocked out)
  minutes: number // up to now for an open session
  selfEntered: boolean // added afterwards instead of clocked live
}

/** Pairs each clock-in with the next clock-out. Breaks aren't used at HQ; stray clock-outs come back as orphans. */
export function hqSessions<P extends HqPunchLike>(punches: P[], now: number): { sessions: HqSession<P>[]; orphans: P[] } {
  const sessions: HqSession<P>[] = []
  const orphans: P[] = []
  let open: P | null = null
  for (const p of [...punches].sort((a, b) => a.at - b.at || a.id - b.id)) {
    if (p.type === 'clock_in') {
      if (open) sessions.push(make(open, null, now))
      open = p
    } else if (p.type === 'clock_out') {
      if (open) {
        sessions.push(make(open, p, now))
        open = null
      } else orphans.push(p)
    }
  }
  if (open) sessions.push(make(open, null, now))
  return { sessions, orphans }
}

function make<P extends HqPunchLike>(i: P, o: P | null, now: number): HqSession<P> {
  const end = o?.at ?? Math.max(now, i.at)
  return { in: i, out: o, minutes: Math.max(0, Math.round((end - i.at) / 60_000)), selfEntered: i.source === 'self_entry' || o?.source === 'self_entry' }
}

/** True if [from, to) overlaps any session (an open session runs until `now`). */
export function overlapsSession(sessions: HqSession[], from: number, to: number, now: number): boolean {
  return sessions.some((s) => from < (s.out?.at ?? now) && s.in.at < to)
}

/** A heads-up for the person themselves as they approach overtime. */
export function overtimeNotice(workedMinutes: number, thresholdMinutes: number, warnWithinMinutes = 4 * 60): '' | 'near' | 'over' {
  if (workedMinutes >= thresholdMinutes) return 'over'
  if (workedMinutes >= thresholdMinutes - warnWithinMinutes) return 'near'
  return ''
}

/** The day someone is back after time off ending on `endDate` (HQ works every day). */
export function backOn(endDate: string): string {
  return addDays(endDate, 1)
}

/** Rounds a coordinate to ~100 m so punches record roughly where, not exactly where. */
export function roundCoord(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 180 ? Math.round(v * 1000) / 1000 : null
}
