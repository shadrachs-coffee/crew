import { useState } from 'react'
import { addDays, mondayOf } from '../../../shared/dates'

export const toTimeInput = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export const fromTimeInput = (s: string) => {
  const [h, m] = s.split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN
}

export function localToday(): string {
  // Stores are all America/Chicago today; the server is the source of truth for anything that matters.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
}

/** Selected week, kept in the URL (?week=) so links and refreshes keep it. */
export function useWeekParam(): [string, (w: string) => void] {
  const [week, setWeek] = useState(() => {
    const w = new URL(window.location.href).searchParams.get('week')
    return w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? mondayOf(w) : mondayOf(localToday())
  })
  const set = (next: string) => {
    const u = new URL(window.location.href)
    u.searchParams.set('week', next)
    window.history.replaceState(null, '', u)
    setWeek(next)
  }
  return [week, set]
}

export const prevWeek = (w: string) => addDays(w, -7)
export const nextWeek = (w: string) => addDays(w, 7)

export function downloadUrl(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.click()
}
