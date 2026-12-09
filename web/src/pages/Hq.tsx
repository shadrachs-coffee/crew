import { useEffect, useState } from 'react'
import { addDays, fmtDate, fmtDuration, fmtTimeIn } from '../../../shared/dates'
import { api, useAction, useApi } from '../lib/api'
import { fromTimeInput, localToday, useWeekParam } from '../lib/util'
import { Button, cx, Empty, ErrorNote, Field, IconButton, Input, Loading, Modal, PageHeader, Panel, Pill, Segmented, Textarea, toast } from '../ui/kit'
import { WeekPicker } from '../ui/WeekPicker'

interface Loc {
  lat: number
  lon: number
}
interface HqSession {
  date: string
  inId: number
  outId: number | null
  inAt: number
  outAt: number | null
  minutes: number
  open: boolean
  missed: boolean
  selfEntered: boolean
  inLocation: Loc | null
  outLocation: Loc | null
}
interface HqWeek {
  store: { id: number; name: string; timezone: string }
  week: string
  days: string[]
  today: string
  clockedIn: { since: number; inId: number } | null
  sessions: HqSession[]
  forgotten: HqSession[]
  notes: Record<string, string>
  timeOff: { id: number; startDate: string; endDate: string; type: 'paid' | 'unpaid'; note: string | null }[]
  teamOut: { userId: number; name: string; firstName: string; startDate: string; endDate: string; backOn: string }[]
  workedMinutes: number
  overtimeThreshold: number
  overtime: '' | 'near' | 'over'
  approved: boolean
}

const range = (a: string, b: string) => (a === b ? fmtDate(a, true) : `${fmtDate(a, true)} – ${fmtDate(b, true)}`)
const mapLink = (l: Loc) => `https://www.google.com/maps?q=${l.lat},${l.lon}`

/** Asks the browser where we are, briefly. Clocking in never waits on it or fails because of it. */
function currentLocation(): Promise<Loc | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 5 * 60_000 },
    )
  })
}

// ---------------------------------------------------------------------------
// My week (everyone at Headquarters)
// ---------------------------------------------------------------------------

export function HqWeekPage() {
  const [week, setWeek] = useWeekParam()
  const q = useApi<HqWeek>(`/hq/week?week=${week}`, { refetchInterval: 60_000 })
  const [adding, setAdding] = useState<string | null>(null)
  const [closing, setClosing] = useState<HqSession | null>(null)
  const [loggingOff, setLoggingOff] = useState(false)
  const clock = useAction(async (action: 'clock_in' | 'clock_out') => {
    const loc = await currentLocation()
    return api<{ located: boolean }>('/hq/clock', { body: { action, ...(loc ?? {}) } })
  })
  const remove = useAction((inId: number) => api(`/hq/entries/${inId}`, { method: 'DELETE' }))
  const cancelOff = useAction((id: number) => api(`/hq/time-off/${id}/cancel`, { method: 'POST' }))

  const d = q.data
  if (q.isLoading || !d) return <Loading />
  const tz = d.store.timezone

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="My week"
        subtitle={`${d.store.name} · ${fmtDuration(d.workedMinutes)} this week${d.approved ? ' · approved' : ''}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <WeekPicker week={week} onChange={setWeek} back={8} ahead={8} />
            <Button icon="plane" onClick={() => setLoggingOff(true)}>
              Log time off
            </Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-col gap-2">
        {d.overtime && (
          <Notice tone={d.overtime === 'over' ? 'accent' : 'warning'}>
            {d.overtime === 'over'
              ? `You're over ${d.overtimeThreshold / 60} hours this week (${fmtDuration(d.workedMinutes)}). Anything more is overtime.`
              : `You're at ${fmtDuration(d.workedMinutes)} this week. Overtime starts at ${d.overtimeThreshold / 60} hours.`}
          </Notice>
        )}
        {d.forgotten.map((s) => (
          <Notice key={s.inId} tone="accent" action={<Button size="sm" onClick={() => setClosing(s)}>Add clock-out</Button>}>
            You're still clocked in from {fmtDate(s.date, true)} at {fmtTimeIn(s.inAt, tz)}. Add the time you left.
          </Notice>
        ))}
        {d.teamOut.length > 0 && (
          <Notice tone="info">
            <div className="font-medium">Out this week</div>
            {d.teamOut.map((t) => (
              <div key={`${t.userId}-${t.startDate}`}>
                {t.name}: {range(t.startDate, t.endDate)} · back {fmtDate(t.backOn, true)}
              </div>
            ))}
          </Notice>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {d.days.map((day) => (
          <DayCard
            key={day}
            day={day}
            data={d}
            onClock={(a) =>
              clock.mutate(a, {
                onSuccess: (r) => toast(`${a === 'clock_in' ? 'Clocked in' : 'Clocked out'}${r.located ? '' : ' (location not shared)'}.`),
                onError: (e) => toast(e.message),
              })
            }
            clocking={clock.isPending}
            onAdd={() => setAdding(day)}
            onRemove={(inId) => remove.mutate(inId, { onSuccess: () => toast('Time removed.'), onError: (e) => toast(e.message) })}
            onCancelOff={(id) => cancelOff.mutate(id, { onSuccess: () => toast('Time off removed.'), onError: (e) => toast(e.message) })}
          />
        ))}
      </div>

      {adding && <AddTimeModal date={adding} onClose={() => setAdding(null)} />}
      {closing && <CloseModal session={closing} tz={tz} onClose={() => setClosing(null)} />}
      {loggingOff && <TimeOffModal onClose={() => setLoggingOff(false)} />}
    </div>
  )
}

