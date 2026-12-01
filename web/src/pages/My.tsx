import { useState } from 'react'
import { POSITION_LABEL } from '../../../shared/constants'
import { addDays, fmtDate, fmtDuration, fmtMinutesOfDay, fmtTimeIn, mondayOf } from '../../../shared/dates'
import { useApp } from '../App'
import { api, useAction, useApi, type Shift, type TimeOffRequest, type TimesheetRow } from '../lib/api'
import { localToday, useWeekParam } from '../lib/util'
import { Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Pill, Row, SegmentBar, Segmented, Stat, Textarea, toast, type Status } from '../ui/kit'
import { WeekPicker } from '../ui/WeekPicker'
import { PreferencesForm } from '../ui/Planning'

type MyShift = Shift & { storeName: string; with: string[] }

interface MySchedule {
  week: string
  days: string[]
  published: boolean
  shifts: MyShift[]
  timeOff: TimeOffRequest[]
}

function segmentText(s: Shift) {
  if (s.segments.length === 1) return POSITION_LABEL[s.segments[0].position]
  return s.segments.map((x) => `${POSITION_LABEL[x.position]} ${fmtDuration(x.minutes)}`).join(' → ')
}

export function MySchedulePage() {
  const { me } = useApp()
  const [week, setWeek] = useWeekParam()
  const q = useApi<MySchedule>(`/me/schedule?week=${week}`)
  const d = q.data
  const total = d?.shifts.reduce((a, s) => a + s.segments.reduce((b, x) => b + x.minutes, 0), 0) ?? 0
  const today = localToday()

  return (
    <div className="animate-fade-in">
      <PageHeader title="My schedule" subtitle={d ? `${d.shifts.length} shifts · ${fmtDuration(total)} this week` : undefined} actions={<WeekPicker week={week} onChange={setWeek} back={4} ahead={13} />} />
      {q.isLoading || !d ? (
        <Loading />
      ) : d.shifts.length === 0 && !d.published ? (
        <Empty title="Your schedule for this week isn't posted yet." icon="calendar">
          You'll get a text when your manager publishes it.
        </Empty>
      ) : (
        <div className="flex flex-col gap-2">
          {d.days.map((day) => {
            const shifts = d.shifts.filter((s) => s.date === day)
            const off = d.timeOff.find((t) => t.startDate <= day && day <= t.endDate)
            const isToday = day === today
            return (
              <section
                key={day}
                className="rounded-xl border bg-surface p-3.5"
                style={isToday ? { background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' } : undefined}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className={shifts.length ? 'text-[14.5px] font-medium' : 'text-[14.5px] text-muted'}>
                    {fmtDate(day, true)}
                    {isToday && <span className="ml-2 text-[12px] font-medium text-accent">Today</span>}
                  </div>
                  {off ? (
                    <Pill status={off.status === 'approved' ? 'inert' : 'pending'}>{off.status === 'approved' ? 'Time off' : 'Time off requested'}</Pill>
                  ) : (
                    !shifts.length && <span className="text-[12.5px] text-faint">Off</span>
                  )}
                </div>
                {shifts.map((s) => (
                  <div key={s.id} className="mt-2.5 flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[15px] font-semibold tabular-nums">
                        {fmtMinutesOfDay(s.startMin)} – {fmtMinutesOfDay(s.endMin)}
                      </span>
                      <span className="text-[13px] tabular-nums text-muted">{fmtDuration(s.endMin - s.startMin)}</span>
                    </div>
                    <SegmentBar segments={s.segments} className="h-2" />
                    <div className="text-[13px] text-muted">{segmentText(s)}</div>
                    {s.storeId !== me.user.storeId && <div className="text-[12.5px] text-muted">At {s.storeName}</div>}
                    {s.with.length > 0 && <div className="text-[12.5px] text-muted">Working with: {s.with.join(', ')}</div>}
                    {s.note && <div className="text-[12.5px] text-muted">Note: {s.note}</div>}
                  </div>
                ))}
              </section>
            )
          })}
        </div>
      )}
      {me.user.storeId != null && <MyPreferences />}
    </div>
  )
}

function MyPreferences() {
  const { me } = useApp()
  const save = useAction((preferences: unknown) => api('/me/preferences', { method: 'PUT', body: { preferences } }))
  return (
    <section className="mt-6 rounded-xl border border-line bg-surface p-4">
      <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Position & shift preferences</h2>
      <p className="mb-3 mt-0.5 text-[12.5px] text-muted">Change these any time. No approval needed.</p>
      <PreferencesForm self value={me.user.preferences} saving={save.isPending} error={save.error} onSave={(v) => save.mutate(v, { onSuccess: () => toast('Preferences saved. Your manager can see them, and auto-schedule takes them into account.') })} />
    </section>
  )
}

const TIME_OFF_STATUS: Record<TimeOffRequest['status'], [Status, string]> = {
  pending: ['pending', 'Pending'],
  approved: ['success', 'Approved'],
  denied: ['inert', 'Denied'],
  cancelled: ['neutral', 'Cancelled'],
}

export function MyTimeOffPage() {
  const q = useApi<TimeOffRequest[]>('/me/time-off')
  const [open, setOpen] = useState(false)
  const cancel = useAction((id: number) => api(`/time-off/${id}/cancel`, { method: 'POST' }))
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="My time off"
        actions={
          <Button variant="primary" icon="plus" onClick={() => setOpen(true)}>
            Request time off
          </Button>
        }
      />
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <Empty title="No time-off requests yet" icon="plane">
          Request days off and your manager will approve or deny them.
        </Empty>
      ) : (
        <div className="flex flex-col gap-2">
          {q.data.map((r) => {
            const [st, label] = TIME_OFF_STATUS[r.status]
            return (
              <Row
                key={r.id}
                stripe={`var(--status-${st})`}
                title={
                  <span className="flex items-center gap-2">
                    {r.startDate === r.endDate ? fmtDate(r.startDate, true) : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`}
                    <Pill status={st}>{label}</Pill>
                  </span>
                }
                meta={`${r.type === 'paid' ? 'Paid' : 'Unpaid'}${r.note ? ` · ${r.note}` : ''}`}
                actions={
                  r.status === 'pending' ? (
                    <Button size="sm" loading={cancel.isPending && cancel.variables === r.id} onClick={() => cancel.mutate(r.id, { onSuccess: () => toast('Request cancelled.'), onError: (e) => toast(e.message) })}>
                      Cancel
                    </Button>
                  ) : undefined
                }
              >
                {r.decisionNote && <div className="text-[12.5px] text-muted">Manager note: {r.decisionNote}</div>}
              </Row>
            )
          })}
        </div>
      )}
      {open && <RequestModal onClose={() => setOpen(false)} />}
    </div>
  )
}

function RequestModal({ onClose }: { onClose: () => void }) {
  const tomorrow = addDays(localToday(), 1)
  const [startDate, setStart] = useState(tomorrow)
  const [endDate, setEnd] = useState(tomorrow)
  const [type, setType] = useState<'paid' | 'unpaid'>('unpaid')
  const [note, setNote] = useState('')
  const save = useAction(() => api('/time-off', { body: { startDate, endDate, type, note } }))
  return (
    <Modal
      open
      onClose={onClose}
      title="Request time off"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!startDate || !endDate || endDate < startDate} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Request sent to your manager.')) })}>
            Send request
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day off">
            <Input
              type="date"
              value={startDate}
              min={localToday()}
              onChange={(e) => {
                setStart(e.target.value)
                if (endDate < e.target.value) setEnd(e.target.value)
              }}
            />
          </Field>
          <Field label="Last day off">
            <Input type="date" value={endDate} min={startDate} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <div className="text-[12px] text-muted">Stores are always closed Sundays, so you don't need to request them.</div>
        <Field label="Type">
          <Segmented
            value={type}
            onChange={setType}
            options={[
              { value: 'unpaid', label: 'Unpaid' },
              { value: 'paid', label: 'Paid' },
            ]}
          />
        </Field>
        <Field label="Note (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Family trip" />
        </Field>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}

export function MyHoursPage() {
  const [week, setWeek] = useWeekParam()
  const q = useApi<{ days: string[]; timezone: string; row: TimesheetRow | null } | null>(`/me/hours?week=${week}`)
  const d = q.data
  const row = d?.row
  return (
    <div className="animate-fade-in">
      <PageHeader title="My hours" actions={<WeekPicker week={week} onChange={setWeek} back={8} ahead={1} />} />
      {q.isLoading ? (
        <Loading />
      ) : !d || !row ? (
        <Empty title="No hours this week" icon="clock">
          Clock in on the store tablet with your PIN and your hours show up here.
        </Empty>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2">
            <Stat label="Scheduled" value={fmtDuration(row.scheduledMinutes)} />
            <Stat label="Worked" value={fmtDuration(row.workedMinutes)} sub={row.approved ? 'Approved by manager' : week >= mondayOf(localToday()) ? 'In progress' : 'Not approved yet'} />
          </div>
          {row.sessions.length === 0 ? (
            <Empty title="No punches this week" icon="clock" />
          ) : (
            <div className="flex flex-col gap-2">
              {row.sessions.map((s) => (
                <Row
                  key={s.clockIn}
                  stripe={s.missed ? 'var(--accent)' : s.open ? 'var(--status-info)' : 'var(--status-success)'}
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      {fmtDate(s.date, true)}
                      {s.open && !s.missed && <Pill status="info">Still clocked in</Pill>}
                      {s.missed && <Pill status="warning">Needs a manager fix</Pill>}
                    </span>
                  }
                  meta={
                    <span className="tabular-nums">
                      {fmtTimeIn(s.clockIn, d.timezone)} – {s.clockOut ? fmtTimeIn(s.clockOut, d.timezone) : '…'}
                      {s.breaks.length > 0 && ` · ${s.breaks.length} break${s.breaks.length > 1 ? 's' : ''} (${fmtDuration(s.unpaidBreakMinutes + s.paidBreakMinutes)})`}
                    </span>
                  }
                  actions={<span className="text-[14.5px] font-medium tabular-nums">{fmtDuration(s.workedMinutes)}</span>}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
