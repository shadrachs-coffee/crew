import { useEffect, useId, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { POSITION_BASE, POSITION_LABEL, POSITION_SHORT, POSITIONS, type ShiftPosition } from '../../../shared/constants'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// Theme (DOM attribute is the source of truth, design system §3)
// ---------------------------------------------------------------------------

function subscribeTheme(cb: () => void) {
  const o = new MutationObserver(cb)
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => o.disconnect()
}
export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, () => document.documentElement.getAttribute('data-theme') ?? 'light')
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.setAttribute('data-theme', next)
    try {
      localStorage.setItem('app-theme', next)
    } catch {
      /* private mode */
    }
  }
  return { theme, toggle }
}

export function Logo({ className = 'h-8 w-8' }: { className?: string }) {
  const { theme } = useTheme()
  return <img src={theme === 'dark' ? '/CircleS-DarkMode.svg' : '/CircleS-LightMode.svg'} alt="Shadrach's Coffee" className={className} />
}

// ---------------------------------------------------------------------------
// Icons (18px nav / 16px inline). Simple strokes so they inherit currentColor.
// ---------------------------------------------------------------------------

const ICONS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  calendar: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8 2v4M16 2v4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  plane: 'M3 13h7l3 8h2l-1-8h5a2 2 0 0 0 0-4h-5l1-8h-2l-3 8H3z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z',
  check: 'M20 6 9 17l-5-5',
  x: 'M18 6 6 18M6 6l12 12',
  plus: 'M12 5v14M5 12h14',
  chevronLeft: 'M15 18l-6-6 6-6',
  chevronRight: 'M9 18l6-6-6-6',
  chevronDown: 'M6 9l6 6 6-6',
  alert: 'M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
  trending: 'M23 6l-9.5 9.5-5-5L1 18M17 6h6v6',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42',
  moon: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  copy: 'M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  tablet: 'M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  store: 'M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6',
  delete: 'M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM18 9l-6 6M12 9l6 6',
  menu: 'M3 12h18M3 6h18M3 18h18',
  wand: 'M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
}

export function Icon({ name, className = 'h-4 w-4' }: { name: keyof typeof ICONS | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={ICONS[name] ?? ''} />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Buttons (§11)
// ---------------------------------------------------------------------------

type BtnVariant = 'primary' | 'secondary' | 'ghost'
const BTN_BASE = 'inline-flex shrink-0 items-center justify-center font-semibold transition-[background-color,border-color,color,opacity] duration-150 disabled:pointer-events-none disabled:opacity-45 cursor-pointer'
const BTN_VARIANT: Record<BtnVariant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover active:bg-accent-active shadow-sm border border-transparent',
  secondary: 'bg-surface text-ink border border-line hover:bg-hover active:bg-active shadow-sm',
  ghost: 'text-muted hover:bg-hover hover:text-ink border border-transparent',
}
const BTN_SIZE = { sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg', md: 'h-9.5 px-4 text-sm gap-2 rounded-[10px]', lg: 'h-12 px-5 text-[15px] gap-2 rounded-[10px]' }

export function Button({ variant = 'secondary', size = 'md', icon, loading, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: keyof typeof BTN_SIZE; icon?: string; loading?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || loading} className={cx(BTN_BASE, BTN_VARIANT[variant], BTN_SIZE[size], className)}>
      {icon && <Icon name={icon} className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />}
      {loading ? 'Working…' : children}
    </button>
  )
}

export function IconButton({ icon, label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={cx('inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted transition-[background-color,color] duration-150 hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45', className)}>
      <Icon name={icon} />
    </button>
  )
}

// ---------------------------------------------------------------------------
// Form controls (§11)
// ---------------------------------------------------------------------------

const FIELD = 'rounded-[10px] border border-line bg-surface px-3 text-sm text-ink placeholder:text-faint transition-colors focus:border-[color-mix(in_srgb,var(--accent)_55%,transparent)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-60'

export function Field({ label, hint, error, children }: { label?: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      {label && <span className="text-[13.5px] text-ink">{label}</span>}
      {children}
      {hint && !error && <span className="text-[12px] text-muted">{hint}</span>}
      {error && <span className="text-[12px]" style={{ color: 'var(--status-warning)' }}>{error}</span>}
    </label>
  )
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cx(FIELD, width(className), 'h-9.5', className)} />
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...rest} className={cx(FIELD, 'w-full resize-y py-2.5 leading-relaxed', className)} />
}

