// Manager report (regional managers and admins): how long people stay Trainees and turnover, per Store Manager.
import { useState } from 'react'
import { LEFT_REASON_LABEL, ROLE_LABEL, type LeftReason, type Role } from '../../../shared/constants'
import { fmtDateLong } from '../../../shared/dates'
import type { ManagerRow } from '../../../shared/managerStats'
import { useApi } from '../lib/api'
import { cx, Empty, Eyebrow, Loading, Modal, PageHeader, Panel, Pill, Segmented } from '../ui/kit'

interface Report {
  months: number
  from: string
  to: string
  rows: (ManagerRow & { store: string })[]
  averages: { traineeAvgDays: number | null; traineeMedianDays: number | null; graduated: number; left: number; early: number; annualRate: number | null; avgTeam: number }
  noManager: string[]
}

const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const days = (d: number | null) => (d == null ? '—' : `${d} days`)
const reasons = (r: ManagerRow['turnover']['byReason']) =>
  Object.entries(r)
    .map(([k, n]) => `${n} ${k === 'unknown' ? 'reason not recorded' : LEFT_REASON_LABEL[k as LeftReason].toLowerCase()}`)
    .join(', ')

/** Above the average by this much is worth a look. */
const worse = (v: number | null, avg: number | null, margin: number) => v != null && avg != null && v > avg * margin

export function ManagerReportPage() {
  const [months, setMonths] = useState<'3' | '6' | '12'>('12')
  const q = useApi<Report>(`/reports/managers?months=${months}`)
  const [open, setOpen] = useState<(ManagerRow & { store: string }) | null>(null)
  const d = q.data
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Manager report"
        subtitle="How long people stay Trainees, and how many people leave, under each Store Manager"
        actions={
          <Segmented
            value={months}
            onChange={setMonths}
            options={[
              { value: '3', label: '3 months' },
              { value: '6', label: '6 months' },
              { value: '12', label: '12 months' },
            ]}
          />
        }
      />
      {q.isLoading || !d ? (
        <Loading />
      ) : !d.rows.length ? (
        <Empty title="No managers to show" icon="users" />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-3 sm:grid-cols-4">
            <Tile label="Avg time as Trainee" value={days(d.averages.traineeAvgDays)} sub={`${d.averages.graduated} promoted · median ${days(d.averages.traineeMedianDays)}`} />
            <Tile label="Turnover, per year" value={pct(d.averages.annualRate)} sub={`${d.averages.left} left of ~${Math.round(d.averages.avgTeam)} people`} />
            <Tile label="Left in first 90 days" value={String(d.averages.early)} sub={d.averages.left ? `${pct(d.averages.early / d.averages.left)} of everyone who left` : 'Nobody left'} />
            <Tile label="Period" value={`${months} months`} sub={`${fmtDateLong(d.from)} – ${fmtDateLong(d.to)}`} />
          </div>

          <Panel title="By manager" pad={false}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-left text-xs text-ink-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Manager</th>
                    <th className="px-3 py-2 font-medium">Avg time as Trainee</th>
                    <th className="px-3 py-2 font-medium">Trainees now</th>
                    <th className="px-3 py-2 font-medium">Left as Trainee</th>
                    <th className="px-3 py-2 font-medium">Left</th>
                    <th className="px-3 py-2 font-medium">First 90 days</th>
                    <th className="px-3 py-2 font-medium">Turnover / year</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={`${r.managerId}-${r.storeId}-${r.from}`} className="cursor-pointer border-b border-line last:border-0 hover:bg-sunken" onClick={() => setOpen(r)}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{r.manager}</div>
                        <div className="text-xs text-ink-muted">
                          {r.store} · {r.current ? `since ${fmtDateLong(r.managingSince)}` : `until ${fmtDateLong(r.to)}`}
                        </div>
                      </td>
                      <td className={cx('px-3 py-3', worse(r.trainee.avgDays, d.averages.traineeAvgDays, 1.25) && 'font-medium text-accent')}>
                        {days(r.trainee.avgDays)}
                        {r.trainee.graduated > 0 && <span className="text-xs text-ink-muted"> · {r.trainee.graduated} promoted</span>}
                      </td>
                      <td className="px-3 py-3">{r.current ? `${r.trainee.current}${r.trainee.longestCurrentDays != null ? ` · longest ${r.trainee.longestCurrentDays}d` : ''}` : '—'}</td>
                      <td className="px-3 py-3">{r.trainee.leftAsTrainee}</td>
                      <td className="px-3 py-3">
                        {r.turnover.left}
                        <span className="text-xs text-ink-muted"> of ~{Math.round(r.turnover.avgTeam)}</span>
                      </td>
                      <td className={cx('px-3 py-3', r.turnover.early >= 2 && 'font-medium text-accent')}>{r.turnover.early}</td>
                      <td className={cx('px-3 py-3', worse(r.turnover.annualRate, d.averages.annualRate, 1.25) && 'font-medium text-accent')}>{pct(r.turnover.annualRate)}</td>
                    </tr>
                  ))}
                  <tr className="bg-sunken text-ink-muted">
                    <td className="px-4 py-3 font-medium">All your stores</td>
                    <td className="px-3 py-3">{days(d.averages.traineeAvgDays)}</td>
                    <td className="px-3 py-3" />
                    <td className="px-3 py-3" />
                    <td className="px-3 py-3">{d.averages.left}</td>
                    <td className="px-3 py-3">{d.averages.early}</td>
                    <td className="px-3 py-3">{pct(d.averages.annualRate)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Panel>

          <p className="text-sm text-ink-muted">
            Red means more than 25% above the average across your stores (or 2+ people leaving in their first 90 days). Each promotion or departure counts for whoever was Store Manager that day. Time as Trainee runs from hire to their first promotion. Turnover is people who left ÷ the average team size (not counting the manager), scaled to a year. Click a manager for the names.
            {d.noManager.length > 0 && ` No Store Manager on record: ${d.noManager.join(', ')}.`}
          </p>
        </div>
      )}
      {open && <ManagerDetail row={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      <div className="mt-0.5 text-xs text-ink-muted">{sub}</div>
    </div>
  )
}

