import { useState } from 'react'
import { Link } from 'wouter'
import { addDays, fmtDate, fmtDuration, fmtMinutesOfDay } from '../../../shared/dates'
import { useApi } from '../lib/api'
import { localToday } from '../lib/util'
import { Button, cx, Empty, IconButton, Loading, PageHeader, Pill, Stat, type Status } from '../ui/kit'

interface PayPeriod {
  payday: string
  start: string
  end: string
  weeks: string[]
  deadlineDate: string
  deadlineMinutes: number
}
interface PersonLine {
  userId: number
  name: string
  weeks: { weekStart: string; workedMinutes: number; adminMinutes: number; adminWaitingMinutes: number; overtimeMinutes: number; approved: boolean; needsFix: boolean }[]
  adminMinutes: number
  adminWaitingMinutes: number
  totalMinutes: number
  overtimeMinutes: number
  wageCents: number | null
  estimatedPayCents: number | null
}
interface Loc {
  storeId: number
  name: string
  kind: 'store' | 'hq'
  managers: string[]
  regionals: string[]
  finalized: boolean
  finalizedAt: number | null
  peopleCount: number
  unapproved: number
  needsFix: number
  late: boolean
  lateLoggedAt: number | null
  totalMinutes: number
  overtimeMinutes: number
  estimatedPayCents: number
  people: PersonLine[]
}
export interface PayReport {
  period: PayPeriod
  deadlineAt: number
  current: string
  next: string
  allLocations: boolean
  locations: Loc[]
}



