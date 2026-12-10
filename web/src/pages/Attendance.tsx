// Attendance (docs/attendance.md): late clock-ins and no clock-ins from Touchpoint timecards, reviewed by the
// store manager (log to the record, or disregard with a reason), the 90-day attendance record, and timecard
// problems. Managers and above only; crew don't see attendance in v1.
import { useState } from 'react'
import { ROLE_LABEL, type Role } from '../../../shared/constants'
import { DISREGARD_LABEL, DISREGARD_REASONS, FLAG_KIND_LABEL, LOG_KIND_LABEL, type DisregardReason, type FlagKind, type FlagStatus, type LogKind } from '../../../shared/attendance'
import { fmtDate, fmtTimeIn } from '../../../shared/dates'
import { useApp } from '../App'
import { api, useAction, useApi } from '../lib/api'
import { localToday } from '../lib/util'
import { Button, Empty, ErrorNote, Eyebrow, Field, Input, Loading, Modal, PageHeader, Pill, Row, Segmented, Select, Textarea, toast, type Status } from '../ui/kit'

interface Flag {
  id: number
  userId: number
  name: string
  role: Role | null
  date: string
  kind: FlagKind
  scheduledAt: number
  clockInAt: number | null
  minutesLate: number
  status: FlagStatus
  disregardReason: DisregardReason | null
  disregardNote: string | null
  decidedByName: string | null
  decidedAt: number | null
  createdAt: number
  entries90: number
  logText: string
}

interface Page {
  timezone: string
  today: string
  counts: Record<FlagStatus, number>
  open: Flag[]
  logged: Flag[]
  disregarded: Flag[]
  timecardFlags: { id: number; date: string; kind: 'missed_out' | 'retro' | 'edit'; text: string; name: string | null }[]
  lastImport: { toDate: string; at: number } | null
}

interface RecordRow {
  userId: number
  name: string
  role: Role | null
  count: number
  late: number
  noShow: number
  notes: number
  lastDate: string
}

const KIND_STATUS: Record<FlagKind, Status> = { late: 'pending', no_show: 'accent' }
const TC_LABEL = { missed_out: 'Missed clock-out', retro: 'Entered after the fact', edit: 'Edited later' } as const
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

type Tab = 'open' | 'logged' | 'disregarded' | 'record' | 'timecards'

export function AttendancePage() {
  const { store } = useApp()
  const q = useApi<Page>(store ? `/attendance?storeId=${store.id}` : null)
  const [tab, setTab] = useState<Tab>('open')
  const [logging, setLogging] = useState<Flag | null>(null)
  const [disregarding, setDisregarding] = useState<Flag | null>(null)
  const [recordFor, setRecordFor] = useState<number | null>(null)
  const reopen = useAction((id: number) => api(`/attendance/flags/${id}/reopen`, { body: {} }))
  if (!store) return null
  const d = q.data
  const tz = d?.timezone ?? 'America/Chicago'
  const when = (f: Flag) => (f.kind === 'no_show' ? `Scheduled ${fmtTimeIn(f.scheduledAt, tz)} · no clock-in` : `Scheduled ${fmtTimeIn(f.scheduledAt, tz)} · clocked in ${fmtTimeIn(f.clockInAt!, tz)} · ${f.minutesLate} min late`)
  const list = (fs: Flag[], kind: FlagStatus) =>
    !fs.length ? (
      <Empty title={kind === 'open' ? 'Nothing to review' : kind === 'logged' ? 'Nothing logged in 90 days' : 'Nothing disregarded in 90 days'} icon="check">
        {kind === 'open' ? 'Late clock-ins and no clock-ins show up here after each Touchpoint timecard import.' : undefined}
      </Empty>
    ) : (
      <div className="flex flex-col gap-2">
        {fs.map((f) => (
          <Row
            key={f.id}
            attention={kind === 'open' && f.kind === 'no_show'}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {f.name} <Pill status={KIND_STATUS[f.kind]}>{FLAG_KIND_LABEL[f.kind]}</Pill>
                <span className="text-[13px] font-normal text-muted">{fmtDate(f.date, true)}</span>
              </span>
            }
            meta={
              <span>
                {when(f)}
                {kind === 'open' && f.entries90 > 0 && ` · ${f.entries90} on record in 90 days`}
                {kind === 'open' && ` · found ${fmtDate(day(f.createdAt))}`}
                {kind === 'logged' && f.decidedByName && ` · logged by ${f.decidedByName}${f.decidedAt ? ` ${fmtDate(day(f.decidedAt))}` : ''}`}
                {kind === 'disregarded' && ` · ${f.disregardReason ? DISREGARD_LABEL[f.disregardReason] : ''}: ${f.disregardNote ?? ''}${f.decidedByName ? ` (${f.decidedByName})` : ''}`}
              </span>
            }
            actions={
              kind === 'open' ? (
                <>
                  <Button size="sm" onClick={() => setDisregarding(f)}>
                    Disregard
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setLogging(f)}>
                    Log
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" loading={reopen.isPending && reopen.variables === f.id} onClick={() => reopen.mutate(f.id, { onSuccess: () => toast('Moved back to To review.') })}>
                  Undo
                </Button>
              )
            }
          />
        ))}
      </div>
    )

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Attendance"
        subtitle={
          d?.lastImport
            ? `${store.name} · Touchpoint timecards through ${fmtDate(d.lastImport.toDate, true)} (imported ${fmtDate(day(d.lastImport.at))})`
            : `${store.name} · No Touchpoint timecards imported yet`
        }
      />
      <div className="mb-4">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'open', label: `To review${d ? ` (${d.counts.open})` : ''}` },
            { value: 'logged', label: `Logged${d ? ` (${d.counts.logged})` : ''}` },
            { value: 'disregarded', label: `Disregarded${d ? ` (${d.counts.disregarded})` : ''}` },
            { value: 'record', label: 'Record' },
            { value: 'timecards', label: `Timecard problems${d ? ` (${d.timecardFlags.length})` : ''}` },
          ]}
        />
      </div>
      {q.isLoading || !d ? (
        <Loading />
      ) : tab === 'record' ? (
        <RecordTab storeId={store.id} onOpen={setRecordFor} />
      ) : tab === 'timecards' ? (
        <TimecardTab rows={d.timecardFlags} />
      ) : (
        list(d[tab], tab)
      )}
      <p className="mt-5 text-[12px] text-muted">
        Late means clocking in more than 5 minutes after the scheduled start. A no clock-in is only flagged on days with Touchpoint timecards, and never on closed days or approved time off. Disregarded flags don't count anywhere. Your own attendance is
        reviewed by your regional manager.
      </p>
      {logging && <LogModal f={logging} tz={tz} onClose={() => setLogging(null)} />}
      {disregarding && <DisregardModal f={disregarding} tz={tz} onClose={() => setDisregarding(null)} />}
      {recordFor != null && <RecordModal userId={recordFor} onClose={() => setRecordFor(null)} />}
    </div>
  )
}

