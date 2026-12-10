import { useState } from 'react'
import { DeadlineBanner } from '../ui/DeadlineBanner'
import { deadlineText } from '../../../shared/deadlines'
import { useLocation } from 'wouter'
import { POSITION_LABEL, ROLE_LABEL } from '../../../shared/constants'
import { fmtDate, fmtDateLong, fmtMinutesOfDay, fmtWeek } from '../../../shared/dates'
import { useApp } from '../App'
import { api, useAction, useApi, type FollowUp, type MissedPunch, type RaiseRequest, type Shift, type Store, type TimeOffRequest } from '../lib/api'
import { Button, cx, Empty, Eyebrow, Loading, PageHeader, Panel, Pill, Row, SegmentBar, Stat, toast } from '../ui/kit'
import { PayPeriodBanner } from './Payroll'
import { AvailabilityRequestsPanel } from './Availability'
import { StoreCalendarPanel } from './Calendar'
import { FollowUpModal, KindPill } from './FollowUps'

interface Dash {
  store: Store
  today: string
  timeOff: TimeOffRequest[]
  reviewsDue: { id: number; name: string; role: string | null; nextReview: string; reviewDue: 'due' | 'overdue' }[]
  raisesDue: { id: number; name: string; role: string | null; nextRaise: string; raiseDue: 'due' | 'overdue' }[]
  followUps: FollowUp[]
  raiseRequests: RaiseRequest[]
  missed: MissedPunch[]
  onTheClock: { userId: number; name: string; state: 'in' | 'break'; since: number }[]
  todayShifts: (Shift & { name: string })[]
}

interface WeekStatus {
  week: string
  status: 'empty' | 'draft' | 'published'
  shiftCount: number
  editedSincePublish: boolean
  deadline: { date: string; minutes: number; at: number }
  onTime: boolean | null
}

