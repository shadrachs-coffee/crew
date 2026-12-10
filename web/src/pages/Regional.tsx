import { useState } from 'react'
import { useLocation } from 'wouter'
import { ROLE_LABEL, ROLES, type Role } from '../../../shared/constants'
import { fmtDate, fmtDuration, fmtMoney, fmtWeek } from '../../../shared/dates'
import { percentChange } from '../../../shared/rules'
import { useApp } from '../App'
import { api, useAction, useApi, type RaiseRequest } from '../lib/api'
import { Button, Empty, ErrorNote, Eyebrow, Field, Input, Loading, Modal, PageHeader, Panel, Pill, Row, Select, Textarea, toast, type Status } from '../ui/kit'
import { localToday } from '../lib/util'
import { changeSummary } from './Team'
import { PayPeriodBanner } from './Payroll'
import { AdminTimePanel } from './AdminTime'

interface StoreOverview {
  id: number
  name: string
  manager: string | null
  teamSize: number
  scheduledMinutes: number
  laborCostCents: number
  schedulesOverdue: number
  nextDue: { week: string; at: number; urgent: boolean } | null
  publishedOnTime: { onTime: number; weeks: number }
  timeOffPending: number
  reviewsDue: number
  raisesDue: number // raise checks due for the store manager
  managerRaiseCheck: { id: number; name: string; dueDate: string } | null // the store manager's own, for you
  raiseRequests: number
  followUpsDue: number
  missedPunches: number
}

export function RegionalPage() {
  const { me, setStoreId } = useApp()
  const [, navigate] = useLocation()
  const q = useApi<StoreOverview[]>('/dashboard/regional')
  const isAdmin = me.user.access === 'admin'
  return (
    <div className="animate-fade-in">
      <PageHeader title="Regional overview" subtitle={isAdmin ? `All stores · ${q.data?.length ?? '…'}` : `${me.user.firstName} ${me.user.lastName} · ${q.data?.length ?? '…'} stores`} />
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <Empty title="No stores assigned" icon="store">
          An admin assigns stores to regional managers.
        </Empty>
      ) : (
        <>
        <PayPeriodBanner overview />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((s) => {
            const items: [number, string, Status][] = [
              [s.missedPunches, 'missed punches', 'warning'],
              [s.timeOffPending, 'time-off pending', 'pending'],
              [s.raiseRequests, 'raise requests', 'info'],
              [s.reviewsDue, 'reviews due', 'pending'],
              [s.raisesDue, 'raise checks due', 'pending'],
              [s.followUpsDue, 'follow-ups due', 'pending'],
            ]
            return (
              <section key={s.id} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate text-[17px] font-semibold tracking-[-0.015em]">{s.name}</h2>
                    <div className="text-[12.5px] text-muted">
                      {s.manager ?? 'No manager'} · {s.teamSize} people
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setStoreId(s.id)
                      navigate('/dashboard')
                    }}
                  >
                    Open store
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-sunken p-2.5">
                    <Eyebrow>Scheduled this week</Eyebrow>
                    <div className="text-[17px] font-semibold tabular-nums">{fmtDuration(s.scheduledMinutes)}</div>
                  </div>
                  <div className="rounded-lg bg-sunken p-2.5">
                    <Eyebrow>Scheduled labor</Eyebrow>
                    <div className="text-[17px] font-semibold tabular-nums">{fmtMoney(Math.round(s.laborCostCents))}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {s.schedulesOverdue > 0 && <Pill status="accent">{s.schedulesOverdue} schedule{s.schedulesOverdue === 1 ? '' : 's'} overdue</Pill>}
                  {s.nextDue?.urgent && <Pill status="pending">Week of {fmtWeek(s.nextDue.week)} due soon</Pill>}
                  {items
                    .filter(([n]) => n > 0)
                    .map(([n, label, st]) => (
                      <Pill key={label} status={st}>
                        {n} {label}
                      </Pill>
                    ))}
                  {!s.schedulesOverdue && !s.nextDue?.urgent && !s.managerRaiseCheck && items.every(([n]) => n === 0) && <Pill status="success">All caught up</Pill>}
                </div>
                {s.managerRaiseCheck && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-2 text-[13px]">
                    <span>
                      <span className="font-medium">Raise check for {s.managerRaiseCheck.name}</span>
                      <span className="text-muted"> · {s.managerRaiseCheck.dueDate < localToday() ? 'overdue since' : 'due'} {fmtDate(s.managerRaiseCheck.dueDate, true)} · for you</span>
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        setStoreId(s.id)
                        navigate(`/team?followup=${s.managerRaiseCheck!.id}`)
                      }}
                    >
                      Open
                    </Button>
                  </div>
                )}
                <div className="text-[12px] text-muted">
                  {s.publishedOnTime.weeks ? `Schedules published on time: ${s.publishedOnTime.onTime} of the last ${s.publishedOnTime.weeks} weeks` : 'No schedule deadlines yet'}
                </div>
              </section>
            )
          })}
        </div>
        </>
      )}
      {!!q.data?.length && <AdminTimePanel />}
      <Panel className="mt-5" title="Sales & performance">
        <p className="text-[13px] text-muted">Sales, sales per labor hour, labor cost %, average ticket, service time, and top performers across your stores appear here once Touchpoint data is imported (Phase 4).</p>
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------------------