function ManagerDetail({ row: r, onClose }: { row: ManagerRow & { store: string }; onClose: () => void }) {
  return (
    <Modal open wide onClose={onClose} title={`${r.manager} · ${r.store}`}>
      <div className="flex flex-col gap-5 text-sm">
        <p className="text-ink-muted">
          {fmtDateLong(r.from)} – {fmtDateLong(r.to)}
          {r.current ? ` · Store Manager since ${fmtDateLong(r.managingSince)}` : ''}
        </p>
        <section>
          <Eyebrow className="mb-2">Trainees</Eyebrow>
          <p className="mb-2">
            {r.trainee.graduated} promoted, average {days(r.trainee.avgDays)} (median {days(r.trainee.medianDays)}) · {r.trainee.leftAsTrainee} left as a Trainee
            {r.current && ` · ${r.trainee.current} Trainees now`}
          </p>
          {r.trainee.list.length === 0 ? (
            <p className="text-ink-muted">No Trainees in this period.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {r.trainee.list.map((t) => (
                <li key={t.personId} className="flex flex-wrap items-center gap-2">
                  <Pill status={t.outcome === 'graduated' ? 'success' : t.outcome === 'left' ? 'inert' : 'info'}>{t.outcome === 'graduated' ? 'Promoted' : t.outcome === 'left' ? 'Left' : 'Still a Trainee'}</Pill>
                  <span>
                    <b>{t.name}</b> · {t.days} days
                    <span className="text-ink-muted">
                      {' '}
                      (hired {fmtDateLong(t.start)}
                      {t.end ? `, ${t.outcome === 'graduated' ? `${t.toRole ? ROLE_LABEL[t.toRole as Role] : 'promoted'}` : 'left'} ${fmtDateLong(t.end)}` : ''})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <Eyebrow className="mb-2">People who left</Eyebrow>
          <p className="mb-2">
            {r.turnover.left} of an average team of {r.turnover.avgTeam} ({pct(r.turnover.rate)} for these days, {pct(r.turnover.annualRate)} per year)
            {r.turnover.left > 0 && ` · ${reasons(r.turnover.byReason)}`}
          </p>
          {r.turnover.leavers.length === 0 ? (
            <p className="text-ink-muted">Nobody left in this period.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {r.turnover.leavers.map((l) => (
                <li key={l.personId} className="flex flex-wrap items-center gap-2">
                  <Pill status={l.early ? 'accent' : 'neutral'}>{l.reason ? LEFT_REASON_LABEL[l.reason] : 'Reason not recorded'}</Pill>
                  <span>
                    <b>{l.name}</b> · last day {fmtDateLong(l.leftDate)}
                    <span className="text-ink-muted"> · {l.daysEmployed != null ? `${l.daysEmployed} days with us${l.early ? ' (first 90 days)' : ''}` : 'hire date unknown'}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  )
}
