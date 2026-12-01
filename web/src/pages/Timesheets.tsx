import { useState } from 'react'
import { PUNCH_LABEL, PUNCH_TYPES, type PunchType } from '../../../shared/constants'
import { dowLabel, fmtDate, fmtDuration, fmtHours, fmtMinutesOfDay, fmtTimeIn, fmtWeek } from '../../../shared/dates'
import { useApp } from '../App'
import { api, useAction, useApi, type MissedPunch, type Punch, type TimesheetRow } from '../lib/api'
import { fromTimeInput, toTimeInput, useWeekParam } from '../lib/util'
import { Button, Checkbox, cx, Empty, ErrorNote, Field, IconButton, Input, Loading, Modal, PageHeader, Panel, Pill, Row, Select, toast } from '../ui/kit'
import { WeekPicker } from '../ui/WeekPicker'
import { mondayOf } from '../../../shared/dates'

interface TS {
  week: string
  days: string[]
  rows: TimesheetRow[]
  timezone: string
  overtimeThreshold: number
  missed: MissedPunch[]
}

export function TimesheetsPage() {
  const { store } = useApp()
  const [week, setWeek] = useWeekParam()
  const [person, setPerson] = useState<TimesheetRow | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const q = useApi<TS>(store ? `/timesheets?storeId=${store.id}&week=${week}` : null)
  const approve = useAction((v: { userIds: number[]; reopen?: boolean }) => api<{ approved?: number }>('/timesheets/approve', { body: { storeId: store!.id, week, ...v } }))
  if (!store) return null
  if (q.isLoading || !q.data) return <Loading />
  const d = q.data
  const ready = d.rows.filter((r) => !r.approved && !r.needsFix && r.workedMinutes > 0 && !r.sessions.some((s) => s.open))
  const totals = d.rows.reduce((a, r) => ({ sched: a.sched + r.scheduledMinutes, worked: a.worked + r.workedMinutes }), { sched: 0, worked: 0 })
  const toggle = (id: number) => setSelected((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))))
  const doApprove = (ids: number[]) =>
    approve.mutate({ userIds: ids }, { onSuccess: (r) => (setSelected(new Set()), toast(`Approved ${r.approved} timesheet${r.approved === 1 ? '' : 's'}.`)), onError: (e) => toast(e.message) })

  return (
    <div className="animate-fade-in">
      <PageHeader title="Timesheets" subtitle={`${store.name} · scheduled vs. actual hours`} actions={<WeekPicker week={week} onChange={(w) => (setWeek(w), setSelected(new Set()))} back={26} ahead={1} />} />

      {d.missed.length > 0 && (
        <Panel title="Missed punches" className="mb-5" actions={<Pill status="warning">{d.missed.length} to fix</Pill>}>
          <div className="flex flex-col gap-2">
            {d.missed.map((m, i) => (
              <Row
                key={i}
                attention
                title={m.name}
                meta={`${fmtDate(m.date, true)}${m.clockIn ? ` · in at ${fmtTimeIn(m.clockIn, d.timezone)}` : ''} · ${m.problem}`}
                actions={
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const w = mondayOf(m.date)
                      if (w !== week) setWeek(w)
                      setPerson({ userId: m.userId, name: m.name } as TimesheetRow)
                    }}
                  >
                    Fix
                  </Button>
                }
              />
            ))}
          </div>
        </Panel>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] tabular-nums text-muted">
          Scheduled {fmtDuration(totals.sched)} · Worked {fmtDuration(totals.worked)}
        </span>
        <div className="ml-auto flex gap-2">
          {selected.size > 0 && (
            <Button loading={approve.isPending} onClick={() => doApprove([...selected])}>
              Approve selected ({selected.size})
            </Button>
          )}
          <Button variant="primary" icon="check" disabled={ready.length === 0} loading={approve.isPending} onClick={() => doApprove(ready.map((r) => r.userId))}>
            Approve all ready ({ready.length})
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[860px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line text-[11px] font-medium uppercase tracking-wide text-faint">
              <th className="w-8 px-3 py-2.5" />
              <th className="px-2 py-2.5">Team member</th>
              {d.days.map((day) => (
                <th key={day} className="px-2 py-2.5 text-right">
                  {dowLabel(day)} <span className="normal-case tracking-normal">{fmtDate(day).split(' ')[1]}</span>
                </th>
              ))}
              <th className="px-2 py-2.5 text-right">Sched.</th>
              <th className="px-2 py-2.5 text-right">Worked</th>
              <th className="px-3 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.length === 0 && (
              <tr>
                <td colSpan={11} className="p-6">
                  <Empty title="No hours this week" icon="clock" />
                </td>
              </tr>
            )}
            {d.rows.map((r) => {
              const diff = r.workedMinutes - r.scheduledMinutes
              const open = r.sessions.some((s) => s.open && !s.missed)
              return (
                <tr key={r.userId} className="cursor-pointer border-b border-line transition-colors last:border-b-0 hover:bg-hover" onClick={() => setPerson(r)}>
                  <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                    {!r.approved && !r.needsFix && r.workedMinutes > 0 && !open && <input type="checkbox" aria-label={`Select ${r.name}`} checked={selected.has(r.userId)} onChange={() => toggle(r.userId)} className="h-4 w-4 cursor-pointer accent-[var(--accent)]" />}
                  </td>
                  <td className="px-2 py-2.5 text-[14px] font-medium">{r.name}</td>
                  {r.byDay.map((b) => (
                    <td key={b.date} className="px-2 py-2.5 text-right tabular-nums">
                      <div className={cx('text-[13px]', b.workedMinutes === 0 && 'text-faint')}>{b.workedMinutes ? fmtHours(b.workedMinutes) : '–'}</div>
                      {b.scheduledMinutes > 0 && <div className="text-[11px] text-faint">{fmtHours(b.scheduledMinutes)}</div>}
                    </td>
                  ))}
                  <td className="px-2 py-2.5 text-right text-[13px] tabular-nums text-muted">{fmtHours(r.scheduledMinutes)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    <div className="text-[14px] font-medium">{fmtHours(r.workedMinutes)}</div>
                    {r.scheduledMinutes > 0 && Math.abs(diff) >= 15 && <div className={cx('text-[11px]', diff > 0 ? 'text-accent' : 'text-muted')}>{diff > 0 ? '+' : ''}{fmtDuration(diff)}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {r.approved ? <Pill status="success">Approved</Pill> : r.needsFix ? <Pill status="warning">Needs fix</Pill> : open ? <Pill status="info">On the clock</Pill> : r.workedMinutes > 0 ? <Pill status="pending">Ready</Pill> : <Pill>No hours</Pill>}
                      {r.overtimeMinutes > 0 && <Pill status="accent">OT {fmtDuration(r.overtimeMinutes)}</Pill>}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12px] text-faint">Top number is hours worked; smaller number is hours scheduled. Unpaid breaks are not counted. Overtime starts after {d.overtimeThreshold / 60} hours.</p>

      {person && <PunchEditor userId={person.userId} week={week} row={d.rows.find((r) => r.userId === person.userId) ?? null} days={d.days} timezone={d.timezone} onClose={() => setPerson(null)} onReopen={(id) => approve.mutate({ userIds: [id], reopen: true }, { onSuccess: () => toast('Week reopened for edits.') })} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Punch editor: every add / change / delete needs a reason (audit-logged).
// ---------------------------------------------------------------------------

function PunchEditor({ userId, week, row, days, timezone, onClose, onReopen }: { userId: number; week: string; row: TimesheetRow | null; days: string[]; timezone: string; onClose: () => void; onReopen: (id: number) => void }) {
  const q = useApi<{ name: string; punches: Punch[] }>(`/timesheets/punches?userId=${userId}&week=${week}`)
  const [edit, setEdit] = useState<Partial<Punch> & { mode: 'add' | 'edit' | 'delete' } | null>(null)
  const locked = !!row?.approved
  return (
    <Modal open onClose={onClose} wide title={`${q.data?.name ?? row?.name ?? ''} · ${fmtWeek(week)}`}>
      {q.isLoading ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-4">
          {row && (
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ['Scheduled', fmtDuration(row.scheduledMinutes)],
                ['Worked', fmtDuration(row.workedMinutes)],
                ['Unpaid breaks', fmtDuration(row.sessions.reduce((a, s) => a + s.unpaidBreakMinutes, 0))],
              ].map(([l, v]) => (
                <div key={l} className="rounded-xl border border-line bg-surface p-2.5">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{l}</div>
                  <div className="text-[17px] font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
          )}
          {row?.sessions.some((s) => s.issues.length || s.missed) && (
            <div className="flex flex-col gap-1">
              {row.sessions
                .filter((s) => s.issues.length || s.missed)
                .map((s, i) => (
                  <Pill key={i} status="warning">
                    {fmtDate(s.date, true)}: {s.issues[0] ?? (s.breaks.some((b) => b.end == null) ? 'Break never ended' : 'Never clocked out')}
                  </Pill>
                ))}
            </div>
          )}
          {locked && (
            <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-surface px-3 py-2 text-[13px]">
              This week is approved, so punches are locked.
              <Button size="sm" onClick={() => onReopen(userId)}>
                Reopen
              </Button>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            {q.data?.punches.length === 0 && <Empty title="No punches this week" icon="clock" />}
            {q.data?.punches.map((p) => (
              <div key={p.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
                <div className="w-24 text-[13px] tabular-nums text-muted">{fmtDate(p.date, true)}</div>
                <div className="w-20 text-[14px] font-medium tabular-nums">{fmtMinutesOfDay(p.minutes)}</div>
                <div className="flex-1 text-[13px]">
                  {PUNCH_LABEL[p.type]}
                  {p.type === 'break_start' && <span className="text-muted"> · {p.breakPaid ? 'paid' : 'unpaid'}</span>}
                  {p.source === 'manager' && <span className="text-faint"> · added by manager</span>}
                </div>
                {!locked && (
                  <>
                    <IconButton icon="settings" label="Edit punch" onClick={() => setEdit({ ...p, mode: 'edit' })} />
                    <IconButton icon="trash" label="Delete punch" onClick={() => setEdit({ ...p, mode: 'delete' })} />
                  </>
                )}
              </div>
            ))}
          </div>
          {!locked && (
            <div>
              <Button icon="plus" onClick={() => setEdit({ mode: 'add', type: 'clock_out', date: days.find((d) => row?.sessions.some((s) => s.missed && s.date === d)) ?? days[0], minutes: 14 * 60 })}>
                Add missing punch
              </Button>
            </div>
          )}
          {edit && <PunchForm userId={userId} days={days} init={edit} timezone={timezone} onDone={() => setEdit(null)} />}
        </div>
      )}
    </Modal>
  )
}

function PunchForm({ userId, days, init, onDone }: { userId: number; days: string[]; init: Partial<Punch> & { mode: 'add' | 'edit' | 'delete' }; timezone: string; onDone: () => void }) {
  const [type, setType] = useState<PunchType>(init.type ?? 'clock_out')
  const [date, setDate] = useState(init.date ?? days[0])
  const [time, setTime] = useState(toTimeInput(init.minutes ?? 14 * 60))
  const [paid, setPaid] = useState(!!init.breakPaid)
  const [reason, setReason] = useState('')
  const save = useAction(() => {
    const body = { type, date, minutes: fromTimeInput(time), breakPaid: paid, reason }
    if (init.mode === 'add') return api('/timesheets/punches', { body: { userId, ...body } })
    if (init.mode === 'edit') return api(`/timesheets/punches/${init.id}`, { method: 'PATCH', body })
    return api(`/timesheets/punches/${init.id}?reason=${encodeURIComponent(reason)}`, { method: 'DELETE' })
  })
  return (
    <div className="animate-fade-in flex flex-col gap-3 rounded-xl border border-line-strong bg-bg p-3">
      <div className="text-[15px] font-semibold">{init.mode === 'add' ? 'Add punch' : init.mode === 'edit' ? 'Change punch' : 'Delete punch'}</div>
      {init.mode !== 'delete' && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value as PunchType)}>
              {PUNCH_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PUNCH_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Day">
            <Select value={date} onChange={(e) => setDate(e.target.value)}>
              {days.map((d) => (
                <option key={d} value={d}>
                  {fmtDate(d, true)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Time">
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          {type === 'break_start' && <Checkbox checked={paid} onChange={setPaid} label="Paid break" />}
        </div>
      )}
      {init.mode === 'delete' && (
        <div className="text-[13px] text-muted">
          {PUNCH_LABEL[init.type!]} on {fmtDate(init.date!, true)} at {fmtMinutesOfDay(init.minutes!)}
        </div>
      )}
      <Field label="Reason (required, saved in the audit log)">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Forgot to clock out; confirmed with shift leader" />
      </Field>
      <ErrorNote error={save.error} />
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!reason.trim()} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onDone(), toast('Saved.')) })}>
          {init.mode === 'delete' ? 'Delete punch' : 'Save punch'}
        </Button>
      </div>
    </div>
  )
}
