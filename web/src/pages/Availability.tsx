import { useState } from 'react'
import { POSITION_LABEL, POSITIONS, ROLE_LABEL, type Position, type Role } from '../../../shared/constants'
import { fmtDate } from '../../../shared/dates'
import {
  DAY_NAMES,
  dayText,
  defaultAvailability,
  defaultDay,
  MAX_WINDOWS,
  defaultPreferences,
  POSITION_PREF_LABEL,
  TIME_PREF_HINT,
  TIME_PREF_LABEL,
  validateAvailability,
  validatePreferences,
  type Availability,
  type AvailabilityDay,
  type PositionPref,
  type TimeWindow,
  type Preferences,
  type TimePref,
} from '../../../shared/availability'
import { api, useAction, useApi } from '../lib/api'
import { fromTimeInput, toTimeInput } from '../lib/util'
import { Button, cx, ErrorNote, Field, IconButton, Input, Loading, Modal, PageHeader, Panel, Pill, PositionSwatch, Row, Textarea, toast } from '../ui/kit'

interface MyAvailability {
  availability: (Availability & { setAt: string }) | null
  pending: (Availability & { id: number; note: string; createdAt: number }) | null
  lastDecision: { status: 'approved' | 'denied'; note: string | null; by: string | null; at: number } | null
  preferences: (Preferences & { updatedAt: number; updatedBy: string | null }) | null
}

const hoursText = (m: number) => `${Number.isInteger(m / 60) ? m / 60 : (m / 60).toFixed(1)}`
const fmtStamp = (ms: number) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

// ---------------------------------------------------------------------------
// Employee: My availability
// ---------------------------------------------------------------------------

export function MyAvailabilityPage() {
  const q = useApi<MyAvailability>('/availability/me')
  const [changing, setChanging] = useState(false)
  const withdraw = useAction((id: number) => api(`/availability/me/requests/${id}/withdraw`, { method: 'POST' }))
  const d = q.data
  if (q.isLoading || !d) return <Loading />
  const a = d.availability

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Availability"
        subtitle={a ? `Set ${fmtDate(a.setAt)}. Changes go to your manager for approval.` : 'Tell your manager which days and hours you can work. You set this once. After that, changes need manager approval.'}
        actions={a && !d.pending && !changing ? <Button onClick={() => setChanging(true)}>Request a change</Button> : undefined}
      />
      <div className="flex flex-col gap-4">
        {d.lastDecision && (
          <div className="border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: `3px solid var(--${d.lastDecision.status === 'approved' ? 'status-success' : 'accent'})` }}>
            Your last change request was {d.lastDecision.status}.{d.lastDecision.note ? ` “${d.lastDecision.note}”` : ''}
            {d.lastDecision.by ? ` · ${d.lastDecision.by}` : ''}
          </div>
        )}

        {!a ? (
          <Panel title="Your availability">
            <AvailabilityForm submitLabel="Save availability" onDone={() => toast('Availability saved. Future changes go to your manager.')} />
          </Panel>
        ) : changing ? (
          <Panel title="Request a change">
            <AvailabilityForm initial={a} askNote submitLabel="Send change to my manager" onCancel={() => setChanging(false)} onDone={() => (setChanging(false), toast('Sent to your manager for approval.'))} />
          </Panel>
        ) : d.pending ? (
          <Panel
            title={
              <span className="flex items-center gap-2">
                Change waiting on your manager <Pill status="pending">Pending</Pill>
              </span>
            }
            actions={
              <Button size="sm" loading={withdraw.isPending} onClick={() => withdraw.mutate(d.pending!.id, { onSuccess: () => toast('Request withdrawn.') })}>
                Withdraw request
              </Button>
            }
          >
            <CompareTable current={a} requested={d.pending} />
            <div className="mt-3 text-[13px] text-muted">Your note: “{d.pending.note}”</div>
          </Panel>
        ) : (
          <Panel title="Current availability">
            <ReadTable a={a} />
          </Panel>
        )}

        <Panel title="Position & shift preferences" actions={<span className="text-[12px] text-muted">Change these any time. No approval needed.</span>}>
          <PreferencesForm
            initial={d.preferences}
            url="/availability/me/preferences"
            note="Your manager sees these when building the schedule. They aren't guarantees: the store still needs every position covered."
            onDone={() => toast('Preferences saved. Your manager can see them.')}
          />
          {d.preferences?.updatedBy && <div className="mt-2 text-[12px] text-faint">Last updated {fmtStamp(d.preferences.updatedAt)} by {d.preferences.updatedBy}.</div>}
        </Panel>
      </div>
    </div>
  )
}

