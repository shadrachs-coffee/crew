import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import {
  ALERT_KIND_LABEL,
  dayHoursText,
  DEFAULT_CLOSE,
  DEFAULT_OPEN,
  validateException,
  validateRegular,
  WEEKDAY_LONG,
  type AlertKind,
  type DayHours,
  type ExceptionType,
  type HoursLimits,
  type RegularDay,
  type StoreException,
} from '../../../shared/calendar'
import { addDays, fmtDate, fmtMinutesOfDay, fmtWeek, mondayOf } from '../../../shared/dates'
import { type Promo } from '../../../shared/promos'
import { ManagePromos, PromoList, PromoPill } from './Promos'
import { useApp } from '../App'
import { api, useAction, useApi } from '../lib/api'
import { fromTimeInput, toTimeInput } from '../lib/util'
import { Button, cx, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Panel, Pill, Row, Select, Textarea, toast } from '../ui/kit'

interface Alert {
  id: number
  kind: AlertKind
  text: string
  relatedDate: string | null
  createdAt: number
  from: string | null
  acknowledgedAt: number | null
  acknowledgedBy: string | null
}

interface StoreCalendar {
  store: { id: number; name: string }
  today: string
  canEdit: boolean
  limits: HoursLimits
  regular: RegularDay[]
  exceptions: StoreException[]
  upcoming: DayHours[]
  promos: Promo[]
  alerts: Alert[]
  affected: { week: string; count: number }[]
}

interface Manage {
  stores: { id: number; name: string }[]
  today: string
  exceptions: (StoreException & { storeIds: number[]; canRemove: boolean })[]
}

const t = (m: number) => fmtMinutesOfDay(m)
const fmtStamp = (ms: number) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const range = (a: string, b: string) => (a === b ? fmtDate(a, true) : `${fmtDate(a, true)} – ${fmtDate(b, true)}`)
const exceptionHours = (e: StoreException) => (e.type === 'closed' ? 'Closed all day' : `Special hours ${t(e.openMin!)}–${t(e.closeMin!)}`)

// ---------------------------------------------------------------------------
// Store calendar page (editable for regional managers and admins)
// ---------------------------------------------------------------------------

export function StoreCalendarPage() {
  const { store, isOverseer } = useApp()
  const q = useApi<StoreCalendar>(store ? `/calendar?storeId=${store.id}` : null)
  const manage = useApi<Manage>(isOverseer ? '/calendar/manage' : null)
  const [adding, setAdding] = useState(false)
  if (!store) return <Empty title="No store assigned">Ask an admin to assign you to a store.</Empty>
  if (q.isLoading || !q.data) return <Loading />
  const d = q.data

  return (
    <div className="animate-fade-in">
      <PageHeader
        title={d.canEdit ? 'Hours & events' : 'Store calendar'}
        subtitle={d.canEdit ? `${store.name} · regular hours, holidays, special hours and promo days` : `${store.name} · set by your regional manager`}
        actions={d.canEdit ? <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add holiday or special hours</Button> : undefined}
      />
      <div className="flex flex-col gap-5">
        <AffectedPanel affected={d.affected} />
        <Panel title="Regular hours">{d.canEdit ? <RegularHoursForm key={store.id} storeId={store.id} initial={d.regular} myStores={manage.data?.stores ?? []} /> : <RegularHoursTable regular={d.regular} />}</Panel>
        {d.canEdit && manage.data ? (
          <ManageExceptions data={manage.data} />
        ) : (
          <Panel title="Holidays and special hours">
            {!d.exceptions.length ? (
              <div className="text-[13px] text-muted">Nothing coming up. The store keeps its regular hours.</div>
            ) : (
              <div className="flex flex-col gap-2">
                {d.exceptions.map((e) => (
                  <Row key={e.id} title={e.name} meta={`${range(e.startDate, e.endDate)} · ${exceptionHours(e)}`}>
                    {e.note && <div className="text-[12.5px] text-muted">{e.note}</div>}
                  </Row>
                ))}
              </div>
            )}
          </Panel>
        )}
        {d.canEdit ? <ManagePromos defaultStoreId={store.id} /> : <PromoList promos={d.promos} />}
        <p className="text-[12px] text-muted">
          Shifts can start up to {d.limits.minutesBeforeOpen ?? '—'} min before opening and end up to {d.limits.minutesAfterClose ?? '—'} min after closing for prep and cleanup. Further than that is a warning. Shifts can't be added on closed days.
        </p>
      </div>
      {adding && manage.data && <ExceptionModal stores={manage.data.stores} today={manage.data.today} defaultStoreId={store.id} onClose={() => setAdding(false)} />}
    </div>
  )
}

