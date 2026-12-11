// Team → Follow-ups: automatic follow-ups (check-ins, late clock-ins, raise checks) plus the
// manager's own, each with a summary of the employee for the conversation.
// Raise checks (decided Dec 10, 2026): raises are based on performance, not time. A raise check closes only by
// recommending a raise or promotion (regionals and admins: changing it) or by choosing Wait, which sets the next one.
import { useState } from 'react'
import { POSITION_LABEL, ROLE_LABEL, ROLES, type Position, type Role } from '../../../shared/constants'
import { addDays, fmtDate, fmtDateLong, fmtMoney } from '../../../shared/dates'
import { FOLLOW_UP_KIND_LABEL, type FollowUpKind, type RaiseDecision } from '../../../shared/followups'
import { percentChange } from '../../../shared/rules'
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
  raise_check: 'warning',
}

const DECISION_LABEL: Record<RaiseDecision, string> = { wait: 'Wait', recommended: 'Recommended', raised: 'Raised' }
const dollarsToCents = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 100))
const centsToDollars = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2))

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
            <li>Animals, Shift Leaders and Assistant Managers: every 2 months.</li>
            <li>More than 3 late clock-ins (over 5 min) in 30 days, from Touchpoint timecards.</li>
            <li>Raise checks: after 90 days (Trainees) or a year at the same role and wage, decide whether to recommend a raise or wait. Raises are based on performance, not time.</li>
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
  attendance: { late30: number; late90: number; noShow90: number; lates: { date: string; kind: 'late' | 'no_show'; minutesLate: number; scheduled: string; clockedIn: string | null; status: string }[] }
  hours: { scheduledMinutes: number; workedMinutes: number; shiftsScheduled: number; shiftsWorked: number; missingClockOuts: number; upcomingShifts: number }
  timecardFlags: { date: string; kind: 'missed_out' | 'retro' | 'edit'; text: string }[]
  preferences: { favorites: string[]; avoid: string[]; time: 'am' | 'pm' | 'any' } | null
  raise: {
    gradeSince: string | null
    daysInGrade: number | null
    wageCents: number | null
    waitsInARow: number
    waitChoices: number[]
    maxWaitDays: number
    canRecommend: boolean
    canEditPay: boolean
    lastRequest: { status: string; createdAt: number; toRole: Role | null; toWageCents: number | null; decisionNote: string | null } | null
  } | null
  history: { id: number; kind: FollowUpKind; decision: RaiseDecision | null; label: string; note: string; dueDate: string; doneAt: number | null; outcome: string | null; doneBy: string | null }[]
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
          {!isDone && s?.followUp.kind !== 'raise_check' && (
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

          {s.raise && <RaiseFacts s={s} />}

          <section className="grid gap-3 sm:grid-cols-3">
            <Fact label="Role" value={s.person.role ? ROLE_LABEL[s.person.role] : '—'} />
            <Fact label="With us" value={s.person.hireDate ? `${tenure(s.person.daysEmployed ?? 0)} (hired ${fmtDate(s.person.hireDate)})` : '—'} />
            <Fact label="Next review / raise check" value={`${s.person.nextReview ? fmtDate(s.person.nextReview) : '—'} / ${s.person.nextRaise ? fmtDate(s.person.nextRaise) : '—'}`} />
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
            <Eyebrow className="mb-2">Attendance</Eyebrow>
            <p className={s.attendance.late30 > 3 ? 'font-medium text-accent' : ''}>
              {s.attendance.late30} in the last 30 days · {s.attendance.late90} in the last 90 days
              {s.attendance.noShow90 > 0 && ` · ${s.attendance.noShow90} no clock-in${s.attendance.noShow90 === 1 ? '' : 's'} in 90 days`}
            </p>
            {s.attendance.lates.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-ink-muted">
                {s.attendance.lates.map((l) => (
                  <li key={l.date + l.scheduled}>
                    {l.kind === 'no_show' ? `${fmtDate(l.date, true)}: scheduled ${l.scheduled}, no clock-in` : `${fmtDate(l.date, true)}: scheduled ${l.scheduled}, clocked in ${l.clockedIn} (${l.minutesLate} min late)`}
                    {l.status === 'logged' ? ' · logged' : ''}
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
                      {h.decision && <Pill status="neutral">{DECISION_LABEL[h.decision]}</Pill>}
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
          ) : s.raise ? (
            <RaiseDecide s={s} onDone={onClose} />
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

function RaiseFacts({ s }: { s: Summary }) {
  const r = s.raise!
  return (
    <section className="flex flex-col gap-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <Fact label="Same role and wage since" value={r.gradeSince ? `${fmtDateLong(r.gradeSince)}${r.daysInGrade != null ? ` (${tenure(r.daysInGrade)})` : ''}` : '—'} />
        <Fact label="Current wage" value={r.wageCents != null ? `${fmtMoney(r.wageCents)}/hr` : '—'} />
        <Fact label="Waits in a row" value={String(r.waitsInARow)} />
      </div>
      {r.lastRequest && (
        <p className="text-ink-muted">
          Last recommendation {fmtDate(new Date(r.lastRequest.createdAt).toISOString().slice(0, 10))}: {r.lastRequest.status.replace('_', ' ')}
          {r.lastRequest.decisionNote ? ` · “${r.lastRequest.decisionNote}”` : ''}
        </p>
      )}
      <p className="text-ink-muted">Raises are based on performance, not time. Use the hours, attendance and earlier follow-ups below to decide.</p>
    </section>
  )
}

/** Close a raise check: recommend (managers) or change (regionals and admins) a raise or promotion, or wait. */
function RaiseDecide({ s, onDone }: { s: Summary; onDone: () => void }) {
  const r = s.raise!
  const [mode, setMode] = useState<'raise' | 'wait' | null>(null)
  const [role, setRole] = useState<Role | ''>(s.person.role ?? '')
  const [wage, setWage] = useState(centsToDollars(r.wageCents))
  const [note, setNote] = useState('')
  const today = localToday()
  const [nextDate, setNextDate] = useState(addDays(today, r.waitChoices[1] ?? 60))
  const raise = useAction(() =>
    r.canEditPay
      ? api(`/team/${s.person.id}`, { method: 'PATCH', body: { role: role || null, wageCents: dollarsToCents(wage), reason: note } })
      : api('/raises', { body: { userId: s.person.id, toRole: role || null, toWageCents: dollarsToCents(wage), note } }),
  )
  const wait = useAction(() => api(`/follow-ups/${s.followUp.id}/wait`, { body: { nextDate, note } }))
  const pct = percentChange(r.wageCents, dollarsToCents(wage))
  const roles = r.canEditPay ? ROLES : ROLES.filter((x) => x !== 'manager')
  const unchanged = role === (s.person.role ?? '') && dollarsToCents(wage) === r.wageCents
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <Eyebrow>Decide</Eyebrow>
      {!r.canRecommend && !r.canEditPay ? (
        <p className="text-ink-muted">You can choose Wait. A raise or promotion for this person goes through the regional manager.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {(r.canRecommend || r.canEditPay) && (
          <Button variant={mode === 'raise' ? 'primary' : 'secondary'} icon="send" onClick={() => setMode('raise')}>
            {r.canEditPay ? 'Raise or promote' : 'Recommend a raise or promotion'}
          </Button>
        )}
        <Button variant={mode === 'wait' ? 'primary' : 'secondary'} onClick={() => setMode('wait')}>
          Wait
        </Button>
      </div>
      {mode === 'raise' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="New role">
              <Select value={role} onChange={(e) => setRole(e.target.value as Role | '')}>
                {roles.map((x) => (
                  <option key={x} value={x}>
                    {ROLE_LABEL[x]}
                    {x === s.person.role ? ' (current)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="New hourly wage ($)" hint={pct != null && pct !== 0 ? `${pct > 0 ? '+' : ''}${pct}% from ${fmtMoney(r.wageCents)}` : `Current ${fmtMoney(r.wageCents)}`}>
              <Input type="number" min={0} step={0.05} value={wage} onChange={(e) => setWage(e.target.value)} />
            </Field>
          </div>
          <Field label={r.canEditPay ? 'Reason (saved to the audit log)' : 'Why? (required)'}>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <ErrorNote error={raise.error} />
          <div>
            <Button
              variant="primary"
              disabled={!note.trim() || unchanged}
              loading={raise.isPending}
              onClick={() => raise.mutate(undefined, { onSuccess: () => (toast(r.canEditPay ? 'Saved. The raise check is closed.' : 'Sent to your regional manager. The raise check is closed.'), onDone()) })}
            >
              {r.canEditPay ? 'Save change' : 'Send recommendation'}
            </Button>
          </div>
        </>
      )}
      {mode === 'wait' && (
        <>
          <Field label="Look again on">
            <div className="flex flex-wrap items-center gap-2">
              {r.waitChoices.map((d) => (
                <Button key={d} size="sm" variant={nextDate === addDays(today, d) ? 'primary' : 'secondary'} onClick={() => setNextDate(addDays(today, d))}>
                  {d} days
                </Button>
              ))}
              <Input className="w-40" type="date" min={addDays(today, 1)} max={addDays(today, r.maxWaitDays)} value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
            </div>
          </Field>
          <Field label="Why wait? (required)" hint="Shown on the next raise check, so you can see whether it happened.">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Needs to get faster on Hot Bar and open on time for a month." />
          </Field>
          <ErrorNote error={wait.error} />
          <div>
            <Button variant="primary" disabled={!note.trim()} loading={wait.isPending} onClick={() => wait.mutate(undefined, { onSuccess: () => (toast(`Next raise check set for ${fmtDate(nextDate)}.`), onDone()) })}>
              Wait until {fmtDate(nextDate)}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
