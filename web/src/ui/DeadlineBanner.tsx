import { Link } from 'wouter'
import { fmtWeek } from '../../../shared/dates'
import { deadlineText, timeLeftText, type Deadline, type DeadlineStatus } from '../../../shared/deadlines'
import { useApi } from '../lib/api'

/**
 * Schedule publishing deadline (docs/schedule-deadlines.md §1), for the Dashboard and Schedule page.
 * Overdue weeks: red. Next due: quiet, or strong (red border) within 48 hours.
 * `currentWeek` hides the "Build it" link when the Schedule page is already on that week.
 * `compact` (Schedule page) puts each notice on one short line to leave room for the grid.
 */
export function DeadlineBanner({ storeId, currentWeek, compact }: { storeId: number; currentWeek?: string; compact?: boolean }) {
  const q = useApi<DeadlineStatus & { standard: string }>(`/schedule/deadlines?storeId=${storeId}`, { refetchInterval: 60_000 })
  const d = q.data
  if (!d || (!d.overdue.length && !d.next)) return null
  const link = (w: Deadline, label: string) =>
    w.week === currentWeek ? null : (
      <Link href={`/schedule?week=${w.week}`} className="shrink-0 font-medium text-accent hover:underline">
        {label}
      </Link>
    )
  if (compact)
    return (
      <div className="mb-3 flex flex-col gap-1.5">
        {d.overdue.map((w) => (
          <div
            key={w.week}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border px-3 py-2 text-[13px]"
            style={{ background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)', borderLeft: '3px solid var(--accent)' }}
            title={d.standard}
          >
            <span>
              <span className="font-medium text-accent">Overdue:</span> week of {fmtWeek(w.week)} was due {deadlineText(w)}.
            </span>
            {link(w, 'Open week')}
          </div>
        ))}
        {d.next && (
          <div
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border bg-surface px-3 py-2 text-[13px]"
            style={d.next.urgent ? { borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)', borderLeft: '3px solid var(--accent)' } : { borderLeft: '3px solid var(--status-warning)' }}
            title={d.standard}
          >
            <span>
              <span className="font-medium">Next due: week of {fmtWeek(d.next.week)}</span>{' '}
              <span className={d.next.urgent ? 'font-medium text-accent' : 'text-muted'}>
                by {deadlineText(d.next)} · {timeLeftText(d.next.msLeft)} left
              </span>
            </span>
            {link(d.next, 'Build it')}
          </div>
        )}
      </div>
    )
  return (
    <div className="mb-4 flex flex-col gap-2">
      {d.overdue.length > 0 && (
        <div className="border p-3 text-[13px]" style={{ background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)', borderLeft: '3px solid var(--accent)' }}>
          <div className="font-medium text-accent">Schedule overdue</div>
          <div className="mt-1 flex flex-col gap-1">
            {d.overdue.map((w) => (
              <div key={w.week} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span>
                  Week of {fmtWeek(w.week)} was due {deadlineText(w)}.
                </span>
                {link(w, 'Open week')}
              </div>
            ))}
          </div>
          <div className="mt-1 text-muted">{d.standard}</div>
        </div>
      )}
      {d.next && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border bg-surface p-3 text-[13px]"
          style={d.next.urgent ? { borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)', borderLeft: '3px solid var(--accent)' } : { borderLeft: '3px solid var(--status-warning)' }}
        >
          <span>
            <span className="font-medium">Next schedule due: week of {fmtWeek(d.next.week)}.</span>{' '}
            <span className={d.next.urgent ? 'font-medium text-accent' : 'text-muted'}>
              Publish by {deadlineText(d.next)} · {timeLeftText(d.next.msLeft)} left.
            </span>
          </span>
          {link(d.next, 'Build it')}
        </div>
      )}
    </div>
  )
}
