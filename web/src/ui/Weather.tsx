import type { DayForecast, Forecast, Sky } from '../../../shared/weather'
import { useApi } from '../lib/api'
import { cx } from './kit'

/** A store's forecast by date. Empty while loading or when weather isn't available. */
export function useForecast(storeId: number | null | undefined): Map<string, DayForecast> {
  const q = useApi<Forecast>(storeId ? `/weather?storeId=${storeId}` : null, { staleTime: 30 * 60_000, retry: false, refetchOnWindowFocus: false })
  return new Map((q.data?.days ?? []).map((d) => [d.date, d]))
}

const SUN = '#E8A317'
const CLOUD = '#9a9a9a'

function Sun({ cx: x, cy: y, r, rays }: { cx: number; cy: number; r: number; rays?: boolean }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={SUN} />
      {rays && (
        <g stroke={SUN} strokeWidth={2} strokeLinecap="round">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
            const t = (a * Math.PI) / 180
            return <line key={a} x1={x + 10 * Math.cos(t)} y1={y + 10 * Math.sin(t)} x2={x + 13 * Math.cos(t)} y2={y + 13 * Math.sin(t)} />
          })}
        </g>
      )}
    </>
  )
}
const Cloud = () => <path d="M9 25h15a5.5 5.5 0 0 0 0-11 7.5 7.5 0 0 0-14-1.5A6 6 0 0 0 9 25z" fill={CLOUD} />

export function WeatherIcon({ sky, label, className }: { sky: Sky; label: string; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" role="img" aria-label={label} className={cx('shrink-0', className)}>
      {sky === 'sunny' && <Sun cx={16} cy={16} r={7} rays />}
      {sky === 'partly' && (
        <>
          <Sun cx={20} cy={11} r={6} />
          <Cloud />
        </>
      )}
      {(sky === 'cloudy' || sky === 'fog') && <Cloud />}
      {sky === 'fog' && (
        <g stroke={CLOUD} strokeWidth={2} strokeLinecap="round">
          <line x1="7" y1="28" x2="25" y2="28" />
          <line x1="10" y1="31" x2="22" y2="31" />
        </g>
      )}
      {(sky === 'rain' || sky === 'storm') && (
        <>
          <Cloud />
          <g stroke="#3b7dd8" strokeWidth={2} strokeLinecap="round">
            <line x1="12" y1="27" x2="10" y2="31" />
            <line x1="22" y1="27" x2="20" y2="31" />
          </g>
          {sky === 'storm' ? <path d="M17 25l-3 4h3l-2 3" fill="none" stroke={SUN} strokeWidth={1.8} strokeLinejoin="round" /> : <line x1="17" y1="27" x2="15" y2="31" stroke="#3b7dd8" strokeWidth={2} strokeLinecap="round" />}
        </>
      )}
      {sky === 'snow' && (
        <>
          <Cloud />
          <g fill="#6aa6e8">
            <circle cx="11" cy="29" r="1.6" />
            <circle cx="17" cy="30" r="1.6" />
            <circle cx="23" cy="29" r="1.6" />
          </g>
        </>
      )}
    </svg>
  )
}

const temps = (d: DayForecast) => [d.high, d.low].filter((t) => t != null).map((t) => `${t}°`).join(' / ')
const details = (d: DayForecast) =>
  [d.summary, d.precipChance ? `${d.precipChance}% chance of precip` : null, d.windMph ? `wind ${d.windMph} mph` : null].filter(Boolean).join(' · ')

/** One-line weather for tight spaces (schedule column headers). */
export function WeatherCompact({ day, className }: { day: DayForecast; className?: string }) {
  return (
    <div className={cx('flex items-center gap-1 text-[12px] tabular-nums text-muted', className)} title={details(day)}>
      <WeatherIcon sky={day.sky} label={day.summary} className="h-4 w-4" />
      <span>{[day.high, day.low].filter((t) => t != null).map((t) => `${t}°`).join('/')}</span>
      {(day.precipChance ?? 0) >= 30 && <span className="text-faint">{day.precipChance}%</span>}
    </div>
  )
}

/** Weather with its description, for day cards. */
export function WeatherLine({ day, className }: { day: DayForecast; className?: string }) {
  return (
    <div className={cx('flex items-center gap-2', className)}>
      <WeatherIcon sky={day.sky} label={day.summary} className="h-7 w-7" />
      <div className="min-w-0 leading-tight">
        <div className="text-[13.5px] font-medium tabular-nums">{temps(day)}</div>
        <div className="text-[12px] text-muted">{details(day)}</div>
      </div>
    </div>
  )
}
