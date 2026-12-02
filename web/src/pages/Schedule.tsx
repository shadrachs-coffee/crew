import { useMemo, useState, type ReactNode } from 'react'
import type { AutoRules } from '../../../shared/autoschedule'
import { POSITION_LABEL, POSITION_SHORT, POSITIONS, ROLE_LABEL, ROLES, type Position, type Role } from '../../../shared/constants'
import { dowLabel, fmtDate, fmtDuration, fmtMinutesOfDay, fmtWeek } from '../../../shared/dates'
import { coverage, shiftMinutes } from '../../../shared/rules'
import { useApp } from '../App'
import { api, useAction, useApi, type SchedulePayload, type Segment, type Shift } from '../lib/api'
import { fromTimeInput, toTimeInput, useWeekParam } from '../lib/util'
import { Button, cx, ErrorNote, Field, Icon, IconButton, Input, Loading, Modal, PageHeader, Pill, PositionLegend, PositionSwatch, SegmentBar, Select, toast, Textarea } from '../ui/kit'
import { WeekPicker } from '../ui/WeekPicker'

export function SchedulePage() {
  const { store } = useApp()
  const [week, setWeek] = useWeekParam()
  const [roleFilter, setRoleFilter] = useState<Role | ''>('')
  const [editing, setEditing] = useState<{ shift?: Shift; userId?: number; date?: string } | null>(null)
  const [confirm, setConfirm] = useState<'clear' | 'publish' | 'generate' | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [showAllWarnings, setShowAllWarnings] = useState(false)
  const q = useApi<SchedulePayload>(store ? `/schedule?storeId=${store.id}&week=${week}` : null)
  const copy = useAction(() => api<{ copied: number; skipped: string[] }>('/schedule/copy', { body: { storeId: store!.id, week } }))
  const clear = useAction(() => api<{ removed: number }>('/schedule/clear', { body: { storeId: store!.id, week } }))
  const publish = useAction(() => api<{ notified: number }>('/schedule/publish', { body: { storeId: store!.id, week } }))
  const generate = useAction(() => api<{ created: number; removed: number; days: string[]; unfilled: string[] }>('/schedule/generate', { body: { storeId: store!.id, week } }))

  const runGenerate = () =>
    generate.mutate(undefined, {
      onSuccess: (r) => {
        setConfirm(null)
        toast(r.unfilled.length ? `Scheduled ${r.created} shifts. ${r.unfilled.length} left for you to fill.` : `Scheduled ${r.created} shifts.`)
      },
      onError: (e) => toast(e.message),
    })

  const d = q.data
  const hours = useMemo(() => {
    const m = new Map<number, number>()
    for (const s of d?.shifts ?? []) m.set(s.userId, (m.get(s.userId) ?? 0) + shiftMinutes(s))
    return m
  }, [d])
  const cov = useMemo(() => coverage(d?.shifts ?? []), [d])

  if (!store) return null
  if (q.isLoading || !d) return <Loading />

  const people = d.people
    .filter((p) => !roleFilter || p.role === roleFilter)
    .sort((a, b) => ROLES.indexOf(b.role ?? 'trainee') - ROLES.indexOf(a.role ?? 'trainee') || a.name.localeCompare(b.name))
  const totalMinutes = d.shifts.reduce((a, s) => a + shiftMinutes(s), 0)
  const fillDays = d.days.filter((day) => day > d.today && day <= d.lastWeek)
  const replacing = d.shifts.filter((s) => fillDays.includes(s.date)).length
  const offOn = (userId: number, date: string) => d.timeOff.find((t) => t.userId === userId && t.startDate <= date && date <= t.endDate)

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Schedule"
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {store.name} · Mon–Sat (closed Sundays)
            {d.status === 'published' ? <Pill status="success">Published</Pill> : <Pill status="neutral">Draft</Pill>}
            {d.editedSincePublish && <Pill status="pending">Edited since publishing</Pill>}
          </span>
        }
        actions={<WeekPicker week={week} onChange={setWeek} ahead={13} />}
      />

      <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[14px] font-medium">Auto-schedule</span>
          <Button variant="primary" icon="calendar" disabled={fillDays.length === 0} loading={generate.isPending} onClick={() => (replacing ? setConfirm('generate') : runGenerate())}>
            Generate this week
          </Button>
          <Button icon="settings" onClick={() => setRulesOpen(true)}>
            Rules
          </Button>
        </div>
        <p className="text-[12.5px] text-muted">{rulesSummary(d.rules)}</p>
      </div>
      {generate.data?.unfilled.length ? (
        <div className="mb-4 rounded-xl border border-line bg-surface p-3 text-[12.5px] text-muted">
          <div className="mb-1 font-medium text-ink">Left for you to fill</div>
          {generate.data.unfilled.map((s) => (
            <div key={s}>{s}</div>
          ))}
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label="Filter by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as Role | '')} className="w-44">
          <option value="">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </Select>
        <Button
          icon="copy"
          disabled={!d.editable}
          loading={copy.isPending}
          onClick={() =>
            copy.mutate(undefined, {
              onSuccess: (r) => toast(r.skipped.length ? `Copied ${r.copied} shifts. Skipped ${r.skipped.length} that broke a rule.` : `Copied ${r.copied} shifts from last week.`),
              onError: (e) => toast(e.message),
            })
          }
        >
          Copy last week
        </Button>
        <Button icon="trash" disabled={!d.editable || d.shifts.length === 0} onClick={() => setConfirm('clear')}>
          Clear week
        </Button>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-[12.5px] tabular-nums text-muted">
            {d.shifts.length} shifts · {fmtDuration(totalMinutes)}
          </span>
          <Button variant="primary" icon="send" disabled={!d.editable || (d.status === 'published' && !d.editedSincePublish)} onClick={() => setConfirm('publish')}>
            {d.status === 'published' ? 'Republish' : 'Publish'}
          </Button>
        </div>
      </div>
      {copy.data?.skipped.length ? (
        <div className="mb-4 rounded-xl border border-line bg-surface p-3 text-[12.5px] text-muted">
          <div className="mb-1 font-medium text-ink">Not copied</div>
          {copy.data.skipped.map((s) => (
            <div key={s}>{s}</div>
          ))}
        </div>
      ) : null}
      {!d.editable && <div className="mb-4 text-[12.5px] text-muted">This week can’t be edited (it’s in the past or more than 13 weeks out).</div>}

      {d.warnings.length > 0 && (
        <div className="mb-4 rounded-xl border border-line bg-surface p-3 text-[12.5px]">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-accent">
            <Icon name="alert" className="h-3.5 w-3.5" />
            {d.warnings.length === 1 ? '1 rule warning' : `${d.warnings.length} rule warnings`}
          </div>
          <div className="text-muted">
            {(showAllWarnings ? d.warnings : d.warnings.slice(0, 4)).map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
          {d.warnings.length > 4 && (
            <Button size="sm" variant="ghost" className="mt-1.5" onClick={() => setShowAllWarnings(!showAllWarnings)}>
              {showAllWarnings ? 'Show fewer' : `Show all ${d.warnings.length}`}
            </Button>
          )}
        </div>
      )}

      <div className="mb-3">
        <PositionLegend />
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[920px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line">
              <th className="sticky left-0 z-10 w-48 bg-surface px-3 py-2.5 text-[11px] font-medium uppercase tracking-wide text-faint">Team member</th>
              {d.days.map((day) => (
                <th key={day} className={cx('px-2 py-2.5 align-bottom', day === d.today && 'bg-sunken/60')}>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{dowLabel(day)}</div>
                  <div className={cx('text-[14.5px] font-medium tabular-nums', day === d.today && 'text-accent')}>{fmtDate(day)}</div>
                </th>
              ))}
              <th className="w-20 px-3 py-2.5 text-right text-[11px] font-medium uppercase tracking-wide text-faint">Hours</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const mins = hours.get(p.id) ?? 0
              const over = mins > d.overtimeMinutes
              return (
                <tr key={p.id} className="border-b border-line last:border-b-0">
                  <td className="sticky left-0 z-10 bg-surface px-3 py-2 align-top">
                    <div className="truncate text-[14px] font-medium">{p.name}</div>
                    <div className="text-[12px] text-muted">{p.role ? ROLE_LABEL[p.role] : '—'}</div>
                  </td>
                  {d.days.map((day) => {
                    const shifts = d.shifts.filter((s) => s.userId === p.id && s.date === day)
                    const off = offOn(p.id, day)
                    return (
                      <td key={day} className={cx('min-w-[118px] px-1.5 py-1.5 align-top', day === d.today && 'bg-sunken/60')}>
                        <div className="flex flex-col gap-1">
                          {off && <Pill status={off.status === 'approved' ? 'inert' : 'pending'}>{off.status === 'approved' ? 'Time off' : 'Requested off'}</Pill>}
                          {shifts.map((s) => (
                            <ShiftChip key={s.id} shift={s} onClick={() => d.editable && setEditing({ shift: s })} />
                          ))}
                          {d.editable && !(off?.status === 'approved') && (
                            <button
                              type="button"
                              onClick={() => setEditing({ userId: p.id, date: day })}
                              className={cx('flex h-7 cursor-pointer items-center justify-center rounded-lg text-[12px] text-faint transition-[background-color,color,opacity] duration-150 hover:bg-hover hover:text-ink', shifts.length > 0 && 'md:opacity-0 md:hover:opacity-100 md:focus-visible:opacity-100')}
                            >
                              <Icon name="plus" className="h-3.5 w-3.5" />
                              {!shifts.length && <span className="ml-1">Add</span>}
                            </button>
                          )}
                        </div>
                      </td>
                    )
                  })}
                  <td className="px-3 py-2 text-right align-top">
                    <div className={cx('text-[14px] font-medium tabular-nums', over && 'text-accent')}>{fmtDuration(mins)}</div>
                    {over && <div className="text-[11px] text-accent">Over {d.overtimeMinutes / 60}h</div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong bg-sunken/40">
              <td className="sticky left-0 z-10 bg-surface px-3 py-2.5 align-top">
                <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Coverage</div>
                <div className="text-[12px] text-muted">People per position</div>
              </td>
              {d.days.map((day) => {
                const c = cov.get(day) ?? {}
                return (
                  <td key={day} className="px-2 py-2 align-top">
                    <div className="flex flex-col gap-0.5">
                      {POSITIONS.map((pos) => {
                        const n = c[pos] ?? 0
                        return (
                          <div key={pos} className={cx('flex items-center gap-1.5 text-[12px] tabular-nums', n === 0 ? 'font-medium text-accent' : 'text-muted')}>
                            <PositionSwatch position={pos} className="h-2 w-2 rounded-[2px]" />
                            <span className="w-7">{POSITION_SHORT[pos]}</span>
                            <span>{n === 0 ? 'none' : n}</span>
                          </div>
                        )
                      })}
                    </div>
                  </td>
                )
              })}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {editing && <ShiftModal data={d} init={editing} onClose={() => setEditing(null)} />}
      {rulesOpen && <RulesModal storeId={store.id} storeName={store.name} initial={d.rules} onClose={() => setRulesOpen(false)} />}

      <Modal
        open={confirm === 'generate'}
        onClose={() => setConfirm(null)}
        title="Replace this week’s shifts?"
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" loading={generate.isPending} onClick={runGenerate}>
              Generate
            </Button>
          </>
        }
      >
        <p className="text-[13.5px] text-muted">
          This replaces the {replacing} shifts on {fillDays.length === 6 ? 'every day' : fillDays.map((x) => dowLabel(x)).join(', ')} with a new schedule built from your rules.
          {fillDays.length < 6 && ' Today and earlier days stay as they are.'}
        </p>
      </Modal>

      <Modal
        open={confirm === 'clear'}
        onClose={() => setConfirm(null)}
        title="Clear this week?"
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" loading={clear.isPending} onClick={() => clear.mutate(undefined, { onSuccess: (r) => (setConfirm(null), toast(`Removed ${r.removed} shifts.`)) })}>
              Clear week
            </Button>
          </>
        }
      >
        <p className="text-[13.5px] text-muted">
          This removes all {d.shifts.length} shifts for {fmtWeek(week)} at {store.name}. You can’t undo it.
        </p>
      </Modal>
      <Modal
        open={confirm === 'publish'}
        onClose={() => setConfirm(null)}
        title={d.status === 'published' ? 'Republish schedule?' : 'Publish schedule?'}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" loading={publish.isPending} onClick={() => publish.mutate(undefined, { onSuccess: (r) => (setConfirm(null), toast(`Published. Texted ${r.notified} people.`)) })}>
              Publish & text team
            </Button>
          </>
        }
      >
        <p className="text-[13.5px] text-muted">Everyone scheduled for {fmtWeek(week)} can see their shifts and gets a text.</p>
        {[...cov.entries()].some(([, c]) => Object.values(c).some((n) => n === 0)) && <p className="mt-3 text-[13px] text-accent">Some days have positions with nobody on them.</p>}
      </Modal>
    </div>
  )
}

function ShiftChip({ shift, onClick }: { shift: Shift; onClick: () => void }) {
  const hybrid = shift.segments.length > 1
  return (
    <button type="button" onClick={onClick} className="flex w-full cursor-pointer flex-col gap-1 rounded-lg border border-line bg-bg px-2 py-1.5 text-left transition-[background-color,border-color] duration-150 hover:border-line-strong hover:bg-hover">
      <span className="text-[13px] font-medium tabular-nums">
        {fmtMinutesOfDay(shift.startMin, true)}–{fmtMinutesOfDay(shift.endMin, true)}
      </span>
      <SegmentBar segments={shift.segments} />
      <span className="truncate text-[11.5px] text-muted">{hybrid ? shift.segments.map((s) => POSITION_SHORT[s.position]).join(' → ') : POSITION_LABEL[shift.segments[0]?.position]}</span>
    </button>
  )
}

// ---------------------------------------------------------------------------
// Add / edit shift
// ---------------------------------------------------------------------------

function ShiftModal({ data, init, onClose }: { data: SchedulePayload; init: { shift?: Shift; userId?: number; date?: string }; onClose: () => void }) {
  const s = init.shift
  const [userId, setUserId] = useState<number>(s?.userId ?? init.userId ?? data.people[0]?.id)
  const [date, setDate] = useState(s?.date ?? init.date ?? data.days[0])
  const [start, setStart] = useState(toTimeInput(s?.startMin ?? data.store.weekdayOpen - 30))
  const [end, setEnd] = useState(toTimeInput(s?.endMin ?? data.store.weekdayOpen + 7 * 60 + 30))
  const [segs, setSegs] = useState<{ position: Position; hours: string }[]>(
    s ? s.segments.map((x) => ({ position: x.position, hours: String(x.minutes / 60) })) : [{ position: 'window', hours: '' }],
  )
  const [note, setNote] = useState(s?.note ?? '')
  const startMin = fromTimeInput(start)
  const endMin = fromTimeInput(end)
  const total = endMin - startMin

  // All segments but the last take the hours typed; the last gets whatever is left.
  const segments: Segment[] = useMemo(() => {
    if (!(total > 0)) return []
    if (segs.length === 1) return [{ position: segs[0].position, minutes: total }]
    const fixed = segs.slice(0, -1).map((x) => ({ position: x.position, minutes: Math.round((Number(x.hours) || 0) * 60) }))
    const used = fixed.reduce((a, x) => a + x.minutes, 0)
    return [...fixed, { position: segs[segs.length - 1].position, minutes: total - used }]
  }, [segs, total])

  const save = useAction(() => {
    const payload = { storeId: data.store.id, userId, date, startMin, endMin, segments, note }
    return s ? api(`/schedule/shifts/${s.id}`, { method: 'PUT', body: payload }) : api('/schedule/shifts', { body: payload })
  })
  const remove = useAction(() => api(`/schedule/shifts/${s!.id}`, { method: 'DELETE' }))
  const localError =
    !(total > 0) ? 'End time must be after start time.' : total > data.maxShiftMinutes ? `Shifts can’t be longer than ${data.maxShiftMinutes / 60} hours.` : segments.some((x) => x.minutes <= 0) ? 'Each position needs some time.' : null
  const off = data.timeOff.find((t) => t.userId === userId && t.startDate <= date && date <= t.endDate)

  return (
    <Modal
      open
      onClose={onClose}
      title={s ? 'Edit shift' : 'Add shift'}
      footer={
        <>
          {s && (
            <Button className="mr-auto" icon="trash" loading={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: () => (onClose(), toast('Shift removed.')) })}>
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!!localError} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            {s ? 'Save' : 'Add shift'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Team member">
            <Select value={userId} onChange={(e) => setUserId(Number(e.target.value))}>
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Day">
            <Select value={date} onChange={(e) => setDate(e.target.value)}>
              {data.days.map((d) => (
                <option key={d} value={d}>
                  {fmtDate(d, true)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start">
            <Input type="time" step={900} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="End" hint={total > 0 ? fmtDuration(total) : undefined}>
            <Input type="time" step={900} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        {off && <Pill status={off.status === 'approved' ? 'warning' : 'pending'}>{off.status === 'approved' ? 'Has approved time off this day' : 'Has requested this day off'}</Pill>}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[13.5px]">{segs.length > 1 ? 'Positions, in order (hybrid shift)' : 'Position'}</span>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => setSegs([...segs, { position: 'hot_bar', hours: '' }])}>
              Split into another position
            </Button>
          </div>
          {segs.map((seg, i) => {
            const last = i === segs.length - 1
            return (
              <div key={i} className="flex items-center gap-2">
                <Select value={seg.position} onChange={(e) => setSegs(segs.map((x, j) => (j === i ? { ...x, position: e.target.value as Position } : x)))}>
                  {POSITIONS.map((p) => (
                    <option key={p} value={p}>
                      {POSITION_LABEL[p]}
                    </option>
                  ))}
                </Select>
                {segs.length > 1 &&
                  (last ? (
                    <span className="w-28 shrink-0 text-right text-[13px] tabular-nums text-muted">{segments[i] ? `${fmtDuration(segments[i].minutes)} (rest)` : ''}</span>
                  ) : (
                    <Input className="w-28 shrink-0" type="number" min={0.25} step={0.25} placeholder="Hours" value={seg.hours} onChange={(e) => setSegs(segs.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} />
                  ))}
                {segs.length > 1 && <IconButton icon="x" label="Remove position" onClick={() => setSegs(segs.filter((_, j) => j !== i))} />}
              </div>
            )
          })}
          {segments.length > 0 && <SegmentBar segments={segments} className="mt-1 h-2.5" />}
        </div>

        <Field label="Note (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Training on Hot Bar" />
        </Field>
        <ErrorNote error={save.error ?? remove.error ?? (localError && total !== 0 ? localError : null)} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Auto-schedule rules
// ---------------------------------------------------------------------------

function rulesSummary(r: AutoRules): string {
  const parts = [`${r.crews.openers} openers, ${r.crews.closers} closers`]
  if (r.sameDaysInRow.on) parts.push(`no ${r.sameDaysInRow.days} days in a row in one position`)
  if (r.saturdaysInRow.on) parts.push('no 3 Saturdays in a row')
  if (r.maxLeadersAtOnce.on) parts.push(`max ${r.maxLeadersAtOnce.count} managers/AMs at once`)
  if (r.leadersRotate.on) parts.push('leaders rotate all positions')
  if (r.leadersFloatFirst.on) parts.push('leaders float first')
  if (r.morningRush.on) parts.push(`${r.morningRush.people} on for the morning rush`)
  if (r.coverEveryPosition.on) parts.push('every position covered daily')
  if (r.traineesNoOpenClose.on) parts.push('trainees don’t open/close')
  if (r.leaveTraineesOff.on) parts.push('no trainees')
  if (r.leadersOnly.on) parts.push('leaders only')
  if (r.weeklyHours.on) parts.push(`≤ ${r.weeklyHours.hours} hours a week`)
  return parts.join(' · ')
}

function Num({ value, onChange, min = 1, max = 99 }: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  return <Input type="number" inputMode="numeric" min={min} max={max} className="w-16 text-center" value={value} onChange={(e) => onChange(Number(e.target.value))} />
}

function RuleRow({ checked, onChange, children }: { checked?: boolean; onChange?: (v: boolean) => void; children: ReactNode }) {
  if (checked === undefined || !onChange) return <div className="flex min-h-9.5 flex-wrap items-center gap-2 pl-6 text-[13.5px]">{children}</div>
  return (
    <label className="flex cursor-pointer items-start gap-2 text-[13.5px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-2.5 h-4 w-4 shrink-0 cursor-pointer rounded-[5px] accent-[var(--accent)]" />
      <span className="flex min-h-9.5 flex-wrap items-center gap-2">{children}</span>
    </label>
  )
}

function RulesModal({ storeId, storeName, initial, onClose }: { storeId: number; storeName: string; initial: AutoRules; onClose: () => void }) {
  const [r, setR] = useState<AutoRules>(() => structuredClone(initial))
  const set = (patch: (x: AutoRules) => void) =>
    setR((prev) => {
      const next = structuredClone(prev)
      patch(next)
      return next
    })
  const save = useAction(() => api<AutoRules>('/schedule/rules', { method: 'PUT', body: { storeId, rules: r } }))

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Auto-schedule rules · ${storeName}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Rules saved.')) })}>
            Save rules
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <RuleRow>
          Every day, schedule <Num value={r.crews.openers} max={10} onChange={(n) => set((x) => (x.crews.openers = n))} /> openers and{' '}
          <Num value={r.crews.closers} max={10} onChange={(n) => set((x) => (x.crews.closers = n))} /> closers
        </RuleRow>
        <RuleRow checked={r.sameDaysInRow.on} onChange={(v) => set((x) => (x.sameDaysInRow.on = v))}>
          Don’t allow <Num value={r.sameDaysInRow.days} min={2} max={6} onChange={(n) => set((x) => (x.sameDaysInRow.days = n))} /> or more days in a row in the same position
        </RuleRow>
        <RuleRow checked={r.saturdaysInRow.on} onChange={(v) => set((x) => (x.saturdaysInRow.on = v))}>
          Don’t allow anyone to work 3 Saturdays in a row
        </RuleRow>
        <RuleRow checked={r.maxLeadersAtOnce.on} onChange={(v) => set((x) => (x.maxLeadersAtOnce.on = v))}>
          No more than <Num value={r.maxLeadersAtOnce.count} max={10} onChange={(n) => set((x) => (x.maxLeadersAtOnce.count = n))} /> managers / assistant managers on at the same time
        </RuleRow>
        <RuleRow checked={r.leadersRotate.on} onChange={(v) => set((x) => (x.leadersRotate.on = v))}>
          Managers & assistant managers work every position at least once a week
        </RuleRow>
        <RuleRow checked={r.leadersFloatFirst.on} onChange={(v) => set((x) => (x.leadersFloatFirst.on = v))}>
          Give managers & assistant managers first pick of Floater shifts
        </RuleRow>
        <RuleRow checked={r.coverEveryPosition.on} onChange={(v) => set((x) => (x.coverEveryPosition.on = v))}>
          Make sure every position has someone on it each day
        </RuleRow>
        <RuleRow checked={r.morningRush.on} onChange={(v) => set((x) => (x.morningRush.on = v))}>
          Have at least <Num value={r.morningRush.people} max={30} onChange={(n) => set((x) => (x.morningRush.people = n))} /> people on the floor for the morning rush, from
          <Input type="time" step={900} className="w-32" value={toTimeInput(r.morningRush.from)} onChange={(e) => set((x) => (x.morningRush.from = fromTimeInput(e.target.value)))} />
          to
          <Input type="time" step={900} className="w-32" value={toTimeInput(r.morningRush.to)} onChange={(e) => set((x) => (x.morningRush.to = fromTimeInput(e.target.value)))} />
        </RuleRow>
        <RuleRow checked={r.weeklyHours.on} onChange={(v) => set((x) => (x.weeklyHours.on = v))}>
          Keep the week at or below <Num value={r.weeklyHours.hours} max={2000} onChange={(n) => set((x) => (x.weeklyHours.hours = n))} /> scheduled hours
        </RuleRow>
        <RuleRow checked={r.traineesNoOpenClose.on} onChange={(v) => set((x) => (x.traineesNoOpenClose.on = v))}>
          Trainees can’t open or close
        </RuleRow>
        <RuleRow checked={r.leaveTraineesOff.on} onChange={(v) => set((x) => (x.leaveTraineesOff.on = v))}>
          Leave trainees off the schedule
        </RuleRow>
        <RuleRow checked={r.leadersOnly.on} onChange={(v) => set((x) => (x.leadersOnly.on = v))}>
          Schedule leaders only (Managers, Assistant Managers and Shift Leaders). Shifts they can’t cover are left for you to fill.
        </RuleRow>

        <div className="mt-1 flex flex-col gap-2 border-t border-line pt-3 text-[12.5px] text-muted">
          <p>
            Opening crews start 30 minutes before opening and closing crews stay 30 minutes after closing. Opening and closing crews are always scheduled first; extra shifts (morning rush,
            uncovered positions) are added only while you’re under the hours limit.
          </p>
          <p>Managers and assistant managers who are short a position trade part of a shift with a crew member working it at the same time, so both become split (hybrid) shifts.</p>
          <p>
            Always applied: approved time off, one shift per person per day, the 40-hour cap, the 12-hour shift limit, and a Shift Leader or above on every opening and closing crew. People
            who asked for a day off are only scheduled if nobody else can work. These rules also warn you when you edit shifts by hand.
          </p>
          <p>Coming later: a labor % target (needs Touchpoint sales data), and each person’s availability, favorite positions and requested hours.</p>
        </div>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}
