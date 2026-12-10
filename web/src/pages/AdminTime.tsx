// Manager admin time (docs/manager-admin-time.md): the store manager's own page (clock in for work away from the
// shop, the weekly table, totals next to Touchpoint in-shop hours), and the regional manager's review panel.
import { useState } from 'react'
import { WEEK_STATUS_LABEL, type WeekStatus } from '../../../shared/adminTime'
import { addDays, fmtDate, fmtDuration, fmtTimeIn, mondayOf, utcToZoned } from '../../../shared/dates'
import { api, useAction, useApi } from '../lib/api'
import { fromTimeInput, toTimeInput, useWeekParam } from '../lib/util'
import { Button, cx, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Panel, Pill, Row, Stat, Textarea, toast, type Status } from '../ui/kit'
import { WeekPicker } from '../ui/WeekPicker'

interface Entry {
  id: number
  date: string
  inAt: number
  outAt: number | null
  minutes: number
  note: string
  live: boolean
  open: boolean
  overlapMinutes: number
  overlaps: boolean
  addedLater: boolean
  createdAt: number
}

export interface AdminWeek {
  person: { id: number; name: string; storeId: number; storeName: string }
  timezone: string
  week: string
  days: string[]
  today: string
  entries: Entry[]
  totals: { adminMinutes: number; days: number; inShopMinutes: number | null; importedThrough: string | null; importCoversWeek: boolean; combinedMinutes: number | null; overlaps: number }
  status: WeekStatus
  approval: { at: number; minutes: number; by: string | null } | null
}

interface MyWeek extends AdminWeek {
  clockedIn: { id: number; since: number; note: string } | null
  forgotten: { id: number; date: string; inAt: number; note: string } | null
}

const STATUS_PILL: Record<WeekStatus, Status> = { none: 'neutral', open: 'pending', this_week: 'neutral', waiting: 'pending', approved: 'success' }
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
/** Admin weeks run Monday through Sunday. */
const fmtWeek = (w: string) => `${fmtDate(w)} – ${fmtDate(addDays(w, 6))}`
const BACK = 'The week goes back to your regional manager for approval.'

export function statusText(w: Pick<AdminWeek, 'status' | 'approval'>) {
  return w.status === 'approved' && w.approval ? `Approved by ${w.approval.by ?? '?'} on ${fmtDate(day(w.approval.at))}` : WEEK_STATUS_LABEL[w.status]
}

export function AdminTimePage() {
  const [week, setWeek] = useWeekParam()
  const q = useApi<MyWeek>(`/admin-time/me?week=${week}`, { refetchInterval: 60_000 })
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState<{ date: string; entry?: Entry | { id: number; date: string; inAt: number; outAt: null; note: string }; finish?: boolean } | null>(null)
  const clockIn = useAction(() => api<{ reopened: boolean }>('/admin-time/clock-in', { body: { note } }))
  const clockOut = useAction(() => api<{ reopened: boolean }>('/admin-time/clock-out', { body: {} }))
  const d = q.data
  if (q.isLoading || !d) return <Loading />
  const tz = d.timezone
  const thisWeek = d.week === mondayOf(d.today)

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Admin time"
        subtitle={`${d.person.storeName} · work away from the shop: ordering, interviews, bank runs, meetings, training`}
        actions={<WeekPicker week={week} onChange={setWeek} back={12} ahead={0} />}
      />

      <div className="mb-4 flex flex-col gap-3">
        {d.forgotten && (
          <Notice action={<Button size="sm" variant="primary" onClick={() => setEditing({ date: d.forgotten!.date, entry: { ...d.forgotten!, outAt: null }, finish: true })}>Set finish time</Button>}>
            You're still clocked in from {fmtDate(d.forgotten.date, true)} at {fmtTimeIn(d.forgotten.inAt, tz)}. Set the time you actually finished.
          </Notice>
        )}
        {thisWeek && !d.forgotten && (
          <Panel>
            {d.clockedIn ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] font-medium">On the clock since {fmtTimeIn(d.clockedIn.since, tz)}</div>
                  <div className="text-[13px] text-muted">{d.clockedIn.note}</div>
                </div>
                <div className="flex gap-2">
                  <Button onClick={() => setEditing({ date: d.today, entry: d.entries.find((e) => e.id === d.clockedIn!.id) })}>Edit note</Button>
                  <Button variant="primary" loading={clockOut.isPending} onClick={() => clockOut.mutate(undefined, { onSuccess: (r) => toast(r.reopened ? `Clocked out. ${BACK}` : 'Clocked out.'), onError: (e) => toast(e.message) })}>
                    Clock out
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <Field label="What are you working on?">
                    <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Weekly order and invoices" />
                  </Field>
                </div>
                <Button
                  variant="primary"
                  icon="clock"
                  disabled={!note.trim()}
                  loading={clockIn.isPending}
                  onClick={() => clockIn.mutate(undefined, { onSuccess: (r) => (setNote(''), toast(r.reopened ? `Clocked in. ${BACK}` : 'Clocked in for admin work.')), onError: (e) => toast(e.message) })}
                >
                  Clock in
                </Button>
              </div>
            )}
          </Panel>
        )}
      </div>

      <AdminWeekView w={d} onAdd={(date) => setEditing({ date })} onEdit={(e) => setEditing({ date: e.date, entry: e })} />
      {editing && <EntryModal tz={tz} today={d.today} approved={d.status === 'approved'} {...editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function Notice({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: '3px solid var(--accent)' }}>
      <div className="min-w-0">{children}</div>
      {action}
    </div>
  )
}

