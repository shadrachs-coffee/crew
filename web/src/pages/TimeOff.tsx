import { useState } from 'react'
import { POSITION_SHORT } from '../../../shared/constants'
import { fmtDate, fmtDateLong, fmtMinutesOfDay } from '../../../shared/dates'
import { canHavePaidTimeOff } from '../../../shared/rules'
import { useApp } from '../App'
import { api, useAction, useApi, type Person, type TimeOffRequest } from '../lib/api'
import { localToday } from '../lib/util'
import { Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Pill, Row, Segmented, Select, Textarea, toast } from '../ui/kit'

type Tab = 'pending' | 'approved' | 'denied'
const range = (t: TimeOffRequest) => (t.startDate === t.endDate ? fmtDate(t.startDate, true) : `${fmtDate(t.startDate, true)} – ${fmtDate(t.endDate, true)}`)

export function TimeOffPage() {
  const { store, me } = useApp()
  const [tab, setTab] = useState<Tab>('pending')
  const [deciding, setDeciding] = useState<TimeOffRequest | null>(null)
  const [adding, setAdding] = useState(false)
  const q = useApi<TimeOffRequest[]>(store ? `/time-off?storeId=${store.id}&status=${tab}` : null)
  const pendingCount = useApi<TimeOffRequest[]>(store ? `/time-off?storeId=${store.id}&status=pending` : null).data?.length ?? 0
  if (!store) return null

  return (
    <div className="animate-fade-in">
      <PageHeader title="Time off" subtitle={store.name} actions={<Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Enter request</Button>} />
      <div className="mb-4">
        <Segmented<Tab> value={tab} onChange={setTab} options={[{ value: 'pending', label: `Pending${pendingCount ? ` (${pendingCount})` : ''}` }, { value: 'approved', label: 'Approved' }, { value: 'denied', label: 'Denied' }]} />
      </div>
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <Empty title={tab === 'pending' ? 'No pending requests' : `No ${tab} requests`} icon="plane" />
      ) : (
        <div className="flex flex-col gap-2">
          {q.data.map((t) => (
            <Row
              key={t.id}
              stripe={t.type === 'paid' ? 'var(--status-success-alt)' : 'var(--status-neutral)'}
              title={
                <span className="flex items-center gap-2">
                  {t.name} <Pill status={t.type === 'paid' ? 'success-alt' : 'neutral'}>{t.type === 'paid' ? 'Paid' : 'Unpaid'}</Pill>
                </span>
              }
              meta={[range(t), t.note, t.createdByName && `entered by ${t.createdByName}`, t.decidedByName && `${t.status} by ${t.decidedByName}`, t.decisionNote && `“${t.decisionNote}”`].filter(Boolean).join(' · ')}
              actions={tab === 'pending' && t.userId !== me.user.id ? <Button size="sm" variant="primary" onClick={() => setDeciding(t)}>Review</Button> : null}
            >
              {t.conflicts && t.conflicts.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Pill status="warning">
                    {t.conflicts.length} scheduled shift{t.conflicts.length > 1 ? 's' : ''}
                  </Pill>
                  {t.conflicts.map((s) => (
                    <span key={s.id} className="text-[12px] tabular-nums text-muted">
                      {fmtDate(s.date, true)} {fmtMinutesOfDay(s.startMin, true)}–{fmtMinutesOfDay(s.endMin, true)} {s.segments.map((x) => POSITION_SHORT[x.position]).join('/')}
                    </span>
                  ))}
                </div>
              )}
            </Row>
          ))}
        </div>
      )}
      {deciding && <DecideModal req={deciding} onClose={() => setDeciding(null)} />}
      {adding && <RequestModal storeId={store.id} onClose={() => setAdding(false)} />}
    </div>
  )
}

function DecideModal({ req, onClose }: { req: TimeOffRequest; onClose: () => void }) {
  const [note, setNote] = useState('')
  const decide = useAction((v: { approve: boolean; removeShifts?: boolean }) => api<{ removed: number }>(`/time-off/${req.id}/decide`, { body: { ...v, note } }))
  const n = req.conflicts?.length ?? 0
  const go = (v: { approve: boolean; removeShifts?: boolean }) =>
    decide.mutate(v, { onSuccess: (r) => (onClose(), toast(v.approve ? `Approved${r.removed ? `, removed ${r.removed} shift${r.removed > 1 ? 's' : ''}` : ''}. ${req.name} gets a text.` : `Denied. ${req.name} gets a text.`)) })
  return (
    <Modal
      open
      onClose={onClose}
      title={`Time off for ${req.name}`}
      footer={
        <>
          <Button className="mr-auto" onClick={() => go({ approve: false })} loading={decide.isPending && decide.variables?.approve === false}>
            Deny
          </Button>
          {n > 0 ? (
            <>
              <Button onClick={() => go({ approve: true, removeShifts: false })}>Approve, keep shifts</Button>
              <Button variant="primary" onClick={() => go({ approve: true, removeShifts: true })}>
                Approve & remove shifts
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => go({ approve: true })}>
              Approve
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13.5px]">
        <div>
          <div className="font-medium">{range(req)}</div>
          <div className="text-muted">
            {req.type === 'paid' ? 'Paid' : 'Unpaid'}
            {req.note ? ` · “${req.note}”` : ''}
          </div>
        </div>
        {n > 0 ? (
          <div className="rounded-[10px] border border-line bg-surface p-3">
            <div className="mb-1 font-medium">
              {n} shift{n > 1 ? 's' : ''} on these days
            </div>
            {req.conflicts!.map((s) => (
              <div key={s.id} className="text-[13px] tabular-nums text-muted">
                {fmtDateLong(s.date)} · {fmtMinutesOfDay(s.startMin)}–{fmtMinutesOfDay(s.endMin)}
              </div>
            ))}
          </div>
        ) : (
          <div className="text-muted">No shifts scheduled on these days.</div>
        )}
        <Field label="Note to employee (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={decide.error} />
      </div>
    </Modal>
  )
}

/** Managers entering a request for someone on their team. */
function RequestModal({ storeId, onClose }: { storeId: number; onClose: () => void }) {
  const team = useApi<Person[]>(`/team?storeId=${storeId}`)
  const [userId, setUserId] = useState<number | ''>('')
  const today = localToday()
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(today)
  const [type, setType] = useState<'paid' | 'unpaid'>('unpaid')
  const [note, setNote] = useState('')
  const person = team.data?.find((p) => p.id === userId)
  const paidAllowed = !!person && canHavePaidTimeOff(person)
  const save = useAction(() => api('/time-off', { body: { userId, startDate: start, endDate: end, type: paidAllowed ? type : 'unpaid', note } }))
  return (
    <Modal
      open
      onClose={onClose}
      title="Enter a time off request"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!userId} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Request added. Review it under Pending.')) })}>
            Add request
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Team member">
          <Select value={userId} onChange={(e) => setUserId(Number(e.target.value))}>
            <option value="">Choose…</option>
            {team.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day">
            <Input type="date" value={start} onChange={(e) => (setStart(e.target.value), e.target.value > end && setEnd(e.target.value))} />
          </Field>
          <Field label="Last day">
            <Input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        {paidAllowed ? (
          <Field label="Type">
            <Segmented value={type} onChange={setType} options={[{ value: 'unpaid', label: 'Unpaid' }, { value: 'paid', label: 'Paid' }]} />
          </Field>
        ) : (
          person && <div className="text-[12px] text-muted">Unpaid. Paid time off is for managers and above.</div>
        )}
        <Field label="Note (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}