function Notice({ tone, children, action }: { tone: 'info' | 'warning' | 'accent'; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: `3px solid var(--${tone === 'accent' ? 'accent' : `status-${tone}`})`, borderRadius: 0 }}>
      <div className="min-w-0">{children}</div>
      {action}
    </div>
  )
}

function DayCard({
  day,
  data: d,
  onClock,
  clocking,
  onAdd,
  onRemove,
  onCancelOff,
}: {
  day: string
  data: HqWeek
  onClock: (a: 'clock_in' | 'clock_out') => void
  clocking: boolean
  onAdd: () => void
  onRemove: (inId: number) => void
  onCancelOff: (id: number) => void
}) {
  const tz = d.store.timezone
  const isToday = day === d.today
  const future = day > d.today
  const sessions = d.sessions.filter((s) => s.date === day)
  const total = sessions.reduce((a, s) => a + s.minutes, 0)
  const myOff = d.timeOff.find((t) => t.startDate <= day && day <= t.endDate)
  const othersOff = d.teamOut.filter((t) => t.startDate <= day && day <= t.endDate)

  return (
    <section
      className={cx('rounded-xl border bg-surface p-3.5', future && !myOff && 'opacity-80')}
      style={isToday ? { background: 'var(--accent-wash)', borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' } : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[14.5px] font-medium">
          {fmtDate(day, true)}
          {isToday && <span className="ml-2 text-[12px] font-medium text-accent">Today</span>}
        </div>
        <div className="flex items-center gap-2">
          {myOff && (
            <>
              <Pill status={myOff.type === 'paid' ? 'success-alt' : 'neutral'}>{myOff.type === 'paid' ? 'Paid time off' : 'Unpaid time off'}</Pill>
              {!d.approved && <IconButton icon="x" label="Remove this time off" onClick={() => onCancelOff(myOff.id)} />}
            </>
          )}
          {total > 0 && <span className="text-[13px] tabular-nums text-muted">{fmtDuration(total)}</span>}
        </div>
      </div>
      {myOff?.note && <div className="mt-1 text-[12.5px] text-muted">{myOff.note}</div>}
      {othersOff.map((t) => (
        <div key={t.userId} className="mt-1 text-[12.5px] text-muted">
          {t.firstName} is out · back {fmtDate(t.backOn, true)}
        </div>
      ))}

      {sessions.length > 0 && (
        <div className="mt-2 flex flex-col gap-1">
          {sessions.map((s) => (
            <div key={s.inId} className="flex items-center gap-2 text-[13.5px] tabular-nums">
              <span>
                {fmtTimeIn(s.inAt, tz)} – {s.outAt ? fmtTimeIn(s.outAt, tz) : s.missed ? 'no clock-out' : 'now'}
              </span>
              <span className="text-muted">{fmtDuration(s.minutes)}</span>
              {s.selfEntered && <Pill status="pending">Added later</Pill>}
              {s.open && !s.missed && <Pill status="info">Clocked in</Pill>}
              {s.selfEntered && !s.open && !d.approved && <IconButton icon="x" label="Remove this time" onClick={() => onRemove(s.inId)} className="ml-auto" />}
            </div>
          ))}
        </div>
      )}

      {!future && !d.approved && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {isToday &&
            (d.clockedIn ? (
              <Button variant="primary" icon="clock" loading={clocking} onClick={() => onClock('clock_out')}>
                Clock out
              </Button>
            ) : (
              <Button variant="primary" icon="clock" loading={clocking} onClick={() => onClock('clock_in')}>
                Clock in
              </Button>
            ))}
          <Button variant="ghost" size="sm" icon="plus" onClick={onAdd}>
            Add time
          </Button>
        </div>
      )}

      <NoteBox day={day} initial={d.notes[day] ?? ''} />
    </section>
  )
}

function NoteBox({ day, initial }: { day: string; initial: string }) {
  const [text, setText] = useState(initial)
  const [open, setOpen] = useState(!!initial)
  useEffect(() => {
    setText(initial)
    setOpen(!!initial)
  }, [initial])
  const save = useAction((note: string) => api('/hq/notes', { method: 'PUT', body: { date: day, note } }))
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 cursor-pointer text-[12.5px] text-faint hover:text-ink">
        + Add a note
      </button>
    )
  return (
    <Textarea
      className="mt-2.5"
      rows={2}
      value={text}
      placeholder="Notes for the day"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== initial.trim() && save.mutate(text, { onSuccess: () => toast(text.trim() ? 'Note saved.' : 'Note removed.'), onError: (e) => toast(e.message) })}
    />
  )
}