function RegularHoursTable({ regular }: { regular: RegularDay[] }) {
  return (
    <div className="flex flex-col text-[13.5px]">
      {WEEKDAY_LONG.map((day, i) => (
        <div key={day} className="flex justify-between border-b border-line py-1.5">
          <span>{day}</span>
          <span className={cx('tabular-nums', !regular[i].isOpen && 'text-faint')}>{regular[i].isOpen ? `${t(regular[i].openMin)}–${t(regular[i].closeMin)}` : 'Regular day closed'}</span>
        </div>
      ))}
      <div className="flex justify-between py-1.5 text-faint">
        <span>Sunday</span>
        <span>Closed every Sunday</span>
      </div>
    </div>
  )
}

function RegularHoursForm({ storeId, initial, myStores }: { storeId: number; initial: RegularDay[]; myStores: { id: number; name: string }[] }) {
  const [days, setDays] = useState<RegularDay[]>(() => initial.map((d) => (d.isOpen ? { ...d } : { isOpen: false, openMin: DEFAULT_OPEN, closeMin: DEFAULT_CLOSE })))
  const [allStores, setAllStores] = useState(false)
  const problems = validateRegular(days)
  const save = useAction(() => api<{ changed: number }>('/calendar/hours', { method: 'PUT', body: { storeIds: allStores ? myStores.map((s) => s.id) : [storeId], days } }))
  const set = (i: number, patch: Partial<RegularDay>) => setDays(days.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col">
        {WEEKDAY_LONG.map((day, i) => {
          const d = days[i]
          return (
            <div key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-2">
              <label className="flex w-32 cursor-pointer items-center gap-2 text-[13.5px]">
                <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={d.isOpen} onChange={(e) => set(i, { isOpen: e.target.checked })} aria-label={`Open ${day}`} />
                {day}
              </label>
              {d.isOpen ? (
                <div className="flex items-center gap-1.5">
                  <Input type="time" step={900} aria-label={`${day} opens`} value={toTimeInput(d.openMin)} onChange={(e) => set(i, { openMin: fromTimeInput(e.target.value) })} className="w-[8.75rem]" />
                  <span className="text-faint">to</span>
                  <Input type="time" step={900} aria-label={`${day} closes`} value={toTimeInput(d.closeMin)} onChange={(e) => set(i, { closeMin: fromTimeInput(e.target.value) })} className="w-[8.75rem]" />
                </div>
              ) : (
                <span className="text-[13px] text-faint">Regular day closed</span>
              )}
            </div>
          )
        })}
        <div className="flex gap-4 py-2 text-[13.5px] text-faint">
          <span className="w-32 pl-6">Sunday</span>
          <span>Closed every Sunday</span>
        </div>
      </div>
      {myStores.length > 1 && (
        <label className="flex cursor-pointer items-center gap-2 text-[13.5px]">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={allStores} onChange={(e) => setAllStores(e.target.checked)} />
          Apply to all my stores ({myStores.length})
        </label>
      )}
      <ErrorNote error={save.error ?? problems[0] ?? null} />
      <div className="flex items-center justify-end gap-3">
        <span className="text-[12px] text-muted">Store managers get an alert listing what changed.</span>
        <Button
          variant="primary"
          disabled={problems.length > 0}
          loading={save.isPending}
          onClick={() => save.mutate(undefined, { onSuccess: (r) => toast(r.changed ? `Hours saved for ${r.changed} store${r.changed === 1 ? '' : 's'}. Managers were alerted.` : 'No changes to save.') })}
        >
          Save hours
        </Button>
      </div>
    </div>
  )
}

