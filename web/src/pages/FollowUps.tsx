// Team → Follow-ups: automatic follow-ups (new hires, 2-month check-ins, late clock-ins) plus the
// manager's own, each with a summary of the employee for the conversation.
import { useState } from 'react'
import { POSITION_LABEL, ROLE_LABEL, type Position, type Role } from '../../../shared/constants'
import { fmtDate } from '../../../shared/dates'
import { FOLLOW_UP_KIND_LABEL, type FollowUpKind } from '../../../shared/followups'
import { api, useAction, useApi, type FollowUp, type Person } from '../lib/api'
import { localToday } from '../lib/util'
import { Button, Empty, ErrorNote, Eyebrow, Field, Input, Loading, Modal, Pill, Row, Select, Textarea, toast, type Status } from '../ui/kit'

const KIND_STATUS: Record<FollowUpKind, Status> = {
  manual: 'neutral',
  new_hire_2w: 'info',
  new_hire_1m: 'info',
  trainee_checkin: 'info',
  role_checkin: 'success',
  late: 'pending',
}

export function KindPill({ kind }: { kind: FollowUpKind }) {
  return <Pill status={KIND_STATUS[kind]}>{FOLLOW_UP_KIND_LABEL[kind]}</Pill>
}

export function FollowUpsTab({ storeId, people, openId }: { storeId: number; people: Person[]; openId?: number | null }) {
  const q = useApi<FollowUp[]>(`/follow-ups?storeId=${storeId}`)
  const [userId, setUserId] = useState<number | ''>('')
  const [note, setNote] = useState('')
  const [dueDate, setDueDate] = useState(localToday())
  const [open, setOpen] = useState<number | null>(openId ?? null)
  const add = useAction(() => api('/follow-ups', { body: { userId, note, dueDate } }))
  const today = localToday()
  const rows = q.data ?? []
  const soon = rows.filter((f) => f.dueDate <= addDaysLocal(today, 14))
  const later = rows.filter((f) => f.dueDate > addDaysLocal(today, 14))
  const list = (fs: FollowUp[]) =>
    fs.map((f) => (
      <Row
        key={f.id}
        attention={f.dueDate < today}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {f.name} <KindPill kind={f.kind} />
          </span>
        }
        meta={`${f.dueDate < today ? 'Overdue' : 'Due'} ${fmtDate(f.dueDate, true)} · ${f.note}`}
        onClick={() => setOpen(f.id)}
        actions={
          <Button size="sm" onClick={() => setOpen(f.id)}>
            Open
          </Button>
        }
      />
    ))
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <div className="flex flex-col gap-2">
        {q.isLoading ? (
          <Loading />
        ) : !rows.length ? (
          <Empty title="No open follow-ups" />
        ) : (
          <>
            <Eyebrow>Next two weeks</Eyebrow>
            {soon.length ? list(soon) : <p className="text-sm text-ink-muted">Nothing due in the next two weeks.</p>}
            {later.length > 0 && (
              <>
                <Eyebrow className="mt-4">Later</Eyebrow>
                {list(later)}
              </>
            )}
          </>
        )}
      </div>
      <div className="flex h-fit flex-col gap-3">
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <Eyebrow>New follow-up</Eyebrow>
          <Field label="Team member">
            <Select value={userId} onChange={(e) => setUserId(Number(e.target.value) || '')}>
              <option value="">Choose…</option>
              {people
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Note">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Field label="Due">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <ErrorNote error={add.error} />
          <Button variant="primary" disabled={!userId || !note.trim()} loading={add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => (setNote(''), toast('Follow-up added.')) })}>
            Add follow-up
          </Button>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4 text-sm text-ink-muted">
          <Eyebrow className="mb-2">Added automatically</Eyebrow>
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>Trainees: every 2 weeks.</li>
            <li>Other new team members: 2 weeks and 1 month after their hire date.</li>
            <li>Animals, Shift Leaders and Assistant Managers: every 2 months.</li>
            <li>More than 3 late clock-ins (over 5 min) in 30 days, from Touchpoint timecards.</li>
          </ul>
        </div>
      </div>
      {open != null && <FollowUpModal id={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function addDaysLocal(d: string, n: number) {
  const t = new Date(`${d}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

interface Summary {
  followUp: FollowUp & { label: string; outcome: string | null }
  person: { id: number; name: string; role: Role | null; hireDate: string | null; daysEmployed: number | null; lastRaiseDate: string | null; nextReview: string | null; nextRaise: string | null }
  attendance: { late30: number; late90: number; lates: { date: string; minutesLate: number; scheduled: string; clockedIn: string; status: string }[] }
  hours: { scheduledMinutes: number; workedMinutes: number; shiftsScheduled: number; shiftsWorked: number; missingClockOuts: number; upcomingShifts: number }
  timecardFlags: { date: string; kind: 'missed_out' | 'retro' | 'edit'; text: string }[]
  preferences: { favorites: string[]; avoid: string[]; time: 'am' | 'pm' | 'any' } | null
  history: { id: number; kind: FollowUpKind; label: string; note: string; dueDate: string; doneAt: number | null; outcome: string | null; doneBy: string | null }[]
}

const shifts = (n: number) => `${n} shift${n === 1 ? '' : 's'}`
const hrs = (m: number) => `${Math.round(m / 6) / 10} hrs`
const tenure = (days: number) => (days < 60 ? `${days} days` : days < 730 ? `${Math.round(days / 30.4)} months` : `${Math.round((days / 365) * 10) / 10} years`)

export function FollowUpModal({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useApi<Summary>(`/follow-ups/${id}/summary`)
  const [outcome, setOutcome] = useState('')
  const done = useAction(() => api(`/follow-ups/${id}/done`, { body: { outcome } }))
  const s = q.data
  const isDone = s?.followUp.doneAt != null
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={s ? `${s.person.name} · ${s.followUp.label}` : 'Follow-up'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {!isDone && (
            <Button variant="primary" icon="check" loading={done.isPending} disabled={!s} onClick={() => done.mutate(undefined, { onSuccess: () => (toast('Follow-up done.'), onClose()) })}>
              Mark done
            </Button>
          )}
        </>
      }
    >
      {q.isLoading || !s ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-5 text-sm">
          <div className="rounded-lg border border-line bg-sunken p-3">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <KindPill kind={s.followUp.kind} />
              <span className="text-ink-muted">Due {fmtDate(s.followUp.dueDate, true)}</span>
            </div>
            <p>{s.followUp.note}</p>
          </div>

          <section className="grid gap-3 sm:grid-cols-3">
            <Fact label="Role" value={s.person.role ? ROLE_LABEL[s.person.role] : '—'} />
            <Fact label="With us" value={s.person.hireDate ? `${tenure(s.person.daysEmployed ?? 0)} (hired ${fmtDate(s.person.hireDate)})` : '—'} />
            <Fact label="Next review / raise" value={`${s.person.nextReview ? fmtDate(s.person.nextReview) : '—'} / ${s.person.nextRaise ? fmtDate(s.person.nextRaise) : '—'}`} />
          </section>

          <section>
            <Eyebrow className="mb-2">Hours, last 4 weeks</Eyebrow>
            <div className="grid gap-3 sm:grid-cols-3">
              <Fact label="Scheduled" value={`${hrs(s.hours.scheduledMinutes)} · ${shifts(s.hours.shiftsScheduled)}`} />
              <Fact label="On the clock" value={`${hrs(s.hours.workedMinutes)} · ${shifts(s.hours.shiftsWorked)}${s.hours.missingClockOuts ? ` + ${s.hours.missingClockOuts} missing clock-out` : ''}`} />
              <Fact label="Coming up" value={`${shifts(s.hours.upcomingShifts)} in the next 2 weeks`} />
            </div>
          </section>

          <section>
            <Eyebrow className="mb-2">Late clock-ins</Eyebrow>
            <p className={s.attendance.late30 > 3 ? 'font-medium text-accent' : ''}>
              {s.attendance.late30} in the last 30 days · {s.attendance.late90} in the last 90 days
            </p>
            {s.attendance.lates.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-ink-muted">
                {s.attendance.lates.map((l) => (
                  <li key={l.date + l.scheduled}>
                    {fmtDate(l.date, true)}: scheduled {l.scheduled}, clocked in {l.clockedIn} ({l.minutesLate} min late)
                  </li>
                ))}
              </ul>
            )}
          </section>

          {s.timecardFlags.length > 0 && (
            <section>
              <Eyebrow className="mb-2">Timecard problems, last 4 weeks</Eyebrow>
              <ul className="flex flex-col gap-1 text-ink-muted">
                {s.timecardFlags.map((f, i) => (
                  <li key={i}>{f.text}</li>
                ))}
              </ul>
            </section>
          )}

          {s.preferences && (
            <section>
              <Eyebrow className="mb-2">Preferences</Eyebrow>
              <p>
                Favorite: {s.preferences.favorites.map((p) => POSITION_LABEL[p as Position] ?? p).join(', ') || 'none'} · Rather not:{' '}
                {s.preferences.avoid.map((p) => POSITION_LABEL[p as Position] ?? p).join(', ') || 'none'} · {s.preferences.time === 'am' ? 'Mornings' : s.preferences.time === 'pm' ? 'Evenings' : 'No time preference'}
              </p>
            </section>
          )}

          <section>
            <Eyebrow className="mb-2">Earlier follow-ups</Eyebrow>
            {s.history.length === 0 ? (
              <p className="text-ink-muted">None yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {s.history.map((h) => (
                  <li key={h.id} className="rounded-lg border border-line p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <KindPill kind={h.kind} />
                      <span className="text-ink-muted">{h.doneAt ? `Done ${fmtDate(new Date(h.doneAt).toISOString().slice(0, 10))}${h.doneBy ? ` by ${h.doneBy}` : ''}` : `Open · due ${fmtDate(h.dueDate)}`}</span>
                    </div>
                    {h.outcome ? <p className="mt-1">{h.outcome}</p> : <p className="mt-1 text-ink-muted">{h.note}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {isDone ? (
            <p className="text-ink-muted">Done{s.followUp.outcome ? `: ${s.followUp.outcome}` : '.'}</p>
          ) : (
            <Field label="How did it go? (optional)" hint="Kept with this follow-up and shown next time.">
              <Textarea rows={3} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="e.g. Talked about opening on time; agreed to set two alarms." />
            </Field>
          )}
          <ErrorNote error={done.error} />
        </div>
      )}
    </Modal>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="mt-0.5 font-medium">{value}</div>
    </div>
  )
}
