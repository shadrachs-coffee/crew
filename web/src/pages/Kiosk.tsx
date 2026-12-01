import { useEffect, useRef, useState } from 'react'
import type { PunchType } from '../../../shared/constants'
import { api, ApiError, useApi } from '../lib/api'
import { cx, Icon, Logo } from '../ui/kit'

interface KioskInfo {
  registered: boolean
  store?: { id: number; name: string; timezone: string }
  deviceName?: string
}
interface Lookup {
  firstName: string
  state: 'out' | 'in' | 'break'
  actions: PunchType[]
  since: number | null
  shift: { start: string; end: string } | null
}

const ACTION_TEXT: Record<PunchType, string> = {
  clock_in: 'Clock in',
  break_start: 'Start break',
  break_end: 'End break',
  clock_out: 'Clock out',
}

function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** Locked clock-in screen for the shared store tablet. Big targets for quick taps (design system §8). */
export function KioskPage() {
  const info = useApi<KioskInfo>('/kiosk', { refetchInterval: 5 * 60_000 })
  const now = useNow()
  const [pin, setPin] = useState('')
  const [person, setPerson] = useState<Lookup | null>(null)
  const [done, setDone] = useState<{ label: string; firstName: string; time: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined)

  const reset = () => {
    setPin('')
    setPerson(null)
    setDone(null)
    setError(null)
  }
  // Clear the screen after a bit so the next person never sees someone else's state.
  useEffect(() => {
    clearTimeout(idle.current)
    if (pin || person || done || error) idle.current = setTimeout(reset, done ? 4000 : 20_000)
    return () => clearTimeout(idle.current)
  }, [pin, person, done, error])

  const lookup = async (p = pin) => {
    if (p.length < 4) return
    setBusy(true)
    setError(null)
    try {
      setPerson(await api<Lookup>('/kiosk/lookup', { body: { pin: p } }))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.')
      setPin('')
    } finally {
      setBusy(false)
    }
  }
  const punch = async (action: PunchType) => {
    setBusy(true)
    try {
      const r = await api<{ label: string; firstName: string; time: string }>('/kiosk/punch', { body: { pin, action } })
      setDone(r)
      setPerson(null)
      setPin('')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.')
      setPerson(null)
      setPin('')
    } finally {
      setBusy(false)
    }
  }
  const press = (k: string) => {
    setError(null)
    if (k === 'del') return setPin((p) => p.slice(0, -1))
    if (k === 'go') return lookup()
    setPin((p) => (p.length < 6 ? p + k : p))
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (person || done) return
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('del')
      else if (e.key === 'Enter') press('go')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (info.isLoading) return <div className="flex min-h-dvh items-center justify-center text-muted">Loading…</div>
  if (!info.data?.registered || !info.data.store) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-5 px-6 text-center">
        <Logo className="h-16 w-16" />
        <div>
          <div className="text-[26px] font-semibold tracking-[-0.025em]">This tablet isn’t set up yet</div>
          <p className="mx-auto mt-2 max-w-md text-[14.5px] text-muted">A store manager or admin signs in on this tablet, goes to Store settings → Time clock tablets, and registers it to the store. After that, this screen only shows clock-in.</p>
        </div>
        <a href="/login" className="inline-flex h-12 items-center rounded-[10px] bg-accent px-6 text-[15px] font-semibold text-accent-fg hover:bg-accent-hover">
          Manager sign-in
        </a>
      </div>
    )
  }
  const tz = info.data.store.timezone
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(now)
  const date = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' }).format(now)

  return (
    <div className="flex min-h-dvh select-none flex-col bg-bg">
      <header className="flex items-center gap-3 border-b border-line bg-surface px-6 py-4">
        <Logo className="h-10 w-10" />
        <div className="min-w-0 flex-1">
          <div className="text-[17px] font-semibold tracking-[-0.015em]">{info.data.store.name}</div>
          <div className="text-[13px] text-muted">Time clock</div>
        </div>
        <div className="text-right">
          <div className="text-[28px] font-semibold tabular-nums tracking-[-0.03em]">{time}</div>
          <div className="text-[13px] text-muted">{date}</div>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-6">
        {done ? (
          <div className="animate-scale-in flex flex-col items-center gap-4 text-center">
            <span className="flex h-20 w-20 items-center justify-center rounded-full" style={{ background: 'color-mix(in srgb, var(--status-success) calc(var(--status-tint) * 100%), transparent)', color: 'var(--status-success)' }}>
              <Icon name="check" className="h-10 w-10" />
            </span>
            <div className="text-[32px] font-semibold tracking-[-0.025em]">
              {done.label}, {done.firstName}
            </div>
            <div className="text-[22px] tabular-nums text-muted">{done.time}</div>
          </div>
        ) : person ? (
          <div className="animate-scale-in flex w-full max-w-md flex-col items-center gap-6 text-center">
            <div>
              <div className="text-[32px] font-semibold tracking-[-0.025em]">Hi, {person.firstName}</div>
              <div className="mt-1 text-[15px] text-muted">
                {person.state === 'out' ? 'You’re clocked out.' : person.state === 'break' ? 'You’re on break.' : 'You’re clocked in.'}
                {person.shift && ` Today’s shift: ${person.shift.start} – ${person.shift.end}.`}
              </div>
            </div>
            <div className="flex w-full flex-col gap-3">
              {person.actions.map((a, i) => (
                <button
                  key={a}
                  type="button"
                  disabled={busy}
                  onClick={() => punch(a)}
                  className={cx(
                    'h-16 w-full cursor-pointer rounded-2xl text-[20px] font-semibold transition-[background-color,opacity] duration-150 disabled:opacity-45',
                    i === 0 ? 'bg-accent text-accent-fg shadow-sm hover:bg-accent-hover active:bg-accent-active' : 'border border-line bg-surface text-ink shadow-sm hover:bg-hover active:bg-active',
                  )}
                >
                  {ACTION_TEXT[a]}
                </button>
              ))}
              <button type="button" onClick={reset} className="h-12 cursor-pointer rounded-2xl text-[16px] font-medium text-muted hover:bg-hover hover:text-ink">
                Not you? Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex w-full max-w-sm flex-col items-center gap-6">
            <div className="text-center">
              <div className="text-[22px] font-semibold tracking-[-0.025em]">Enter your PIN</div>
              <div className={cx('mt-1 h-5 text-[14px]', error ? 'font-medium text-accent' : 'text-muted')}>{error ?? 'Clock in, take a break, or clock out'}</div>
            </div>
            <div className="flex h-6 items-center gap-3">
              {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                <span key={i} className={cx('h-4 w-4 rounded-full border-2 transition-colors', i < pin.length ? 'border-ink bg-ink' : 'border-line-strong')} />
              ))}
            </div>
            <div className="grid w-full grid-cols-3 gap-3">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'go'].map((k) => (
                <button
                  key={k}
                  type="button"
                  disabled={busy || (k === 'go' && pin.length < 4)}
                  onClick={() => press(k)}
                  aria-label={k === 'del' ? 'Delete' : k === 'go' ? 'Enter' : k}
                  className={cx(
                    'flex h-[72px] cursor-pointer items-center justify-center rounded-2xl text-[28px] font-medium tabular-nums transition-[background-color,opacity] duration-150 disabled:opacity-45',
                    k === 'go' ? 'bg-accent text-[18px] font-semibold text-accent-fg hover:bg-accent-hover active:bg-accent-active' : 'border border-line bg-surface hover:bg-hover active:bg-active',
                  )}
                >
                  {k === 'del' ? <Icon name="delete" className="h-7 w-7" /> : k === 'go' ? 'Enter' : k}
                </button>
              ))}
            </div>
          </div>
        )}
      </main>
      <footer className="px-6 pb-4 text-center text-[12px] text-faint">
        {info.data.deviceName} · <a href="/" className="hover:text-muted">Manager</a>
      </footer>
    </div>
  )
}