export function ApprovalsPage() {
  const q = useApi<RaiseRequest[]>('/raises')
  const [open, setOpen] = useState<RaiseRequest | null>(null)
  const all = q.data ?? []
  const open_ = all.filter((r) => r.status === 'pending' || r.status === 'awaiting_admin').sort((a, b) => Number(!!b.canDecide) - Number(!!a.canDecide))
  const decided = all.filter((r) => r.status === 'approved' || r.status === 'denied')
  return (
    <div className="animate-fade-in">
      <PageHeader title="Raise & promotion approvals" subtitle={`${open_.filter((r) => r.canDecide).length} waiting on you`} />
      {q.isLoading ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            {open_.length === 0 ? (
              <Empty title="Nothing waiting" icon="trending" />
            ) : (
              open_.map((r) => (
                <Row
                  key={r.id}
                  attention={r.canDecide}
                  onClick={() => setOpen(r)}
                  title={`${r.name} · ${r.storeName ?? ''}`}
                  meta={changeSummary(r, percentChange(r.fromWageCents, r.toWageCents))}
                  actions={
                    r.canDecide ? (
                      <Button size="sm" variant="primary" onClick={() => setOpen(r)}>
                        Review
                      </Button>
                    ) : (
                      <Pill status={r.status === 'awaiting_admin' ? 'info' : 'pending'}>{r.status === 'awaiting_admin' ? 'Waiting on admin' : 'Pending'}</Pill>
                    )
                  }
                >
                  <div className="text-[12px] text-faint">
                    From {r.requestedByName} · {fmtDate(new Date(r.createdAt).toISOString().slice(0, 10))}
                  </div>
                </Row>
              ))
            )}
          </div>
          {decided.length > 0 && (
            <div className="flex flex-col gap-2">
              <Eyebrow>Decided</Eyebrow>
              {decided.map((r) => (
                <Row key={r.id} title={`${r.name} · ${r.storeName ?? ''}`} meta={changeSummary(r, percentChange(r.fromWageCents, r.toWageCents))}>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Pill status={r.status === 'approved' ? 'success' : 'inert'}>{r.status === 'approved' ? 'Approved' : 'Denied'}</Pill>
                    {r.decidedByName && <span className="text-[12px] text-faint">by {r.decidedByName}</span>}
                  </div>
                  {r.decisionNote && <div className="mt-1 text-[12.5px] text-muted">{r.decisionNote}</div>}
                </Row>
              ))}
            </div>
          )}
        </div>
      )}
      {open && <ReviewModal req={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ReviewModal({ req: r, onClose }: { req: RaiseRequest; onClose: () => void }) {
  const [toRole, setToRole] = useState<Role | ''>(r.toRole ?? '')
  const [wage, setWage] = useState(r.toWageCents == null ? '' : (r.toWageCents / 100).toFixed(2))
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const toWageCents = wage.trim() === '' ? null : Math.round(Number(wage) * 100)
  const pct = percentChange(r.fromWageCents, toWageCents)
  const decide = useAction((approve: boolean) =>
    api<{ ok: boolean; awaitingAdmin?: boolean }>(`/raises/${r.id}/decide`, { body: approve ? { approve, toRole: toRole || null, toWageCents, note } : { approve, note } }),
  )
  const run = (approve: boolean) => {
    if (!approve && !note.trim()) return setErr('Add a note for the manager explaining the denial.')
    setErr(null)
    decide.mutate(approve, {
      onSuccess: (res) => {
        toast(res.awaitingAdmin ? 'Sent to an admin for final approval.' : approve ? 'Approved. Wage and role updated.' : 'Denied. The manager will see your note.')
        onClose()
      },
    })
  }
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Review: ${r.name}`}
      footer={
        r.canDecide ? (
          <>
            <Button onClick={() => run(false)} loading={decide.isPending && decide.variables === false}>
              Deny
            </Button>
            <Button variant="primary" onClick={() => run(true)} loading={decide.isPending && decide.variables === true}>
              Approve
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <div className="grid gap-3 text-[13px] sm:grid-cols-2">
          <Detail label="Store" value={r.storeName ?? '—'} />
          <Detail label="Hired" value={r.hireDate ? fmtDate(r.hireDate) : '—'} />
          <Detail label="Requested by" value={r.requestedByName ?? '—'} />
          <Detail label="Role" value={`${r.fromRole ? ROLE_LABEL[r.fromRole] : '—'} → ${r.toRole ? ROLE_LABEL[r.toRole] : '—'}`} />
          <Detail label="Wage" value={`${fmtMoney(r.fromWageCents)} → ${fmtMoney(r.toWageCents)}${percentChange(r.fromWageCents, r.toWageCents) != null ? ` (${percentChange(r.fromWageCents, r.toWageCents)}%)` : ''}`} />
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <Eyebrow>Manager’s note</Eyebrow>
          <p className="mt-1 text-[13.5px]">{r.note}</p>
        </div>
        <div className="rounded-xl border border-dashed border-line-strong p-3">
          <Eyebrow>Report card</Eyebrow>
          <p className="mt-1 text-[13px] text-muted">No Touchpoint data yet. Report cards appear after the first import.</p>
        </div>
        {r.canDecide && (
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <Eyebrow>Adjust before approving</Eyebrow>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Role">
                <Select value={toRole} onChange={(e) => setToRole(e.target.value as Role | '')}>
                  <option value="">None</option>
                  {ROLES.map((x) => (
                    <option key={x} value={x}>
                      {ROLE_LABEL[x]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Hourly wage ($)" hint={pct != null ? `${pct > 0 ? '+' : ''}${pct}% from ${fmtMoney(r.fromWageCents)}` : undefined}>
                <Input type="number" min={0} step={0.05} value={wage} onChange={(e) => setWage(e.target.value)} />
              </Field>
            </div>
            <Field label="Note to the manager" hint="Required to deny.">
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        )}
        <ErrorNote error={err ?? decide.error} />
      </div>
    </Modal>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <div className="mt-0.5 text-[14px] tabular-nums">{value}</div>
    </div>
  )
}