function AddTimeModal({ date, onClose }: { date: string; onClose: () => void }) {
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('17:00')
  const inMinutes = fromTimeInput(start)
  const outMinutes = fromTimeInput(end)
  const save = useAction(() => api('/hq/entries', { body: { date, inMinutes, outMinutes } }))
  const bad = !(outMinutes > inMinutes)
  return (
    <Modal
      open
      onClose={onClose}
      title={`Add time · ${fmtDate(date, true)}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={bad} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Time added.')) })}>
            Add time
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="In">
            <Input type="time" step={300} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Out" hint={!bad ? fmtDuration(outMinutes - inMinutes) : undefined}>
            <Input type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <div className="text-[12px] text-muted">Time you add shows as “Added later” when your hours are approved.</div>
        <ErrorNote error={save.error ?? (bad ? 'The out time must be after the in time.' : null)} />
      </div>
    </Modal>
  )
}

function CloseModal({ session, tz, onClose }: { session: HqSession; tz: string; onClose: () => void }) {
  const [end, setEnd] = useState('17:00')
  const outMinutes = fromTimeInput(end)
  const save = useAction(() => api(`/hq/entries/${session.inId}/close`, { body: { outMinutes } }))
  return (
    <Modal
      open
      onClose={onClose}
      title="Add your clock-out"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Clock-out added.')) })}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="text-[13.5px] text-muted">
          You clocked in {fmtDate(session.date, true)} at {fmtTimeIn(session.inAt, tz)}. When did you leave?
        </div>
        <Field label="Out">
          <Input type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}

export function TimeOffModal({ onClose }: { onClose: () => void }) {
  const today = localToday()
  const [startDate, setStart] = useState(addDays(today, 1))
  const [endDate, setEnd] = useState(addDays(today, 1))
  const [type, setType] = useState<'paid' | 'unpaid'>('paid')
  const [note, setNote] = useState('')
  const save = useAction(() => api('/hq/time-off', { body: { startDate, endDate, type, note } }))
  return (
    <Modal
      open
      onClose={onClose}
      title="Log time off"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!startDate || endDate < startDate} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Time off added.')) })}>
            Add time off
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day off">
            <Input type="date" value={startDate} onChange={(e) => (setStart(e.target.value), e.target.value > endDate && setEnd(e.target.value))} />
          </Field>
          <Field label="Last day off">
            <Input type="date" value={endDate} min={startDate} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <Field label="Type">
          <Segmented
            value={type}
            onChange={setType}
            options={[
              { value: 'paid', label: 'Paid' },
              { value: 'unpaid', label: 'Unpaid' },
            ]}
          />
        </Field>
        <Field label="Note (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Only you and the HQ approver see this" />
        </Field>
        <div className="text-[12px] text-muted">It's approved right away. Everyone at Headquarters sees that you're out and when you're back, not whether it's paid.</div>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// My time off (Headquarters): recorded, not requested
// ---------------------------------------------------------------------------

interface HqTimeOffRow {
  id: number
  startDate: string
  endDate: string
  type: 'paid' | 'unpaid'
  note: string | null
  days: number
}

export function HqTimeOffPage() {
  const q = useApi<{ today: string; upcoming: HqTimeOffRow[]; past: HqTimeOffRow[] }>('/hq/time-off')
  const [logging, setLogging] = useState(false)
  const cancel = useAction((id: number) => api(`/hq/time-off/${id}/cancel`, { method: 'POST' }))
  const d = q.data
  if (q.isLoading || !d) return <Loading />
  const row = (t: HqTimeOffRow, canRemove: boolean) => (
    <div key={t.id} className="flex items-center gap-3 border-b border-line py-2.5 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium">{range(t.startDate, t.endDate)}</div>
        <div className="text-[12.5px] text-muted">
          {t.days} {t.days === 1 ? 'day' : 'days'}
          {t.note ? ` · ${t.note}` : ''}
        </div>
      </div>
      <Pill status={t.type === 'paid' ? 'success-alt' : 'neutral'}>{t.type === 'paid' ? 'Paid' : 'Unpaid'}</Pill>
      {canRemove && <IconButton icon="x" label="Remove this time off" onClick={() => cancel.mutate(t.id, { onSuccess: () => toast('Time off removed.'), onError: (e) => toast(e.message) })} />}
    </div>
  )
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Time off"
        subtitle="Headquarters · approved as soon as you add it"
        actions={
          <Button variant="primary" icon="plane" onClick={() => setLogging(true)}>
            Log time off
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <Panel title="Coming up">{d.upcoming.length ? d.upcoming.map((t) => row(t, t.startDate > d.today)) : <Empty title="No time off coming up" icon="plane" />}</Panel>
        {d.past.length > 0 && <Panel title="Last 90 days">{d.past.map((t) => row(t, false))}</Panel>}
      </div>
      {logging && <TimeOffModal onClose={() => setLogging(false)} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// HQ timesheets (Corey approves; admins can look)
// ---------------------------------------------------------------------------

interface HqTimesheetRow {
  userId: number
  name: string
  workedMinutes: number
  byDay: number[]
  sessions: HqSession[]
  selfEnteredCount: number
  openCount: number
  missedCount: number
  timeOff: { startDate: string; endDate: string; type: 'paid' | 'unpaid'; note: string | null }[]
  notes: Record<string, string>
  approved: { at: number; minutes: number; by: string | null } | null
}
interface HqTimesheet {
  store: { id: number; name: string; timezone: string }
  week: string
  days: string[]
  rows: HqTimesheetRow[]
  overtimeThreshold: number
  canApprove: boolean
  approverName: string | null
}

export function HqTimesheetsPage() {
  const [week, setWeek] = useWeekParam()
  const q = useApi<HqTimesheet>(`/hq/timesheets?week=${week}`)
  const approve = useAction((v: { userIds: number[]; reopen?: boolean }) => api<{ approved?: number }>('/hq/timesheets/approve', { body: { week, ...v } }))
  const d = q.data
  if (q.isLoading || !d) return <Loading />
  const tz = d.store.timezone
  const ready = d.rows.filter((r) => !r.approved && r.openCount === 0 && r.workedMinutes > 0)

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="HQ timesheets"
        subtitle={d.canApprove ? 'Headquarters · you approve these hours' : `Headquarters · ${d.approverName ?? 'the HQ approver'} approves these hours`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <WeekPicker week={week} onChange={setWeek} back={12} ahead={1} />
            <a className="inline-flex" href={`/api/payroll/export?storeId=${d.store.id}&from=${week}&to=${addDays(week, 6)}`}>
              <Button icon="download">Export approved</Button>
            </a>
            {d.canApprove && ready.length > 0 && (
              <Button variant="primary" icon="check" loading={approve.isPending} onClick={() => approve.mutate({ userIds: ready.map((r) => r.userId) }, { onSuccess: (r) => toast(`Approved ${r.approved} timesheets.`), onError: (e) => toast(e.message) })}>
                Approve all ready ({ready.length})
              </Button>
            )}
          </div>
        }
      />
      {d.rows.length === 0 ? (
        <Empty title="Nobody at Headquarters yet" icon="users" />
      ) : (
        <div className="flex flex-col gap-3">
          {d.rows.map((r) => (
            <Panel
              key={r.userId}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {r.name}
                  <span className="text-[13px] font-normal tabular-nums text-muted">{fmtDuration(r.workedMinutes)}</span>
                  {r.workedMinutes > d.overtimeThreshold && <Pill status="accent">Overtime</Pill>}
                  {r.selfEnteredCount > 0 && <Pill status="pending">{r.selfEnteredCount} added later</Pill>}
                  {r.missedCount > 0 ? <Pill status="warning">Missing a clock-out</Pill> : r.openCount > 0 && <Pill status="info">Clocked in now</Pill>}
                  {r.approved && <Pill status="success">Approved{r.approved.by ? ` by ${r.approved.by}` : ''}</Pill>}
                </span>
              }
              actions={
                d.canApprove &&
                (r.approved ? (
                  <Button size="sm" onClick={() => approve.mutate({ userIds: [r.userId], reopen: true }, { onSuccess: () => toast('Reopened.') })}>
                    Reopen
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" disabled={r.openCount > 0} onClick={() => approve.mutate({ userIds: [r.userId] }, { onSuccess: () => toast('Approved.'), onError: (e) => toast(e.message) })}>
                    Approve
                  </Button>
                ))
              }
            >
              <div className="grid grid-cols-7 gap-1 text-center text-[12px]">
                {d.days.map((day, i) => {
                  const off = r.timeOff.find((t) => t.startDate <= day && day <= t.endDate)
                  return (
                    <div key={day} className="rounded-lg bg-sunken/50 px-1 py-1.5">
                      <div className="text-faint">{fmtDate(day, true).split(',')[0]}</div>
                      <div className="font-medium tabular-nums">{r.byDay[i] ? fmtDuration(r.byDay[i]) : off ? (off.type === 'paid' ? 'PTO' : 'Off') : '—'}</div>
                    </div>
                  )
                })}
              </div>
              {r.sessions.length > 0 && (
                <div className="mt-3 flex flex-col gap-1 text-[12.5px]">
                  {r.sessions.map((s) => (
                    <div key={s.inId} className="flex flex-wrap items-center gap-x-2 tabular-nums text-muted">
                      <span className="w-20 text-ink">{fmtDate(s.date, true).split(',')[0]}</span>
                      <span>
                        {fmtTimeIn(s.inAt, tz)} – {s.outAt ? fmtTimeIn(s.outAt, tz) : s.missed ? 'no clock-out' : 'now'} · {fmtDuration(s.minutes)}
                      </span>
                      {s.selfEntered && <Pill status="pending">Added later</Pill>}
                      {s.inLocation && (
                        <a className="text-accent hover:underline" href={mapLink(s.inLocation)} target="_blank" rel="noreferrer">
                          In location
                        </a>
                      )}
                      {s.outLocation && (
                        <a className="text-accent hover:underline" href={mapLink(s.outLocation)} target="_blank" rel="noreferrer">
                          Out location
                        </a>
                      )}
                      {!s.selfEntered && !s.inLocation && <span className="text-faint">no location</span>}
                    </div>
                  ))}
                </div>
              )}
              {(Object.keys(r.notes).length > 0 || r.timeOff.length > 0) && (
                <div className="mt-3 flex flex-col gap-1 border-t border-line pt-2 text-[12.5px] text-muted">
                  {r.timeOff.map((t) => (
                    <div key={t.startDate}>
                      {t.type === 'paid' ? 'Paid' : 'Unpaid'} time off: {range(t.startDate, t.endDate)}
                      {t.note ? ` · ${t.note}` : ''}
                    </div>
                  ))}
                  {Object.entries(r.notes)
                    .sort()
                    .map(([day, note]) => (
                      <div key={day}>
                        <span className="text-ink">{fmtDate(day, true).split(',')[0]}:</span> {note}
                      </div>
                    ))}
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
      <ErrorNote error={approve.error} />
    </div>
  )
}