function FlagFacts({ f, tz }: { f: Flag; tz: string }) {
  return (
    <div className="grid gap-2 rounded-lg border border-line bg-sunken p-3 text-[13px] sm:grid-cols-4">
      <div>
        <div className="text-muted">Date</div>
        <div className="font-medium">{fmtDate(f.date, true)}</div>
      </div>
      <div>
        <div className="text-muted">Scheduled</div>
        <div className="font-medium">{fmtTimeIn(f.scheduledAt, tz)}</div>
      </div>
      <div>
        <div className="text-muted">Clocked in</div>
        <div className="font-medium">{f.clockInAt == null ? 'No clock-in' : `${fmtTimeIn(f.clockInAt, tz)} (${f.minutesLate} min late)`}</div>
      </div>
      <div>
        <div className="text-muted">On record, 90 days</div>
        <div className="font-medium">{f.entries90}</div>
      </div>
    </div>
  )
}

function LogModal({ f, tz, onClose }: { f: Flag; tz: string; onClose: () => void }) {
  const [text, setText] = useState(f.logText)
  const [comment, setComment] = useState('')
  const save = useAction(() => api(`/attendance/flags/${f.id}/log`, { body: { text, comment } }))
  return (
    <Modal
      open
      onClose={onClose}
      title={`Log to record · ${f.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!text.trim()} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (toast(`Added to ${f.name}'s attendance record.`), onClose()) })}>
            Log to record
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FlagFacts f={f} tz={tz} />
        <Field label="Log entry" hint="Written for you; edit it if you need to.">
          <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label="Manager comment (optional)">
          <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Second late arrival this month, talked with them about it." />
        </Field>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}

function DisregardModal({ f, tz, onClose }: { f: Flag; tz: string; onClose: () => void }) {
  const [reason, setReason] = useState<DisregardReason | ''>('')
  const [note, setNote] = useState('')
  const save = useAction(() => api(`/attendance/flags/${f.id}/disregard`, { body: { reason, note } }))
  return (
    <Modal
      open
      onClose={onClose}
      title={`Disregard · ${f.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!reason || note.trim().length < 5} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (toast('Disregarded. Nothing was added to the record.'), onClose()) })}>
            Disregard
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FlagFacts f={f} tz={tz} />
        <Field label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value as DisregardReason)}>
            <option value="">Choose…</option>
            {DISREGARD_REASONS.map((r) => (
              <option key={r} value={r}>
                {DISREGARD_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Explanation (required)" hint="Kept with the flag. Nothing goes on their record.">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Swapped with Jordan; I approved it by text." />
        </Field>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}

function RecordTab({ storeId, onOpen }: { storeId: number; onOpen: (userId: number) => void }) {
  const q = useApi<RecordRow[]>(`/attendance/record?storeId=${storeId}`)
  if (q.isLoading || !q.data) return <Loading />
  if (!q.data.length) return <Empty title="No attendance entries in 90 days" icon="check" />
  return (
    <div className="flex flex-col gap-2">
      <Eyebrow>Attendance log, last 90 days</Eyebrow>
      {q.data.map((r) => (
        <Row
          key={r.userId}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {r.name} {r.role && <span className="text-[13px] font-normal text-muted">{ROLE_LABEL[r.role]}</span>}
            </span>
          }
          meta={`${r.count} entr${r.count === 1 ? 'y' : 'ies'}: ${[r.late && `${r.late} late`, r.noShow && `${r.noShow} no clock-in`, r.notes && `${r.notes} note${r.notes === 1 ? '' : 's'}`].filter(Boolean).join(', ')} · last ${fmtDate(r.lastDate)}`}
          onClick={() => onOpen(r.userId)}
          actions={
            <Button size="sm" onClick={() => onOpen(r.userId)}>
              Open log
            </Button>
          }
        />
      ))}
    </div>
  )
}

interface RecordDetail {
  person: { id: number; name: string; role: Role | null }
  entries: { id: number; date: string; kind: LogKind; text: string; comment: string | null; createdByName: string; createdAt: number }[]
  older: number
}

export function RecordModal({ userId, onClose }: { userId: number; onClose: () => void }) {
  const [all, setAll] = useState(false)
  const q = useApi<RecordDetail>(`/attendance/record/${userId}${all ? '?all=1' : ''}`)
  const [date, setDate] = useState(localToday())
  const [text, setText] = useState('')
  const [comment, setComment] = useState('')
  const add = useAction(() => api(`/attendance/record/${userId}/note`, { body: { date, text, comment } }))
  const d = q.data
  return (
    <Modal open wide onClose={onClose} title={d ? `Attendance record · ${d.person.name}` : 'Attendance record'} footer={<Button onClick={onClose}>Close</Button>}>
      {!d ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-5 text-[13.5px]">
          {d.entries.length === 0 ? (
            <p className="text-muted">No entries {all ? 'yet' : 'in the last 90 days'}.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {d.entries.map((e) => (
                <li key={e.id} className="rounded-lg border border-line p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill status={e.kind === 'note' ? 'neutral' : e.kind === 'late' ? 'pending' : 'accent'}>{LOG_KIND_LABEL[e.kind]}</Pill>
                    <span className="font-medium">{fmtDate(e.date, true)}</span>
                    <span className="text-muted">
                      by {e.createdByName}, {fmtDate(day(e.createdAt))}
                    </span>
                  </div>
                  <p className="mt-1">{e.text}</p>
                  {e.comment && <p className="mt-0.5 text-muted">{e.comment}</p>}
                </li>
              ))}
            </ul>
          )}
          {!all && d.older > 0 && (
            <div>
              <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
                Show {d.older} older entr{d.older === 1 ? 'y' : 'ies'}
              </Button>
            </div>
          )}
          <section className="flex flex-col gap-3 border-t border-line pt-4">
            <Eyebrow>Add a note</Eyebrow>
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label="Date">
                <Input type="date" max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="What happened">
                <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Left 30 min early without approval." />
              </Field>
            </div>
            <Field label="Comment (optional)">
              <Input value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            <ErrorNote error={add.error} />
            <div>
              <Button variant="primary" disabled={!text.trim()} loading={add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => (setText(''), setComment(''), toast('Note added to the record.')) })}>
                Add note
              </Button>
            </div>
          </section>
        </div>
      )}
    </Modal>
  )
}

function TimecardTab({ rows }: { rows: Page['timecardFlags'] }) {
  if (!rows.length) return <Empty title="No timecard problems in 30 days" icon="check" />
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted">From the Touchpoint Timecard Audit Log, last 30 days. Fix missed clock-outs in Touchpoint (it's the source of truth for in-shop hours), then import again.</p>
      {rows.map((r) => (
        <Row
          key={r.id}
          attention={r.kind === 'missed_out'}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {r.name ?? 'Unmatched name'} <Pill status={r.kind === 'missed_out' ? 'accent' : 'neutral'}>{TC_LABEL[r.kind]}</Pill>
              <span className="text-[13px] font-normal text-muted">{fmtDate(r.date, true)}</span>
            </span>
          }
          meta={r.text}
        />
      ))}
    </div>
  )
}