function ReadTable({ a }: { a: Availability }) {
  return (
    <div className="flex flex-col text-[13.5px]">
      {DAY_NAMES.map((day, i) => (
        <div key={day} className="flex justify-between border-b border-line py-1.5 last:border-0">
          <span>{day}</span>
          <span className={cx('tabular-nums', !a.days[i]?.on && 'text-faint')}>{dayText(a.days[i])}</span>
        </div>
      ))}
      <div className="flex justify-between py-1.5 text-faint">
        <span>Sunday</span>
        <span>Closed</span>
      </div>
      <div className="flex justify-between border-t border-line pt-2 font-medium">
        <span>Hours I'd like per week</span>
        <span className="tabular-nums">{hoursText(a.weekMinutes)}</span>
      </div>
    </div>
  )
}

/** Current vs requested, changed rows highlighted. */
export function CompareTable({ current, requested }: { current: Availability | null; requested: Availability }) {
  const rows = DAY_NAMES.map((day, i) => [day, dayText(current?.days[i]), dayText(requested.days[i])] as const)
  rows.push(['Per week', current ? `${hoursText(current.weekMinutes)} hrs` : 'Not set', `${hoursText(requested.weekMinutes)} hrs`] as never)
  return (
    <table className="w-full text-[13px] tabular-nums">
      <thead className="text-left text-[11px] uppercase tracking-wide text-faint">
        <tr>
          <th className="py-1 font-medium">Day</th>
          <th className="py-1 font-medium">Current</th>
          <th className="py-1 font-medium">Requested</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([day, cur, req]) => {
          const changed = cur !== req
          return (
            <tr key={day} className="border-t border-line" style={changed ? { background: 'var(--accent-wash)' } : undefined}>
              <td className="py-1.5 pl-1">{day}</td>
              <td className="py-1.5 text-muted">{cur}</td>
              <td className={cx('py-1.5', changed && 'font-semibold')}>{req}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function AvailabilityForm({ initial, askNote, submitLabel, onCancel, onDone }: { initial?: Availability; askNote?: boolean; submitLabel: string; onCancel?: () => void; onDone: () => void }) {
  // Days marked off keep a starter block so ticking them back on has sensible times.
  const [a, setA] = useState<Availability>(() =>
    initial ? structuredClone({ days: initial.days.map((d) => (d.on ? d : { ...defaultDay(), on: false })), weekMinutes: initial.weekMinutes }) : defaultAvailability(),
  )
  const [note, setNote] = useState('')
  const [week, setWeek] = useState(hoursText(a.weekMinutes))
  const value: Availability = { ...a, weekMinutes: Math.round((Number(week) || 0) * 60) }
  const problems = validateAvailability(value)
  const save = useAction(() => (askNote ? api('/availability/me/requests', { body: { ...value, note } }) : api('/availability/me', { method: 'PUT', body: value })))
  const setDay = (i: number, patch: Partial<AvailabilityDay>) => setA({ ...a, days: a.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
  const setWindow = (i: number, k: number, patch: Partial<TimeWindow>) => setDay(i, { windows: a.days[i].windows.map((w, j) => (j === k ? { ...w, ...patch } : w)) })
  const addWindow = (i: number) => {
    const ws = a.days[i].windows
    const last = ws[ws.length - 1]
    if (last && last.to + 240 <= 24 * 60) {
      // Room after the last block: suggest one starting 3 hours later.
      const from = last.to + 180
      return setDay(i, { windows: [...ws, { from, to: Math.max(from + 60, Math.min(22 * 60, 24 * 60)) }] })
    }
    // Otherwise split the last block with a gap in the middle, e.g. 5:30a–10p → 5:30a–10a and 1p–10p.
    const q = (m: number) => Math.round(m / 15) * 15
    const gapStart = last.from < 600 && last.to > 840 ? 600 : q((last.from + last.to) / 2 - 90)
    const gapEnd = gapStart === 600 ? 780 : gapStart + 180
    if (gapEnd + 60 > last.to || gapStart - 60 < last.from) return
    setDay(i, { windows: [...ws.slice(0, -1), { from: last.from, to: gapStart }, { from: gapEnd, to: last.to }] })
  }
  const [tried, setTried] = useState(false)
  const noteProblem = askNote && note.trim().length < 5 ? 'Add a short reason for your manager.' : null

  return (
    <div className="flex flex-col gap-4">
      <div className="text-[12.5px] text-muted">In class or busy part of the day? Use “Add time” to split the day, e.g. 5:30a–10a and 1p–10p.</div>
      <div className="flex flex-col">
        {DAY_NAMES.map((day, i) => {
          const d = a.days[i]
          return (
            <div key={day} className="flex flex-wrap items-start gap-x-4 gap-y-2 border-t border-line py-2.5 first:border-0">
              <label className="flex w-32 shrink-0 cursor-pointer items-center gap-2 pt-1.5 text-[13.5px]">
                <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={d.on} onChange={(e) => setDay(i, { on: e.target.checked })} aria-label={`Available ${day}`} />
                {day}
              </label>
              {d.on ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    {d.windows.map((w, k) => (
                      <div key={k} className="flex items-center gap-1.5">
                        <Input type="time" step={900} aria-label={`${day} from`} value={toTimeInput(w.from)} onChange={(e) => setWindow(i, k, { from: fromTimeInput(e.target.value) })} className="w-[8.75rem]" />
                        <span className="text-faint">to</span>
                        <Input type="time" step={900} aria-label={`${day} to`} value={toTimeInput(w.to)} onChange={(e) => setWindow(i, k, { to: fromTimeInput(e.target.value) })} className="w-[8.75rem]" />
                        {d.windows.length > 1 && <IconButton icon="x" label={`Remove this time on ${day}`} onClick={() => setDay(i, { windows: d.windows.filter((_, j) => j !== k) })} />}
                      </div>
                    ))}
                    {d.windows.length < MAX_WINDOWS && (
                      <button type="button" onClick={() => addWindow(i)} className="w-fit cursor-pointer text-[12.5px] text-accent hover:underline">
                        + Add time
                      </button>
                    )}
                  </div>
                  <label className="ml-auto flex items-center gap-2 text-[12.5px] text-muted">
                    Max hours
                    <Input type="number" min={1} max={12} step={0.5} value={hoursText(d.maxMinutes)} onChange={(e) => setDay(i, { maxMinutes: Math.round((Number(e.target.value) || 0) * 60) })} className="w-20" />
                  </label>
                </>
              ) : (
                <span className="pt-1.5 text-[13px] text-faint">Unavailable</span>
              )}
            </div>
          )
        })}
        <div className="flex gap-4 border-t border-line py-2.5 text-[13.5px] text-faint">
          <span className="w-32 pl-6">Sunday</span>
          <span>Closed</span>
        </div>
      </div>
      <Field label="Hours I'd like per week">
        <Input type="number" min={1} max={60} step={1} value={week} onChange={(e) => setWeek(e.target.value)} className="w-28" />
      </Field>
      {askNote && (
        <Field label="Why are you changing it? (your manager sees this)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. new class schedule starting January" />
        </Field>
      )}
      <ErrorNote error={save.error ?? (tried ? (problems[0] ?? noteProblem) : null)} />
      <div className="flex justify-end gap-2">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button variant="primary" loading={save.isPending} onClick={() => (problems.length || noteProblem ? setTried(true) : save.mutate(undefined, { onSuccess: onDone }))}>
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}

/** Favorite / Fine / Rather not per position, plus mornings or evenings. Shared by employees and managers. */
export function PreferencesForm({ initial, url, note, onDone }: { initial: Preferences | null; url: string; note: string; onDone: () => void }) {
  const [p, setP] = useState<Preferences>(() => (initial ? { positions: { ...initial.positions }, time: initial.time } : defaultPreferences()))
  const save = useAction(() => api(url, { method: 'PUT', body: p }))
  const problem = validatePreferences(p)[0]
  return (
    <div className="flex flex-col gap-4">
      <table className="w-full text-[13.5px]">
        <thead className="text-left text-[11px] uppercase tracking-wide text-faint">
          <tr>
            <th className="py-1 font-medium">Position</th>
            {(['like', 'ok', 'avoid'] as PositionPref[]).map((v) => (
              <th key={v} className="py-1 text-center font-medium">
                {POSITION_PREF_LABEL[v]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {POSITIONS.map((pos) => (
            <tr key={pos} className="border-t border-line">
              <td className="py-1.5">
                <span className="flex items-center gap-2">
                  <PositionSwatch position={pos} />
                  {POSITION_LABEL[pos]}
                </span>
              </td>
              {(['like', 'ok', 'avoid'] as PositionPref[]).map((v) => (
                <td key={v} className="py-1.5 text-center">
                  <input
                    type="radio"
                    className="h-4 w-4 accent-[var(--accent)]"
                    name={`pref-${pos}`}
                    aria-label={`${POSITION_LABEL[pos]}: ${POSITION_PREF_LABEL[v]}`}
                    checked={p.positions[pos as Position] === v}
                    onChange={() => setP({ ...p, positions: { ...p.positions, [pos]: v } })}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <div className="mb-1.5 text-[13.5px]">I prefer to work</div>
        <div className="flex flex-col gap-1.5">
          {(['am', 'pm', 'any'] as TimePref[]).map((t) => (
            <label key={t} className="flex cursor-pointer items-center gap-2 text-[13.5px]">
              <input type="radio" className="h-4 w-4 accent-[var(--accent)]" name="pref-time" checked={p.time === t} onChange={() => setP({ ...p, time: t })} />
              {TIME_PREF_LABEL[t]}
              {TIME_PREF_HINT[t] && <span className="text-faint">({TIME_PREF_HINT[t]})</span>}
            </label>
          ))}
        </div>
      </div>
      <div className="text-[12.5px] text-muted">{note}</div>
      <ErrorNote error={save.error ?? problem ?? null} />
      <div className="flex justify-end">
        <Button variant="primary" disabled={!!problem} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onDone })}>
          Save preferences
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Managers: change requests (dashboard) and preferences (team)
// ---------------------------------------------------------------------------

interface AvailabilityRequest {
  id: number
  userId: number
  name: string
  firstName: string
  role: Role | null
  note: string
  createdAt: number
  current: Availability | null
  requested: Availability
  conflicts: number
}

export function AvailabilityRequestsPanel({ storeId }: { storeId: number }) {
  const q = useApi<AvailabilityRequest[]>(`/availability/requests?storeId=${storeId}`)
  const [open, setOpen] = useState<AvailabilityRequest | null>(null)
  return (
    <Panel title="Availability change requests" className="mb-5">
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <div className="text-[13px] text-muted">No availability changes waiting.</div>
      ) : (
        <div className="flex flex-col gap-2">
          {q.data.map((r) => (
            <Row key={r.id} title={r.name} meta={`Sent ${fmtStamp(r.createdAt)} · “${r.note}”`} actions={<Button size="sm" onClick={() => setOpen(r)}>Review</Button>} />
          ))}
        </div>
      )}
      {open && <ReviewModal r={open} onClose={() => setOpen(null)} />}
    </Panel>
  )
}

function ReviewModal({ r, onClose }: { r: AvailabilityRequest; onClose: () => void }) {
  const [note, setNote] = useState('')
  const decide = useAction((approve: boolean) => api(`/availability/requests/${r.id}/decide`, { body: { approve, note } }))
  const go = (approve: boolean) => decide.mutate(approve, { onSuccess: () => (onClose(), toast(approve ? `${r.name}'s availability updated.` : 'Request denied.')) })
  return (
    <Modal
      open
      onClose={onClose}
      title={`Availability change · ${r.name}`}
      footer={
        <>
          <Button className="mr-auto" loading={decide.isPending} onClick={() => go(false)}>
            Deny
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={decide.isPending} onClick={() => go(true)}>
            Approve
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="text-[12.5px] text-muted">
          {r.role ? ROLE_LABEL[r.role] : 'Team member'} · sent {fmtStamp(r.createdAt)}
        </div>
        <blockquote className="border-l-2 border-line pl-3 text-[13.5px]">“{r.note}”</blockquote>
        <CompareTable current={r.current} requested={r.requested} />
        {r.conflicts > 0 && (
          <div>
            <Pill status="accent">
              {r.conflicts} upcoming scheduled shift{r.conflicts === 1 ? '' : 's'} would fall outside the new availability
            </Pill>
          </div>
        )}
        <Field label={`Note back to ${r.firstName}`}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional for approval, required to deny" />
        </Field>
        <ErrorNote error={decide.error} />
      </div>
    </Modal>
  )
}

export function PreferencesModal({ userId, name, initial, onClose }: { userId: number; name: string; initial: Preferences | null; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={`Preferences · ${name}`}>
      {!initial && <div className="mb-3 text-[12.5px] text-muted">Not set yet. Employees can set these themselves on their Availability page.</div>}
      <PreferencesForm
        initial={initial}
        url={`/availability/preferences/${userId}`}
        note="These help you build the schedule. They aren't guarantees: availability, coverage and your other rules still come first."
        onDone={() => (onClose(), toast(`Preferences saved for ${name}.`))}
      />
    </Modal>
  )
}