export function DashboardPage() {
  const { store } = useApp()
  const [, navigate] = useLocation()
  const q = useApi<Dash>(store ? `/dashboard?storeId=${store.id}` : null, { refetchInterval: 60_000 })
  const weeks = useApi<WeekStatus[]>(store ? `/schedule/weeks?storeId=${store.id}` : null)
  const review = useAction((id: number) => api(`/team/${id}/review`, { body: {} }))
  const [openFollowUp, setOpenFollowUp] = useState<number | null>(null)
  if (!store) return <Empty title="No store assigned">Ask an admin to assign you to a store.</Empty>
  if (q.isLoading || !q.data) return <Loading />
  const d = q.data
  const followDue = d.followUps.filter((f) => f.due)

  return (
    <div className="animate-fade-in">
      <PageHeader title={store.name} subtitle={fmtDateLong(d.today)} actions={<Button variant="primary" icon="calendar" onClick={() => navigate('/schedule')}>Open schedule</Button>} />

      <DeadlineBanner storeId={store.id} />
      <PayPeriodBanner storeId={store.id} />
      <StoreCalendarPanel storeId={store.id} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Time off requests" value={d.timeOff.length} attention={d.timeOff.length > 0} onClick={() => navigate('/time-off')} />
        <Stat label="Missed punches" value={d.missed.length} attention={d.missed.length > 0} onClick={() => navigate('/timesheets')} />
        <Stat label="Reviews due" value={d.reviewsDue.length} sub="Within 14 days" />
        <Stat label="Raises due" value={d.raisesDue.length} sub="Eligible within 14 days" />
        <Stat label="Follow-ups due" value={followDue.length} />
      </div>

      <AvailabilityRequestsPanel storeId={store.id} />
      <Panel title="Schedule built ahead" className="mb-5" actions={<span className="text-[12px] text-muted">13 weeks</span>}>
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7 lg:grid-cols-13">
          {(weeks.data ?? []).map((w, i) => (
            <button
              key={w.week}
              type="button"
              onClick={() => navigate(`/schedule?week=${w.week}`)}
              title={`${fmtWeek(w.week)} · due ${deadlineText(w.deadline)}${w.onTime === false ? ' · published late' : w.onTime ? ' · published on time' : ''}`}
              className="flex cursor-pointer flex-col gap-1 rounded-lg border border-line px-2 py-1.5 text-left transition-colors hover:bg-hover"
            >
              <span className="text-[11px] tabular-nums text-faint">{i === 0 ? 'This wk' : fmtDate(w.week)}</span>
              <span
                className="h-1.5 rounded-full"
                style={{ background: w.status === 'published' ? (w.editedSincePublish ? 'var(--status-pending)' : 'var(--status-success)') : w.status === 'draft' ? 'var(--status-neutral)' : 'var(--bg-sunken)' }}
              />
              <span className="text-[11px] text-muted">{w.status === 'published' ? (w.editedSincePublish ? 'Edited' : 'Published') : w.status === 'draft' ? 'Draft' : 'Empty'}</span>
              {w.onTime === false && <span className="text-[11px] font-medium text-accent">Late</span>}
            </button>
          ))}
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Today" actions={<span className="text-[12px] text-muted">{d.onTheClock.length} on the clock</span>}>
          {d.todayShifts.length === 0 ? (
            <Empty title="Nobody scheduled today" icon="calendar" />
          ) : (
            <div className="flex flex-col gap-2">
              {d.todayShifts.map((s) => {
                const clock = d.onTheClock.find((c) => c.userId === s.userId)
                return (
                  <Row
                    key={s.id}
                    title={s.name}
                    meta={`${fmtMinutesOfDay(s.startMin)} – ${fmtMinutesOfDay(s.endMin)} · ${s.segments.map((x) => POSITION_LABEL[x.position]).join(' → ')}`}
                    actions={clock ? <Pill status={clock.state === 'break' ? 'pending' : 'success'}>{clock.state === 'break' ? 'On break' : 'On the clock'}</Pill> : null}
                  >
                    <div className="mt-1.5 max-w-48">
                      <SegmentBar segments={s.segments} />
                    </div>
                  </Row>
                )
              })}
            </div>
          )}
        </Panel>

        <Panel title="Needs your attention">
          <div className="flex flex-col gap-4">
            {d.missed.length > 0 && (
              <div className="flex flex-col gap-2">
                <Eyebrow>Missed punches</Eyebrow>
                {d.missed.map((m, i) => (
                  <Row key={i} attention title={m.name} meta={`${fmtDate(m.date, true)} · ${m.problem}`} actions={<Button size="sm" onClick={() => navigate(`/timesheets?week=${m.date}`)}>Fix</Button>} />
                ))}
              </div>
            )}
            {d.timeOff.length > 0 && (
              <div className="flex flex-col gap-2">
                <Eyebrow>Time off requests</Eyebrow>
                {d.timeOff.map((t) => (
                  <Row key={t.id} title={t.name} meta={`${fmtDate(t.startDate, true)}${t.endDate !== t.startDate ? ` – ${fmtDate(t.endDate, true)}` : ''} · ${t.type}`} actions={<Button size="sm" onClick={() => navigate('/time-off')}>Review</Button>} />
                ))}
              </div>
            )}
            {(d.reviewsDue.length > 0 || d.raisesDue.length > 0) && (
              <div className="flex flex-col gap-2">
                <Eyebrow>Reviews & raises</Eyebrow>
                {d.reviewsDue.map((r) => (
                  <Row
                    key={`rv${r.id}`}
                    title={r.name}
                    meta={`Review ${r.reviewDue === 'overdue' ? 'overdue since' : 'due'} ${fmtDate(r.nextReview)} · ${r.role ? ROLE_LABEL[r.role as keyof typeof ROLE_LABEL] : ''}`}
                    actions={<Button size="sm" loading={review.isPending && review.variables === r.id} onClick={() => review.mutate(r.id, { onSuccess: () => toast(`Review marked done for ${r.name}.`) })}>Mark done</Button>}
                  />
                ))}
                {d.raisesDue.map((r) => (
                  <Row key={`rs${r.id}`} title={r.name} meta={`Raise-eligible ${fmtDate(r.nextRaise)}`} actions={<Button size="sm" onClick={() => navigate(`/team?person=${r.id}`)}>Recommend</Button>} />
                ))}
              </div>
            )}
            {d.followUps.length > 0 && (
              <div className="flex flex-col gap-2">
                <Eyebrow>Follow-ups</Eyebrow>
                {d.followUps.map((f) => (
                  <Row
                    key={f.id}
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        {f.name} <KindPill kind={f.kind} />
                      </span>
                    }
                    meta={<span className={cx(f.dueDate < d.today && 'text-accent')}>{`Due ${fmtDate(f.dueDate)} · ${f.note}`}</span>}
                    actions={<Button size="sm" onClick={() => setOpenFollowUp(f.id)}>Open</Button>}
                  />
                ))}
              </div>
            )}
            {d.raiseRequests.length > 0 && (
              <div className="flex flex-col gap-2">
                <Eyebrow>Raise & promotion requests</Eyebrow>
                {d.raiseRequests.slice(0, 5).map((r) => (
                  <Row
                    key={r.id}
                    title={r.name}
                    meta={r.decisionNote ? `Note: ${r.decisionNote}` : r.note}
                    actions={<Pill status={r.status === 'approved' ? 'success' : r.status === 'denied' ? 'inert' : r.status === 'awaiting_admin' ? 'info' : 'pending'}>{r.status === 'awaiting_admin' ? 'With admin' : r.status[0].toUpperCase() + r.status.slice(1)}</Pill>}
                  />
                ))}
              </div>
            )}
            {d.missed.length + d.timeOff.length + d.reviewsDue.length + d.raisesDue.length + d.followUps.length === 0 && <Empty title="All caught up" />}
          </div>
        </Panel>
      </div>
      {openFollowUp != null && <FollowUpModal id={openFollowUp} onClose={() => setOpenFollowUp(null)} />}
    </div>
  )
}