// Width defaults to full unless the caller sets one (avoids same-property class conflicts, design system §8).
const width = (c?: string) => (c && /(^|\s)(w-|min-w-)/.test(c) ? '' : 'w-full')
const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={cx(FIELD, width(className), 'h-9.5 cursor-pointer appearance-none pr-9', className)} style={{ backgroundImage: CHEVRON, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center', backgroundSize: '16px' }}>
      {children}
    </select>
  )
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[13.5px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 cursor-pointer rounded-[5px] accent-[var(--accent)]" />
      {label}
    </label>
  )
}

/** Segmented control for small option sets (tabs, filters). */
export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-[10px] border border-line bg-sunken p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx('h-8 cursor-pointer rounded-lg px-3 text-[13px] font-medium transition-[background-color,color] duration-150', value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Status pill (§11)
// ---------------------------------------------------------------------------

export type Status = 'neutral' | 'info' | 'warning' | 'pending' | 'success' | 'success-alt' | 'inert' | 'accent'

export function Pill({ status = 'neutral', children, size = 'sm', dot = true }: { status?: Status; children: ReactNode; size?: 'sm' | 'md'; dot?: boolean }) {
  const color = status === 'accent' ? 'var(--accent)' : `var(--status-${status})`
  return (
    <span
      className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-medium', size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs')}
      style={{ color, background: `color-mix(in srgb, ${color} calc(var(--status-tint) * 100%), transparent)` }}
    >
      {dot && <span className={cx('rounded-full', size === 'sm' ? 'h-1.5 w-1.5' : 'h-2 w-2')} style={{ background: color }} />}
      {children}
    </span>
  )
}

export function CountBadge({ n }: { n: number }) {
  if (!n) return null
  return <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11.5px] font-medium tabular-nums text-accent-fg">{n}</span>
}

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

/** Left/Right positions share their base position's color (Left Window = Window). */
const baseOf = (p: string) => POSITION_BASE[p as ShiftPosition] ?? p

export function posColor(p: string) {
  return `var(--pos-${baseOf(p).replace('_', '-')})`
}

export function PositionSwatch({ position, className = 'h-2.5 w-2.5 rounded-[3px]' }: { position: string; className?: string }) {
  return <span className={cx('inline-block shrink-0', className, `pos-${baseOf(position)}-fill`)} style={{ background: posColor(position) }} />
}

/** A thin bar split by segment length: one color for a regular shift, several for a hybrid. */
export function SegmentBar({ segments, className = 'h-1.5' }: { segments: { position: string; minutes: number }[]; className?: string }) {
  const total = segments.reduce((a, s) => a + s.minutes, 0) || 1
  return (
    <div className={cx('flex w-full gap-px overflow-hidden rounded-full', className)}>
      {segments.map((s, i) => (
        <span key={i} className={cx('h-full', `pos-${baseOf(s.position)}-fill`)} style={{ width: `${(s.minutes / total) * 100}%`, background: posColor(s.position) }} title={`${POSITION_LABEL[s.position as ShiftPosition] ?? s.position} ${Math.round(s.minutes / 6) / 10}h`} />
      ))}
    </div>
  )
}