const money = (c: number | null) => (c == null ? '—' : '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

export const dueText = (p: PayPeriod) => `${fmtDate(p.deadlineDate, true)} at ${fmtMinutesOfDay(p.deadlineMinutes)}`
export const rangeText = (p: PayPeriod) => `${fmtDate(p.start)} – ${fmtDate(p.end)}`

export function locationState(l: Loc): { label: string; status: Status } {
  if (l.finalized) return l.late ? { label: 'Finalized late', status: 'warning' } : { label: 'Finalized', status: 'success' }
  return l.late ? { label: 'Late', status: 'accent' } : { label: 'Open', status: 'pending' }
}

function openText(l: Loc) {
  const parts = []
  if (l.kind !== 'hq' && l.unapproved) parts.push(`${l.unapproved} unapproved week${l.unapproved === 1 ? '' : 's'}`)
  if (l.needsFix) parts.push(`${l.needsFix} missing clock-out${l.needsFix === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

/** All locations' timesheets for a pay period. Corey (accountant) and admins see every location and can export; regionals see theirs. */
export function PayrollReportPage() {
  const [payday, setPayday] = useState<string>('')
  const q = useApi<PayReport>(`/pay-periods/report${payday ? `?payday=${payday}` : ''}`)
  const [open, setOpen] = useState<number | null>(null)
  const d = q.data
  if (q.isLoading || !d) return <Loading />
  const p = d.period
  const pastDue = Date.now() >= d.deadlineAt
  const late = d.locations.filter((l) => l.late && !l.finalized)
  const done = d.locations.filter((l) => l.finalized)
  const total = d.locations.reduce((a, l) => a + l.totalMinutes, 0)
  const ot = d.locations.reduce((a, l) => a + l.overtimeMinutes, 0)

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Payroll report"
        subtitle={`Payday ${fmtDate(p.payday, true)} · work ${rangeText(p)} · due ${dueText(p)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <IconButton icon="chevronLeft" label="Previous pay period" onClick={() => setPayday(addDays(p.payday, -14))} />
              <Button size="sm" onClick={() => setPayday(d.current)} disabled={p.payday === d.current}>
                Current
              </Button>
              <IconButton icon="chevronRight" label="Next pay period" onClick={() => setPayday(addDays(p.payday, 14))} disabled={p.payday >= d.next} />
            </div>
            {d.allLocations && (
              <a className="inline-flex" href={`/api/pay-periods/report.csv?payday=${p.payday}`}>
                <Button variant="primary" icon="download">
                  Export all locations
                </Button>
              </a>
            )}
          </div>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Finalized" value={`${done.length} of ${d.locations.length}`} sub={pastDue ? 'Deadline passed' : `Due ${dueText(p)}`} />
        <Stat label={pastDue ? 'Late' : 'Still open'} value={pastDue ? d.locations.filter((l) => l.late).length : d.locations.length - done.length} attention={late.length > 0} sub={pastDue ? 'Logged and sent to regionals' : undefined} />
        <Stat label="Total hours" value={fmtDuration(total)} />
        <Stat label="Overtime" value={fmtDuration(ot)} attention={ot > 0} />
        <Stat label="Estimated gross pay" value={money(d.locations.reduce((a, l) => a + l.estimatedPayCents, 0))} sub="Before taxes and deductions" />
      </div>

      {d.locations.length === 0 ? (
        <Empty title="No locations" icon="store" />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          {d.locations.map((l) => {
            const st = locationState(l)
            const expanded = open === l.storeId
            return (
              <div key={l.storeId} className="border-b border-line last:border-0">
                <button type="button" onClick={() => setOpen(expanded ? null : l.storeId)} className="flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-sunken/40">
                  <div className="min-w-[14rem] flex-1">
                    <div className="text-[14.5px] font-medium">{l.name}</div>
                    <div className="text-[12.5px] text-muted">
                      {l.kind === 'hq' ? 'Headquarters staff' : l.managers.length ? `Manager: ${l.managers.join(', ')}` : 'No manager'}
                      {l.regionals.length ? ` · Regional: ${l.regionals.join(', ')}` : ''}
                    </div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-3">
                    <span className="text-[12.5px] text-muted">{openText(l) || `${l.peopleCount} ${l.peopleCount === 1 ? 'person' : 'people'}`}</span>
                    <span className="w-24 text-right text-[13px] whitespace-nowrap tabular-nums">{fmtDuration(l.totalMinutes)}</span>
                    <span className="w-28 text-right">
                      <Pill status={st.status}>{st.label}</Pill>
                    </span>
                  </div>
                </button>
                {expanded && (
                  <div className="overflow-x-auto px-4 pb-3">
                    {l.people.length === 0 ? (
                      <div className="py-2 text-[13px] text-muted">No hours this pay period.</div>
                    ) : (
                      <table className="w-full text-[12.5px] whitespace-nowrap tabular-nums [&_td+td]:pl-6 [&_th+th]:pl-6">
                        <thead className="text-left text-faint">
                          <tr>
                            <th className="py-1 font-normal">Name</th>
                            {p.weeks.map((w) => (
                              <th key={w} className="py-1 text-right font-normal">
                                Week of {fmtDate(w)}
                              </th>
                            ))}
                            <th className="py-1 text-right font-normal">Overtime</th>
                            <th className="py-1 text-right font-normal">Total</th>
                            <th className="py-1 text-right font-normal">Wage</th>
                            <th className="py-1 text-right font-normal">Est. pay</th>
                          </tr>
                        </thead>
                        <tbody>
                          {l.people.map((r) => (
                            <tr key={r.userId} className="border-t border-line">
                              <td className="py-1.5">{r.name}</td>
                              {r.weeks.map((w) => (
                                <td key={w.weekStart} className={cx('py-1.5 text-right', w.needsFix && 'text-accent')}>
                                  {w.workedMinutes ? fmtDuration(w.workedMinutes) : '—'}
                                  {w.needsFix ? ' · missing clock-out' : w.workedMinutes && !w.approved && l.kind !== 'hq' ? ' · not approved' : ''}
                                  {w.adminMinutes > 0 && <div className="text-[11.5px] text-muted">incl. {fmtDuration(w.adminMinutes)} admin</div>}
                                  {w.adminWaitingMinutes > 0 && <div className="text-[11.5px] text-accent">+ {fmtDuration(w.adminWaitingMinutes)} admin waiting for regional</div>}
                                </td>
                              ))}
                              <td className="py-1.5 text-right">{r.overtimeMinutes ? fmtDuration(r.overtimeMinutes) : '—'}</td>
                              <td className="py-1.5 text-right font-medium">{fmtDuration(r.totalMinutes)}</td>
                              <td className="py-1.5 text-right">{money(r.wageCents)}</td>
                              <td className="py-1.5 text-right">{money(r.estimatedPayCents)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {l.lateLoggedAt && <div className="mt-2 text-[12px] text-muted">Missed the deadline. Logged {new Date(l.lateLoggedAt).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' })}.</div>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Deadline reminder for the pay period being finalized. Shows from the end of the period through payday. */
export function PayPeriodBanner({ storeId, overview }: { storeId?: number; overview?: boolean }) {
  const q = useApi<PayReport>('/pay-periods/report')
  const d = q.data
  if (!d || localToday() > d.period.payday) return null
  const p = d.period
  const pastDue = Date.now() >= d.deadlineAt
  const tone = (late: boolean, done: boolean) => (done ? 'var(--status-success)' : late ? 'var(--accent)' : 'var(--status-warning)')
  const box = (color: string, children: React.ReactNode) => (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: `3px solid ${color}` }}>
      {children}
    </div>
  )
  if (overview) {
    const late = d.locations.filter((l) => l.late && !l.finalized)
    const open = d.locations.filter((l) => !l.finalized)
    return box(
      tone(late.length > 0, open.length === 0),
      <>
        <div>
          <div className="font-medium">
            Payroll for {rangeText(p)} · due {dueText(p)}
          </div>
          <div className="text-muted">
            {open.length === 0 ? 'Every store is finalized.' : pastDue ? `Late: ${late.map((l) => l.name).join(', ')}` : `Still open: ${open.map((l) => l.name).join(', ')}`}
          </div>
        </div>
        <Link href="/payroll-report" className="text-[13px] font-medium text-accent hover:underline">
          Payroll report
        </Link>
      </>,
    )
  }
  const l = d.locations.find((x) => x.storeId === storeId)
  if (!l) return null
  return box(
    tone(l.late, l.finalized),
    <>
      <div>
        <div className="font-medium">
          {l.finalized ? 'Payroll finalized' : l.late ? 'Payroll deadline missed' : `Payroll due ${dueText(p)}`} · {rangeText(p)}
        </div>
        <div className="text-muted">
          {l.finalized
            ? `All timesheets approved for payday ${fmtDate(p.payday, true)}.`
            : `${openText(l)}. ${l.late ? 'Your regional manager has been notified. Finish now.' : 'Approve every timesheet and fix missing clock-outs before then.'}`}
        </div>
      </div>
      {!l.finalized && (
        <Link href={`/timesheets?week=${p.weeks[0]}`} className="text-[13px] font-medium text-accent hover:underline">
          Open timesheets
        </Link>
      )}
    </>,
  )
}
