import { useState } from 'react'
import { addDays, fmtMinutesOfDay, isSunday } from '../../../shared/dates'
import { promoDates, promoRushText, validatePromo, PROMO_MAX_EXTRA_STAFF, type Promo, type PromoInput } from '../../../shared/promos'
import { api, useAction, useApi } from '../lib/api'
import { fromTimeInput, toTimeInput } from '../lib/util'
import { Button, ErrorNote, Field, Input, Modal, Panel, Pill, Row, Select, Textarea, toast } from '../ui/kit'

// Promo days (docs/promos.md): regional managers and admins add them; store managers get an alert;
// the schedule grid and My schedule show them.

interface ManagedPromo extends Promo {
  storeIds: number[]
  otherStores: number
  canEdit: boolean
}

interface Manage {
  stores: { id: number; name: string }[]
  today: string
  promos: ManagedPromo[]
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The `PROMO` pill used on the schedule, My schedule and lists. */
export function PromoPill({ children }: { children?: React.ReactNode }) {
  return <Pill status="accent">{children ?? 'PROMO'}</Pill>
}

/** One promo, read-only: name, dates, details, rush. */
export function PromoDetails({ p, showDates = true }: { p: Promo; showDates?: boolean }) {
  const rush = promoRushText(p)
  return (
    <div className="flex flex-col gap-1 text-[13px]">
      {showDates && <div className="text-muted">{promoDates(p)}</div>}
      <div className="whitespace-pre-line">{p.details}</div>
      {rush && <div className="font-medium">{rush}</div>}
    </div>
  )
}

/** For My schedule: "PROMO Peppermint menu launch: details". */
export function PromoNote({ p }: { p: Promo }) {
  const rush = promoRushText(p)
  return (
    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[12.5px]">
      <PromoPill />
      <span>
        <span className="font-medium">{p.name}:</span> {p.details}
        {rush && <span className="text-muted"> · {rush}</span>}
      </span>
    </div>
  )
}

/** Schedule grid header badge. Tap to read the details. */
export function PromoHeaderBadge({ promos }: { promos: Promo[] }) {
  const [open, setOpen] = useState(false)
  if (!promos.length) return null
  const label = promos.length === 1 ? promos[0].name : `${promos.length} promos`
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={promos.map((p) => `${p.name}: ${p.details}`).join('\n')}
        className="mt-1 line-clamp-2 block max-w-[118px] cursor-pointer rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium leading-snug text-accent hover:underline"
        style={{ background: 'color-mix(in srgb, var(--accent) calc(var(--status-tint) * 100%), transparent)' }}
      >
        <span className="font-semibold tracking-wide">PROMO</span> · {label}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={promos.length === 1 ? promos[0].name : 'Promos'} footer={<Button onClick={() => setOpen(false)}>Close</Button>}>
          <div className="flex flex-col gap-4">
            {promos.map((p) => (
              <div key={p.id}>
                {promos.length > 1 && <div className="mb-1 text-[14px] font-medium">{p.name}</div>}
                <PromoDetails p={p} />
              </div>
            ))}
            <p className="text-[12px] text-muted">Set by your regional manager. Crew see this on My schedule.</p>
          </div>
        </Modal>
      )}
    </>
  )
}

/** Store managers: read-only list of upcoming promos at their store. */
export function PromoList({ promos }: { promos: Promo[] }) {
  return (
    <Panel title="Promo days">
      {!promos.length ? (
        <div className="text-[13px] text-muted">No promos coming up.</div>
      ) : (
        <div className="flex flex-col gap-2">
          {promos.map((p) => (
            <Row key={p.id} title={p.name} meta={promoDates(p)}>
              <PromoDetails p={p} showDates={false} />
            </Row>
          ))}
        </div>
      )}
    </Panel>
  )
}

/** Regional managers and admins: every current and upcoming promo at their stores, with add, edit and remove. */
export function ManagePromos({ defaultStoreId }: { defaultStoreId: number }) {
  const q = useApi<Manage>('/promos/manage')
  const [editing, setEditing] = useState<ManagedPromo | 'new' | null>(null)
  const [removing, setRemoving] = useState<ManagedPromo | null>(null)
  const remove = useAction((id: number) => api(`/promos/${id}`, { method: 'DELETE' }))
  if (!q.data) return null
  const d = q.data
  const names = new Map(d.stores.map((s) => [s.id, s.name]))
  const storesText = (p: ManagedPromo) =>
    (p.storeIds.length === d.stores.length && d.stores.length > 1 ? `All ${d.stores.length} stores` : p.storeIds.map((id) => names.get(id)).join(', ')) + (p.otherStores ? ` + ${plural(p.otherStores, 'other store')}` : '')
  return (
    <Panel
      title="Promo days"
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing('new')}>
          Add promo
        </Button>
      }
    >
      {!d.promos.length ? (
        <div className="text-[13px] text-muted">No promos coming up. Add them ahead of time so managers can staff for the rush.</div>
      ) : (
        <div className="flex flex-col gap-2">
          {d.promos.map((p) => (
            <Row
              key={p.id}
              title={
                <span className="flex items-center gap-2">
                  {p.name}
                  {p.startDate <= d.today && <PromoPill>Running now</PromoPill>}
                </span>
              }
              meta={promoDates(p)}
              actions={
                p.canEdit ? (
                  <span className="flex gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(p)}>
                      Remove
                    </Button>
                  </span>
                ) : undefined
              }
            >
              <PromoDetails p={p} showDates={false} />
              <div className="mt-1 text-[12px] text-muted">{storesText(p)}</div>
            </Row>
          ))}
        </div>
      )}
      {editing && <PromoModal stores={d.stores} today={d.today} defaultStoreId={defaultStoreId} promo={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {removing && (
        <Modal
          open
          onClose={() => setRemoving(null)}
          title={`Remove ${removing.name}?`}
          footer={
            <>
              <Button onClick={() => setRemoving(null)}>Cancel</Button>
              <Button variant="primary" loading={remove.isPending} onClick={() => remove.mutate(removing.id, { onSuccess: () => (setRemoving(null), toast('Promo removed. Managers were alerted.')) })}>
                Remove promo
              </Button>
            </>
          }
        >
          <p className="text-[13.5px] text-muted">
            Managers at {plural(removing.storeIds.length + removing.otherStores, 'store')} get a "Promo cancelled" alert. It disappears from the schedule and from crew's My schedule.
          </p>
        </Modal>
      )}
    </Panel>
  )
}