/** Key for position colors. `positions` defaults to the five base positions. */
export function PositionLegend({ positions = POSITIONS }: { positions?: readonly ShiftPosition[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted">
      {positions.map((p) => (
        <span key={p} className="inline-flex items-center gap-1.5">
          <PositionSwatch position={p} />
          {POSITION_LABEL[p]} <span className="text-faint">{POSITION_SHORT[p]}</span>
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-flex w-5">
          <SegmentBar segments={[{ position: 'window', minutes: 1 }, { position: 'hot_bar', minutes: 1 }]} className="h-2.5" />
        </span>
        Split bar = hybrid shift
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Layout pieces
// ---------------------------------------------------------------------------

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] md:text-[26px]">{title}</h1>
        {subtitle && <div className="mt-1 text-[13px] text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-xl border border-line bg-surface', className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('text-[11px] font-medium uppercase tracking-wide text-faint', className)}>{children}</div>
}

export function Stat({ label, value, sub, onClick, attention }: { label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void; attention?: boolean }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      className={cx('flex flex-col items-start gap-1 rounded-xl border bg-surface p-4 text-left transition-colors', onClick && 'cursor-pointer hover:shadow-sm')}
      style={attention ? { background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' } : undefined}
    >
      <Eyebrow>{label}</Eyebrow>
      <div className="text-[26px] font-semibold tabular-nums tracking-[-0.025em]">{value}</div>
      {sub && <div className="text-[12px] text-muted">{sub}</div>}
    </Tag>
  )
}

export function Row({ stripe, title, meta, children, actions, attention, onClick }: { stripe?: string; title: ReactNode; meta?: ReactNode; children?: ReactNode; actions?: ReactNode; attention?: boolean; onClick?: () => void }) {
  return (
    <div
      className="group relative flex items-stretch overflow-hidden rounded-xl border bg-surface transition-colors"
      style={attention ? { background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' } : undefined}
    >
      {stripe && <span className="w-[3px] shrink-0" style={{ background: stripe }} />}
      <div className={cx('flex min-w-0 flex-1 flex-col gap-0.5 px-3.5 py-3', onClick && 'cursor-pointer')} onClick={onClick}>
        <div className="flex min-w-0 items-center gap-2">
          <div className="truncate text-[14.5px] font-medium tracking-[-0.01em]">{title}</div>
        </div>
        {meta && <div className="truncate text-[12.5px] text-muted">{meta}</div>}
        {children}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5 pr-3">{actions}</div>}
    </div>
  )
}

export function Empty({ title, children, icon = 'check' }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-sunken text-muted">
        <Icon name={icon} />
      </span>
      <div className="text-[14.5px] font-medium">{title}</div>
      {children && <div className="max-w-sm text-[12.5px] text-muted">{children}</div>}
    </div>
  )
}

export function Loading() {
  return <div className="animate-fade-in py-16 text-center text-[13px] text-faint">Loading…</div>
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <div className="rounded-[10px] px-3 py-2 text-[13px]" style={{ color: 'var(--status-warning)', background: 'color-mix(in srgb, var(--status-warning) calc(var(--status-tint) * 100%), transparent)' }}>
      {error instanceof Error ? error.message : String(error)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modal (bottom sheet on mobile) — §11
// ---------------------------------------------------------------------------

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const t = setTimeout(() => (ref.current?.querySelector('input,select,textarea,button:not([data-close])') as HTMLElement | null)?.focus(), 30)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
      clearTimeout(t)
    }
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-start sm:pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cx('animate-scale-in flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-bg shadow-lg sm:rounded-2xl', wide ? 'sm:max-w-2xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="text-[17px] font-semibold tracking-[-0.015em]">
            {title}
          </h2>
          <IconButton icon="x" label="Close" onClick={onClose} data-close />
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function useToggle(initial = false) {
  const [v, set] = useState(initial)
  return [v, () => set(true), () => set(false)] as const
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

let pushToast: ((m: string) => void) | null = null
export function toast(m: string) {
  pushToast?.(m)
}
export function Toaster() {
  const [items, setItems] = useState<{ id: number; m: string }[]>([])
  useEffect(() => {
    pushToast = (m) => {
      const id = Math.random()
      setItems((x) => [...x, { id, m }])
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3500)
    }
    return () => {
      pushToast = null
    }
  }, [])
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {items.map((i) => (
        <div key={i.id} className="animate-scale-in rounded-[10px] bg-ink px-4 py-2.5 text-[13px] font-medium text-bg shadow-md">
          {i.m}
        </div>
      ))}
    </div>,
    document.body,
  )
}