/** The weekly table and totals. Read-only unless onAdd/onEdit are given. */
export function AdminWeekView({ w, onAdd, onEdit }: { w: AdminWeek; onAdd?: (date: string) => void; onEdit?: (e: Entry) => void }) {
  const tz = w.timezone
  const t = w.totals
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Pill status={STATUS_PILL[w.status]} size="md">
          {statusText(w)}
        </Pill>
        {t.overlaps > 0 && <Pill status="accent">{t.overlaps} overlap{t.overlaps === 1 ? 's' : ''} in-store time</Pill>}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Admin hours" value={fmtDuration(t.adminMinutes)} sub={w.approval && w.approval.minutes !== t.adminMinutes ? `${fmtDuration(w.approval.minutes)} approved` : undefined} />
        <Stat label="Days with admin time" value={t.days} />
        <Stat label="In-shop hours" value={t.inShopMinutes == null ? '—' : fmtDuration(t.inShopMinutes)} sub={t.inShopMinutes == null ? 'Touchpoint timecards not imported yet' : t.importCoversWeek ? 'From Touchpoint' : `Touchpoint through ${fmtDate(t.importedThrough!, true)}`} />
        <Stat label="Combined" value={t.combinedMinutes == null ? '—' : fmtDuration(t.combinedMinutes)} sub={t.combinedMinutes == null ? 'Waiting for in-shop hours' : undefined} />
      </div>
      <div className="flex flex-col gap-2">
        {w.days.map((date) => {
          const es = w.entries.filter((e) => e.date === date)
          const total = es.reduce((a, e) => a + e.minutes, 0)
          const canAdd = onAdd && date <= w.today
          if (!es.length && !canAdd) return null
          return (
            <section key={date} className={cx('rounded-xl border border-line bg-surface p-3.5', date === w.today && 'border-[color-mix(in_srgb,var(--accent)_40%,transparent)]')}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-[14px] font-medium">
                  {fmtDate(date, true)}
                  {date === w.today && <span className="ml-2 text-[12px] font-medium text-accent">Today</span>}
                </div>
                <div className="flex items-center gap-2">
                  {total > 0 && <span className="text-[13px] tabular-nums text-muted">{fmtDuration(total)}</span>}
                  {canAdd && (
                    <Button size="sm" variant="ghost" icon="plus" onClick={() => onAdd(date)}>
                      Add
                    </Button>
                  )}
                </div>
              </div>
              {es.length > 0 && (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {es.map((e) => (
                    <li key={e.id}>
                      <button
                        type="button"
                        disabled={!onEdit}
                        onClick={() => onEdit?.(e)}
                        className={cx('flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2 text-left text-[13px]', onEdit && 'cursor-pointer hover:bg-hover')}
                      >
                        <span className="font-medium tabular-nums">
                          {fmtTimeIn(e.inAt, tz)} – {e.outAt == null ? 'now' : fmtTimeIn(e.outAt, tz)}
                        </span>
                        <span className="tabular-nums text-muted">{fmtDuration(e.minutes)}</span>
                        <span className="min-w-0 flex-1 text-ink">{e.note}</span>
                        {e.overlaps && <Pill status="accent">Overlaps in-store time ({e.overlapMinutes} min)</Pill>}
                        {e.addedLater && <Pill status="neutral">Added {fmtDate(day(e.createdAt))}</Pill>}
                        {e.open && <Pill status="pending">Clocked in</Pill>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
        {!w.entries.length && !onAdd && <Empty title="No admin time this week" icon="clock" />}
      </div>
    </div>
  )
}

function EntryModal({
  tz,
  today,
  approved,
  date,
  entry,
  finish,
  onClose,
}: {
  tz: string
  today: string
  approved: boolean
  date: string
  entry?: { id: number; date: string; inAt: number; outAt: number | null; note: string }
  finish?: boolean
  onClose: () => void
}) {
  const mins = (ms: number) => (utcToZoned(ms, tz).date > date ? 1440 : utcToZoned(ms, tz).minutes)
  const [start, setStart] = useState(entry ? toTimeInput(mins(entry.inAt)) : '')
  const [end, setEnd] = useState(entry?.outAt ? toTimeInput(mins(entry.outAt)) : '')
  const [note, setNote] = useState(entry?.note ?? '')
  const inMinutes = fromTimeInput(start)
  const outMinutes = end ? (end === '00:00' && start !== '00:00' ? 1440 : fromTimeInput(end)) : null
  const save = useAction(() =>
    entry
      ? api<{ reopened: boolean }>(`/admin-time/entries/${entry.id}`, { method: 'PATCH', body: { inMinutes, outMinutes, note } })
      : api<{ reopened: boolean }>('/admin-time/entries', { body: { date, inMinutes, outMinutes, note } }),
  )
  const del = useAction(() => api<{ reopened: boolean }>(`/admin-time/entries/${entry!.id}`, { method: 'DELETE' }))
  const done = (msg: string) => (r: { reopened: boolean }) => (toast(r.reopened ? `${msg} ${BACK}` : msg), onClose())
  const canLeaveOpen = date === today && (!entry || entry.outAt == null) && !finish
  const valid = Number.isFinite(inMinutes) && note.trim() && (outMinutes != null ? Number.isFinite(outMinutes) : canLeaveOpen)
  return (
    <Modal
      open
      onClose={onClose}
      title={`${finish ? 'Set finish time' : entry ? 'Edit admin time' : 'Add admin time'} · ${fmtDate(date, true)}`}
      footer={
        <>
          {entry && !finish && (
            <Button variant="ghost" className="mr-auto" loading={del.isPending} onClick={() => del.mutate(undefined, { onSuccess: done('Admin time deleted.') })}>
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: done('Saved.') })}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Clock in">
            <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Clock out" hint={canLeaveOpen ? 'Leave empty if you’re still working.' : undefined}>
            <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <Field label="What did you work on?">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {approved && <p className="text-[12.5px] text-muted">This week is approved. Changing or deleting time sends it back to your regional manager for approval.</p>}
        <ErrorNote error={save.error ?? del.error} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Regional manager: Manager admin time panel (Regional page)
// ---------------------------------------------------------------------------

interface ReviewRow {
  userId: number
  name: string
  storeId: number
  storeName: string
  week: string
  adminMinutes: number
  status: WeekStatus
}

export function AdminTimePanel() {
  const q = useApi<{ toApprove: number; rows: ReviewRow[] }>('/admin-time/review')
  const [open, setOpen] = useState<ReviewRow | null>(null)
  const [showAll, setShowAll] = useState(false)
  if (!q.data) return null
  const ORDER: Record<WeekStatus, number> = { waiting: 0, open: 1, this_week: 2, approved: 3, none: 4 }
  const rows = (showAll ? q.data.rows : q.data.rows.filter((r) => r.status !== 'approved')).slice().sort((a, b) => ORDER[a.status] - ORDER[b.status])
  return (
    <Panel
      className="mt-5"
      title={
        <span className="flex items-center gap-2">
          Manager admin time {q.data.toApprove > 0 && <Pill status="pending">{q.data.toApprove} to approve</Pill>}
        </span>
      }
      actions={
        q.data.rows.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Hide approved' : 'Show approved'}
          </Button>
        )
      }
    >
      {!rows.length ? (
        <p className="text-[13px] text-muted">{q.data.rows.length ? 'Nothing waiting. Every week with admin time is approved.' : 'No admin time in the last 4 weeks.'}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <Row
              key={`${r.userId}-${r.week}`}
              attention={r.status === 'waiting'}
              onClick={() => setOpen(r)}
              title={`${r.name} · ${r.storeName}`}
              meta={`Week of ${fmtWeek(r.week)} · ${fmtDuration(r.adminMinutes)} admin · ${WEEK_STATUS_LABEL[r.status]}`}
              actions={
                <Button size="sm" variant={r.status === 'waiting' ? 'primary' : undefined} onClick={() => setOpen(r)}>
                  {r.status === 'waiting' ? 'Review & approve' : 'View'}
                </Button>
              }
            />
          ))}
        </div>
      )}
      {open && <ReviewModal row={open} onClose={() => setOpen(null)} />}
    </Panel>
  )
}

function ReviewModal({ row, onClose }: { row: ReviewRow; onClose: () => void }) {
  const q = useApi<AdminWeek>(`/admin-time/people/${row.userId}?week=${row.week}`)
  const approve = useAction(() => api('/admin-time/approve', { body: { userId: row.userId, week: row.week } }))
  const w = q.data
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`${row.name} · admin time, week of ${fmtWeek(row.week)}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {w?.status === 'waiting' && (
            <Button variant="primary" loading={approve.isPending} onClick={() => approve.mutate(undefined, { onSuccess: () => (toast(`Approved ${row.name}'s admin time.`), onClose()) })}>
              Approve week
            </Button>
          )}
        </>
      }
    >
      {!w ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-3">
          <AdminWeekView w={w} />
          {w.status === 'this_week' && <p className="text-[12.5px] text-muted">Approve after the week ends (Sunday, {fmtDate(addDays(w.week, 6))}).</p>}
          <ErrorNote error={approve.error} />
        </div>
      )}
    </Modal>
  )
}