function PromoModal({ stores, today, defaultStoreId, promo, onClose }: { stores: { id: number; name: string }[]; today: string; defaultStoreId: number; promo: ManagedPromo | null; onClose: () => void }) {
  const firstDay = (() => {
    let d = addDays(today, 1)
    while (isSunday(d)) d = addDays(d, 1)
    return d
  })()
  const [name, setName] = useState(promo?.name ?? '')
  const [details, setDetails] = useState(promo?.details ?? '')
  const [startDate, setStart] = useState(promo?.startDate ?? firstDay)
  const [endDate, setEnd] = useState(promo?.endDate ?? firstDay)
  const [rushStart, setRushStart] = useState(promo?.rushStartMin != null ? toTimeInput(promo.rushStartMin) : '')
  const [rushEnd, setRushEnd] = useState(promo?.rushEndMin != null ? toTimeInput(promo.rushEndMin) : '')
  const [extra, setExtra] = useState(promo?.extraStaff != null ? String(promo.extraStaff) : '')
  const [picked, setPicked] = useState<number[]>(promo ? promo.storeIds : stores.some((s) => s.id === defaultStoreId) ? [defaultStoreId] : [])
  const [tried, setTried] = useState(false)
  const input: PromoInput = {
    name,
    details,
    startDate,
    endDate,
    rushStartMin: rushStart ? fromTimeInput(rushStart) : null,
    rushEndMin: rushEnd ? fromTimeInput(rushEnd) : null,
    extraStaff: extra ? Number(extra) : null,
  }
  const problems = [...validatePromo(input, today, promo?.startDate), ...(picked.length ? [] : ['Pick at least one store.'])]
  const save = useAction(() => api<{ changed?: boolean }>(promo ? `/promos/${promo.id}` : '/promos', { method: promo ? 'PUT' : 'POST', body: { ...input, storeIds: picked } }))
  const all = picked.length === stores.length
  const started = !!promo && promo.startDate < today
  const done = (r: { changed?: boolean }) => {
    onClose()
    toast(promo ? (r.changed === false ? 'No changes to save.' : 'Promo updated. Managers were alerted.') : `Promo added. Managers at ${plural(picked.length, 'store')} were alerted.`)
  }
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={promo ? `Edit ${promo.name}` : 'Add promo day'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => (problems.length ? setTried(true) : save.mutate(undefined, { onSuccess: done }))}>
            {promo ? 'Save and alert managers' : 'Add and alert managers'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Peppermint menu launch" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day" hint={started ? 'Already started' : undefined}>
            <Input type="date" min={started ? undefined : today} disabled={started} value={startDate} onChange={(e) => (setStart(e.target.value), endDate < e.target.value && setEnd(e.target.value))} />
          </Field>
          <Field label="Last day">
            <Input type="date" min={started ? today : startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <Field label="Details" hint="Managers and crew both see this. What it is, when the rush is expected and how to staff for it.">
          <Textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="e.g. New seasonal menu with a social media push. Expect a morning rush." />
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Rush starts (optional)">
            <Input type="time" step={900} value={rushStart} onChange={(e) => setRushStart(e.target.value)} />
          </Field>
          <Field label="Rush ends (optional)">
            <Input type="time" step={900} value={rushEnd} onChange={(e) => setRushEnd(e.target.value)} />
          </Field>
          <Field label="Extra staff (optional)">
            <Select value={extra} onChange={(e) => setExtra(e.target.value)}>
              <option value="">Not set</option>
              {Array.from({ length: PROMO_MAX_EXTRA_STAFF }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  +{n} {n === 1 ? 'person' : 'people'}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {input.rushStartMin != null && input.rushEndMin != null && input.rushEndMin > input.rushStartMin && (
          <div className="-mt-2 text-[12px] text-muted">
            Managers see: Rush {fmtMinutesOfDay(input.rushStartMin)}–{fmtMinutesOfDay(input.rushEndMin)}
            {input.extraStaff ? ` · ${input.extraStaff} extra ${input.extraStaff === 1 ? 'person' : 'people'}` : ''}
          </div>
        )}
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