function ManageExceptions({ data }: { data: Manage }) {
  const [removing, setRemoving] = useState<Manage['exceptions'][number] | null>(null)
  const names = new Map(data.stores.map((s) => [s.id, s.name]))
  const remove = useAction((id: number) => api(`/calendar/exceptions/${id}`, { method: 'DELETE' }))
  return (
    <Panel title="Holidays and special hours" actions={<span className="text-[12px] text-muted">All your stores</span>}>
      {!data.exceptions.length ? (
        <div className="text-[13px] text-muted">Nothing coming up. Add holidays and special hours ahead of time so managers can plan.</div>
      ) : (
        <div className="flex flex-col gap-2">
          {data.exceptions.map((e) => (
            <Row
              key={e.id}
              title={
                <span className="flex items-center gap-2">
                  {e.name}
                  <Pill status={e.type === 'closed' ? 'accent' : 'info'}>{e.type === 'closed' ? 'Closed' : 'Special hours'}</Pill>
                </span>
              }
              meta={`${range(e.startDate, e.endDate)} · ${exceptionHours(e)}`}
              actions={
                e.canRemove ? (
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(e)}>
                    Remove
                  </Button>
                ) : undefined
              }
            >
              <div className="text-[12.5px] text-muted">
                {e.storeIds.length === data.stores.length && data.stores.length > 1 ? `All ${data.stores.length} stores` : e.storeIds.map((id) => names.get(id)).join(', ')}
                {e.note ? ` · ${e.note}` : ''}
              </div>
            </Row>
          ))}
        </div>
      )}
      {removing && (
        <Modal
          open
          onClose={() => setRemoving(null)}
          title={`Remove ${removing.name}?`}
          footer={
            <>
              <Button onClick={() => setRemoving(null)}>Cancel</Button>
              <Button variant="primary" loading={remove.isPending} onClick={() => remove.mutate(removing.id, { onSuccess: () => (setRemoving(null), toast('Removed. Managers were alerted.')) })}>
                Remove
              </Button>
            </>
          }
        >
          <p className="text-[13.5px] text-muted">
            {range(removing.startDate, removing.endDate)} goes back to regular hours at {removing.storeIds.length} store{removing.storeIds.length === 1 ? '' : 's'}. Their managers get an alert and a text.
          </p>
        </Modal>
      )}
    </Panel>
  )
}

function ExceptionModal({ stores, today, defaultStoreId, onClose }: { stores: { id: number; name: string }[]; today: string; defaultStoreId: number; onClose: () => void }) {
  const [name, setName] = useState('')
  const [type, setType] = useState<ExceptionType>('closed')
  const [startDate, setStart] = useState(addDays(today, 1))
  const [endDate, setEnd] = useState(addDays(today, 1))
  const [open, setOpen] = useState(toTimeInput(DEFAULT_OPEN))
  const [close, setClose] = useState(toTimeInput(14 * 60))
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<number[]>(stores.some((s) => s.id === defaultStoreId) ? [defaultStoreId] : [])
  const [tried, setTried] = useState(false)
  const input = { name, type, startDate, endDate, openMin: type === 'special' ? fromTimeInput(open) : null, closeMin: type === 'special' ? fromTimeInput(close) : null, note: note.trim() || null }
  const problems = [...validateException(input, today), ...(picked.length ? [] : ['Pick at least one store.'])]
  const save = useAction(() => api('/calendar/exceptions', { body: { ...input, storeIds: picked } }))
  const all = picked.length === stores.length
  return (
    <Modal
      open
      onClose={onClose}
      title="Add holiday or special hours"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => (problems.length ? setTried(true) : save.mutate(undefined, { onSuccess: () => (onClose(), toast(`Saved. Managers at ${picked.length} store${picked.length === 1 ? '' : 's'} were alerted and texted.`)) }))}
          >
            Save and alert managers
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Christmas Day" />
        </Field>
        <Field label="Type">
          <Select value={type} onChange={(e) => setType(e.target.value as ExceptionType)}>
            <option value="closed">Closed all day</option>
            <option value="special">Special hours</option>
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day">
            <Input type="date" min={today} value={startDate} onChange={(e) => (setStart(e.target.value), endDate < e.target.value && setEnd(e.target.value))} />
          </Field>
          <Field label="Last day">
            <Input type="date" min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} />
          </Field>
          {type === 'special' && (
            <>
              <Field label="Opens">
                <Input type="time" step={900} value={open} onChange={(e) => setOpen(e.target.value)} />
              </Field>
              <Field label="Closes">
                <Input type="time" step={900} value={close} onChange={(e) => setClose(e.target.value)} />
              </Field>
            </>
          )}
        </div>
        <Field label="Note for managers (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Close at 2p. Last drinks at 1:45p." />
        </Field>
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[13.5px]">
            <span>Stores</span>
            {stores.length > 1 && (
              <button type="button" className="cursor-pointer text-[12.5px] text-accent hover:underline" onClick={() => setPicked(all ? [] : stores.map((s) => s.id))}>
                {all ? 'Clear all' : `Select all ${stores.length}`}
              </button>
            )}
          </div>
          <div className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
            {stores.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 text-[13px]">
                <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={picked.includes(s.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
                {s.name}
              </label>
            ))}
          </div>
        </div>
        <ErrorNote error={save.error ?? (tried ? problems[0] : null)} />
      </div>
    </Modal>
  )
}

