import { useState } from 'react'
import { POSITION_LABEL, ROLE_LABEL, type Role } from '../../../shared/constants'
import { addDays, fmtDate, fmtDuration, fmtMinutesOfDay, fmtTimeIn, mondayOf } from '../../../shared/dates'
import { useApp } from '../App'
import { api, useAction, useApi, type Shift, type TimeOffRequest, type TimesheetRow } from '../lib/api'
import { localToday, useWeekParam } from '../lib/util'
import { Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Pill, Row, SegmentBar, Segmented, Stat, Textarea, toast, type Status } from '../ui/kit'
import { canHavePaidTimeOff } from '../../../shared/rules'
import { weatherTip } from '../../../shared/weather'
import { useForecast, WeatherLine } from '../ui/Weather'
import { WeekPicker } from '../ui/WeekPicker'
import { Link } from 'wouter'
import type { DayHours } from '../../../shared/calendar'
import { promosOn, type Promo } from '../../../shared/promos'
import { PromoNote } from './Promos'

type MyShift = Shift & { storeName: string; with: string[] }

interface MySchedule {
  week: string
  days: string[]
  published: boolean
  shifts: MyShift[]
  everyone: (Shift & { name: string; role: Role | null; mine: boolean })[]
  timeOff: TimeOffRequest[]
  dayHours: Record<string, DayHours>
  promos: Promo[]
}

function segmentText(s: Shift) {
  if (s.segments.length === 1) return POSITION_LABEL[s.segments[0].position]
  return s.segments.map((x) => `${POSITION_LABEL[x.position]} ${fmtDuration(x.minutes)}`).join(' → ')
}