function AffectedPanel({ affected }: { affected: { week: string; count: number }[] }) {
  const total = affected.reduce((a, w) => a + w.count, 0)
  if (!total) return null
  return (
    <div className="border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: '3px solid var(--accent)' }}>
      <div className="font-medium">
        {total === 1 ? '1 scheduled shift falls' : `${total} scheduled shifts fall`} on a closed day or outside store hours.
      </div>
      <div className="mb-2 text-muted">Fix them before publishing.</div>
      <div className="flex flex-wrap gap-2">
        {affected.map((w) => (
          <Link key={w.week} href={`/schedule?week=${w.week}`} className="rounded-lg border border-line px-2.5 py-1 text-[12.5px] hover:bg-hover">
            {fmtWeek(w.week)} · {w.count}
          </Link>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Dashboard: alerts from the regional manager and what's coming up
// ---------------------------------------------------------------------------

export function StoreCalendarPanel({ storeId }: { storeId: number }) {
  const q = useApi<StoreCalendar>(`/calendar?storeId=${storeId}`)
  const [, navigate] = useLocation()
  const ack = useAction((id: number) => api(`/calendar/alerts/${id}/ack`, { body: {} }))
  if (!q.data) return null
  const d = q.data
  const unread = d.alerts.filter((a) => !a.acknowledgedAt)
  const soon = addDays(d.today, 30)
  // Closures, special hours and promos in the next 30 days, in date order.
  const coming = [
    ...d.upcoming.map((day) => ({ key: `d${day.date}`, date: day.date, when: fmtDate(day.date, true), pill: <Pill status={day.closed ? 'accent' : 'info'}>{day.closed ? 'CLOSED' : 'SPECIAL HOURS'}</Pill>, text: dayHoursText(day) })),
    ...d.promos.filter((p) => p.startDate <= soon).map((p) => ({ key: `p${p.id}`, date: p.startDate < d.today ? d.today : p.startDate, when: fmtDate(p.startDate < d.today ? d.today : p.startDate, true), pill: <PromoPill />, text: p.startDate === p.endDate ? p.name : `${p.name} · through ${fmtDate(p.endDate, true)}` })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  if (!unread.length && !coming.length && !d.affected.length) return null
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          Store calendar
          {unread.length > 0 && <Pill status="accent">{unread.length} new from your regional manager</Pill>}
        </span>
      }
      actions={
        <Link href="/calendar" className="text-[12.5px] text-accent hover:underline">
          {d.canEdit ? 'Hours & events' : 'Full calendar'}
        </Link>
      }
      className="mb-5"
    >
      <div className="flex flex-col gap-4">
        {d.affected.length > 0 && <AffectedPanel affected={d.affected} />}
        {unread.length > 0 && (
          <div className="flex flex-col gap-2">
            {unread.map((a) => (
              <Row
                key={a.id}
                title={
                  <span className="flex items-center gap-2">
                    <Pill status={a.kind === 'closed' || a.kind === 'removed' || a.kind === 'promo' ? 'accent' : a.kind === 'special' ? 'info' : 'neutral'}>{ALERT_KIND_LABEL[a.kind]}</Pill>
                    <span className="text-[12px] font-normal text-muted">
                      {a.from ?? 'Regional manager'} · {fmtStamp(a.createdAt)}
                    </span>
                  </span>
                }
                actions={
                  <span className="flex gap-1.5">
                    {a.relatedDate && (
                      <Button size="sm" variant="ghost" onClick={() => navigate(`/schedule?week=${mondayOf(a.relatedDate!)}`)}>
                        Open week
                      </Button>
                    )}
                    <Button size="sm" loading={ack.isPending && ack.variables === a.id} onClick={() => ack.mutate(a.id)}>
                      Got it
                    </Button>
                  </span>
                }
              >
                <div className="text-[13.5px]">{a.text}</div>
              </Row>
            ))}
          </div>
        )}
        {coming.length > 0 && (
          <div>
            <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">Coming up in the next 30 days</div>
            <div className="flex flex-col">
              {coming.map((x) => (
                <div key={x.key} className="flex items-center gap-3 border-b border-line py-1.5 text-[13px] last:border-0">
                  <span className="w-24 shrink-0 tabular-nums text-muted">{x.when}</span>
                  {x.pill}
                  <span className="truncate">{x.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Panel>
  )
}