export function MySchedulePage() {
  const { me } = useApp()
  const [week, setWeek] = useWeekParam()
  const q = useApi<MySchedule>(`/me/schedule?week=${week}`)
  const avail = useApi<{ availability: unknown }>('/availability/me')
  const d = q.data
  const total = d?.shifts.reduce((a, s) => a + s.segments.reduce((b, x) => b + x.minutes, 0), 0) ?? 0
  const today = localToday()
  const forecast = useForecast(me.user.storeId)
  const [view, setView] = useState<'me' | 'everyone'>(() => (localStorage.getItem('crew.mySchedule.view') === 'everyone' ? 'everyone' : 'me'))
  const pickView = (v: 'me' | 'everyone') => (setView(v), localStorage.setItem('crew.mySchedule.view', v))

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="My schedule"
        subtitle={d ? `${d.shifts.length} shifts · ${fmtDuration(total)} this week` : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              value={view}
              onChange={pickView}
              options={[
                { value: 'me', label: 'Just me' },
                { value: 'everyone', label: 'Everyone' },
              ]}
            />
            <WeekPicker week={week} onChange={setWeek} back={4} ahead={13} />
          </div>
        }
      />
      {avail.data && !avail.data.availability && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: '3px solid var(--status-warning)' }}>
          <div>
            <div className="font-medium">Set your availability</div>
            <div className="text-muted">so your manager knows when you can work.</div>
          </div>
          <Link href="/my/availability" className="text-[13px] font-medium text-accent hover:underline">
            Set availability
          </Link>
        </div>
      )}
      {q.isLoading || !d ? (
        <Loading />
      ) : view === 'everyone' ? (
        !d.published ? (
          <Empty title="This week isn't posted yet." icon="calendar">
            You'll see everyone's shifts once your manager publishes the week.
          </Empty>
        ) : (
          <div className="flex flex-col gap-2">
            {d.days.map((day) => {
              const shifts = d.everyone.filter((s) => s.date === day)
              const isToday = day === today
              return (
                <section
                  key={day}
                  className="rounded-xl border bg-surface p-3.5"
                  style={isToday ? { background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' } : undefined}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[14.5px] font-medium">
                      {fmtDate(day, true)}
                      {isToday && <span className="ml-2 text-[12px] font-medium text-accent">Today</span>}
                    </div>
                    <span className="text-[12.5px] text-muted">{shifts.length ? `${shifts.length} working` : 'Nobody scheduled'}</span>
                  </div>
                  {d.dayHours[day]?.closed && d.dayHours[day].kind !== 'sunday' ? (
                      <div className="mt-1.5 text-[12.5px] font-medium text-accent">Store closed{d.dayHours[day].name ? ` · ${d.dayHours[day].name}` : ''}</div>
                    ) : d.dayHours[day]?.kind === 'special' ? (
                      <div className="mt-1.5 text-[12.5px]">
                        <span className="font-medium">{d.dayHours[day].name}:</span> store open {fmtMinutesOfDay(d.dayHours[day].open!)}–{fmtMinutesOfDay(d.dayHours[day].close!)}
                      </div>
                    ) : null}
                  {!d.dayHours[day]?.closed && promosOn(day, d.promos).map((p) => <PromoNote key={p.id} p={p} />)}
                  {shifts.length > 0 && (
                    <div className="mt-2 flex flex-col">
                      {shifts.map((s) => (
                        <div key={s.id} className="grid grid-cols-[7.5rem_1fr] items-center gap-x-3 border-t border-line py-2 first:border-0 sm:grid-cols-[8.5rem_10rem_1fr]">
                          <span className="text-[13px] tabular-nums">
                            {fmtMinutesOfDay(s.startMin)} – {fmtMinutesOfDay(s.endMin)}
                          </span>
                          <span className={s.mine ? 'text-[13.5px] font-semibold text-accent' : 'text-[13.5px]'}>
                            {s.mine ? 'You' : s.name}
                            {s.role && <span className="ml-1.5 text-[12px] font-normal text-faint">{ROLE_LABEL[s.role]}</span>}
                          </span>
                          <div className="col-span-2 mt-1 flex flex-col gap-1 sm:col-span-1 sm:mt-0">
                            <SegmentBar segments={s.segments} className="h-1.5" />
                            <span className="text-[12px] text-muted">{segmentText(s)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )
      ) : d.shifts.length === 0 && !d.published ? (
        <>
          <Empty title="Your schedule for this week isn't posted yet." icon="calendar">
            You'll get a text when your manager publishes it.
          </Empty>
          {d.promos.length > 0 && (
            <div className="mt-3 flex flex-col gap-1 rounded-xl border bg-surface p-3.5">
              <div className="text-[12px] font-medium uppercase tracking-wide text-faint">Promos this week</div>
              {d.promos.map((p) => (
                <PromoNote key={p.id} p={p} />
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2">
          {d.days.map((day) => {
            const shifts = d.shifts.filter((s) => s.date === day)
            const off = d.timeOff.find((t) => t.startDate <= day && day <= t.endDate)
            const isToday = day === today
            const wx = forecast.get(day)
            const tip = wx && shifts.length ? weatherTip(wx, shifts[0].startMin) : ''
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
                {d.dayHours[day]?.closed && d.dayHours[day].kind !== 'sunday' ? (
                  <div className="mt-1.5 text-[12.5px] font-medium text-accent">Store closed{d.dayHours[day].name ? ` · ${d.dayHours[day].name}` : ''}</div>
                ) : d.dayHours[day]?.kind === 'special' ? (
                  <div className="mt-1.5 text-[12.5px]">
                    <span className="font-medium">{d.dayHours[day].name}:</span> store open {fmtMinutesOfDay(d.dayHours[day].open!)}–{fmtMinutesOfDay(d.dayHours[day].close!)}
                  </div>
                ) : null}
                {!d.dayHours[day]?.closed && promosOn(day, d.promos).map((p) => <PromoNote key={p.id} p={p} />)}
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
                {wx && <WeatherLine day={wx} className="mt-2.5" />}
                {tip && <div className="mt-1.5 text-[12.5px] font-medium text-accent">{tip}</div>}
              </section>
            )
          })}
        </div>
      )}
    </div>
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
  const { me } = useApp()
  const paidAllowed = canHavePaidTimeOff(me.user)
  const tomorrow = addDays(localToday(), 1)
  const [startDate, setStart] = useState(tomorrow)
  const [endDate, setEnd] = useState(tomorrow)
  const [type, setType] = useState<'paid' | 'unpaid'>('unpaid')
  const [note, setNote] = useState('')
  const save = useAction(() => api('/time-off', { body: { startDate, endDate, type: paidAllowed ? type : 'unpaid', note } }))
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
        {paidAllowed ? (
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
        ) : (
          <div className="text-[12px] text-muted">This request is for unpaid time off. Paid time off is for managers and above.</div>
        )}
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
