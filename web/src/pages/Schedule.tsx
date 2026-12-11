import { useMemo, useState } from 'react'
import { POSITION_BASE, POSITION_LABEL, POSITION_SHORT, ROLE_LABEL, ROLES, SHIFT_POSITIONS, type Role, type ShiftPosition } from '../../../shared/constants'
import { dowLabel, fmtDate, fmtDuration, fmtMinutesOfDay, fmtWeek } from '../../../shared/dates'
import { coverage, shiftMinutes } from '../../../shared/rules'
import { useApp } from '../App'
import { api, useAction, useApi, type SchedulePayload, type Segment, type Shift } from '../lib/api'
import { fromTimeInput, toTimeInput, useWeekParam } from '../lib/util'
import { Button, cx, ErrorNote, Field, Icon, IconButton, Input, Loading, Modal, PageHeader, Pill, PositionLegend, PositionSwatch, SegmentBar, Select, toast, Textarea } from '../ui/kit'
import { useForecast, WeatherCompact } from '../ui/Weather'
import { WeekPicker } from '../ui/WeekPicker'
import { availabilityWarnings, dayFor, dayText, DAY_NAMES, POSITION_PREF_LABEL, preferenceSummary } from '../../../shared/availability'
import { weekdayIndex } from '../../../shared/dates'
import { dayHoursShort, dayHoursText, storeHoursWarning } from '../../../shared/calendar'
import { Link } from 'wouter'
import { promosOn } from '../../../shared/promos'
import { PromoHeaderBadge } from './Promos'
import { DeadlineBanner } from '../ui/DeadlineBanner'
import { AutoScheduleBar } from './AutoSchedule'


/** Promo-day columns are tinted with the brand red (docs/promos.md §2). */
const PROMO_TINT = { background: 'var(--accent-wash)' }
export function SchedulePage() {
  const { store } = useApp()
  const [week, setWeek] = useWeekParam()
  const forecast = useForecast(store?.id)
  const [roleFilter, setRoleFilter] = useState<Role | ''>('')
  const [editing, setEditing] = useState<{ shift?: Shift; userId?: number; date?: string } | null>(null)
  const [confirm, setConfirm] = useState<'clear' | 'publish' | null>(null)
  const q = useApi<SchedulePayload>(store ? `/schedule?storeId=${store.id}&week=${week}` : null)
  const copy = useAction(() => api<{ copied: number; skipped: string[] }>('/schedule/copy', { body: { storeId: store!.id, week } }))
  const clear = useAction(() => api<{ removed: number }>('/schedule/clear', { body: { storeId: store!.id, week } }))
  const publish = useAction(() => api<{ notified: number }>('/schedule/publish', { body: { storeId: store!.id, week } }))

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
  // Header cells stay solid (they stick while scrolling), so tints are layered over the surface color.
  const headTint = (day: string) =>
    promosOn(day, d.promos).length
      ? { backgroundImage: 'linear-gradient(var(--accent-wash), var(--accent-wash))' }
      : day === d.today
        ? { backgroundImage: 'linear-gradient(color-mix(in srgb, var(--bg-sunken) 60%, transparent), color-mix(in srgb, var(--bg-sunken) 60%, transparent))' }
        : undefined
  // The shop's positions, plus any older ones still on this week's shifts (e.g. after the layout changed).
  const usedThisWeek = new Set(d.shifts.flatMap((s) => s.segments.map((x) => x.position)))
  const shownPositions = [...d.positions, ...SHIFT_POSITIONS.filter((p) => !d.positions.includes(p) && usedThisWeek.has(p))]
  const uncoveredDays = d.days.some((day) => !d.dayHours[day]?.closed && d.positions.some((p) => !cov.get(day)?.[p]))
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
      <DeadlineBanner storeId={store.id} currentWeek={week} compact />
      <AutoScheduleBar data={d} week={week} />
      {d.unreadAlerts > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border border-line bg-surface px-3 py-2 text-[13px]" style={{ borderLeft: '3px solid var(--status-warning)' }}>
          <span>
            <span className="font-medium">
              {d.unreadAlerts} new update{d.unreadAlerts === 1 ? '' : 's'} from your regional manager.
            </span>{' '}
            <span className="text-muted">Store hours, holidays or promo days changed.</span>
          </span>
          <Link href="/dashboard" className="font-medium text-accent hover:underline">
            Review on Dashboard
          </Link>
        </div>
      )}
      {!d.editable && <div className="mb-4 text-[12.5px] text-muted">This week can’t be edited (it’s in the past or more than 13 weeks out).</div>}

      <div className="overflow-x-auto rounded-xl border border-line bg-surface lg:overflow-visible">
        <table className="w-full min-w-[760px] table-fixed border-collapse text-left lg:min-w-0">
          <thead>
            <tr>
              <th className="sticky left-0 z-20 w-28 rounded-tl-xl bg-surface px-2 pb-2 pt-2.5 align-top shadow-[inset_0_-1px_0_var(--line)] lg:top-0 xl:w-44 xl:px-3 text-[11px] font-medium uppercase tracking-wide text-faint">Team member</th>
              {d.days.map((day) => (
                <th key={day} className="bg-surface px-1 pb-2 pt-2.5 align-top font-normal shadow-[inset_0_-1px_0_var(--line)] lg:sticky lg:top-0 lg:z-10 xl:px-1.5" style={headTint(day)}>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{dowLabel(day)}</div>
                  <div className={cx('text-[14.5px] font-medium tabular-nums', day === d.today && 'text-accent')}>{fmtDate(day)}</div>
                  {d.dayHours[day] && (
                    <div
                      className={cx('mt-0.5 truncate text-[11.5px] font-normal tabular-nums', d.dayHours[day].closed ? 'font-medium text-accent' : d.dayHours[day].kind === 'special' ? 'text-ink' : 'text-faint')}
                      title={dayHoursText(d.dayHours[day])}
                    >
                      {d.dayHours[day].closed && d.dayHours[day].name ? `Closed · ${d.dayHours[day].name}` : dayHoursShort(d.dayHours[day])}
                      {d.dayHours[day].kind === 'special' && <span className="block truncate text-[11px] text-muted">{d.dayHours[day].name}</span>}
                    </div>
                  )}
                  {forecast.get(day) && <WeatherCompact day={forecast.get(day)!} className="mt-1 overflow-hidden whitespace-nowrap" />}
                  <PromoHeaderBadge promos={promosOn(day, d.promos)} />
                </th>
              ))}
              <th className="w-[4.5rem] rounded-tr-xl bg-surface px-1.5 pb-2 pt-2.5 text-right align-top shadow-[inset_0_-1px_0_var(--line)] lg:sticky lg:top-0 lg:z-10 xl:w-24 xl:px-3 text-[11px] font-medium uppercase tracking-wide text-faint">Hours</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const mins = hours.get(p.id) ?? 0
              const wants = d.availability[p.id]?.weekMinutes
              const over = mins > d.overtimeMinutes
              const overWanted = wants != null && mins > wants
              return (
                <tr key={p.id} className="border-b border-line last:border-b-0">
                  <td className="sticky left-0 z-10 bg-surface px-2 py-2 align-top xl:px-3">
                    <div className="truncate text-[14px] font-medium">{p.name}</div>
                    <div className="text-[12px] text-muted">{p.role ? ROLE_LABEL[p.role] : '—'}</div>
                    {d.preferences[p.id] && preferenceSummary(d.preferences[p.id]) !== 'No strong preferences' && <div className="mt-0.5 hidden truncate text-[11px] text-faint 2xl:block" title={preferenceSummary(d.preferences[p.id])}>{preferenceSummary(d.preferences[p.id])}</div>}
                  </td>
                  {d.days.map((day) => {
                    const shifts = d.shifts.filter((s) => s.userId === p.id && s.date === day)
                    const off = offOn(p.id, day)
                    const avail = d.availability[p.id]
                    const unavailable = !!avail && !dayFor(avail, day)?.on
                    const closed = d.dayHours[day]?.closed
                    return (
                      <td key={day} className={cx('group/cell px-0.5 py-1.5 align-top xl:px-1', day === d.today && 'bg-sunken/60', closed && 'bg-sunken/40')} style={!closed && promosOn(day, d.promos).length ? PROMO_TINT : undefined}>
                        <div className="flex flex-col gap-1">
                          {off && <Pill status={off.status === 'approved' ? 'inert' : 'pending'}>{off.status === 'approved' ? 'Time off' : 'Requested off'}</Pill>}
                          {shifts.map((s) => (
                            <ShiftChip key={s.id} shift={s} unavailable={unavailable} onClick={() => d.editable && setEditing({ shift: s })} />
                          ))}
                          {closed && <span className="px-1 py-1 text-[11.5px] text-faint">Closed</span>}
                          {!closed && !off && !shifts.length && unavailable && <span className="px-1 pt-1 text-[11.5px] text-faint">Unavailable</span>}
                          {d.editable && !closed && !(off?.status === 'approved') && (
                            <button
                              type="button"
                              aria-label={`Add shift for ${p.name}, ${dowLabel(day)} ${fmtDate(day)}`}
                              onClick={() => setEditing({ userId: p.id, date: day })}
                              className="flex h-7 cursor-pointer items-center justify-center rounded-lg text-faint transition-[background-color,color,opacity] duration-150 hover:bg-hover hover:text-ink focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/cell:opacity-100"
                            >
                              <Icon name="plus" className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )
                  })}
                  <td className="px-1.5 py-2 text-right align-top xl:px-3">
                    <div className={cx('whitespace-nowrap text-[13px] font-medium tabular-nums xl:text-[14px]', (over || overWanted) && 'text-accent')} title={overWanted && !over ? 'Over their requested weekly hours' : undefined}>
                      {fmtDuration(mins)}
                    </div>
                    {over && <div className="text-[11px] text-accent">Over {d.overtimeMinutes / 60}h</div>}
                    <div className="text-[11px] text-faint">{wants != null ? `wants ${fmtDuration(wants)}` : 'no availability'}</div>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong bg-sunken/40">
              <td className="sticky left-0 z-10 bg-surface px-2 py-2.5 align-top xl:px-3">
                <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Coverage</div>
                <div className="text-[12px] text-muted">People per position</div>
              </td>
              {d.days.map((day) => {
                const c = cov.get(day) ?? {}
                return (
                  <td key={day} className="px-1.5 py-2 align-top">
                    <div className="flex flex-col gap-0.5">
                      {shownPositions.map((pos) => {
                        const n = c[pos] ?? 0
                        const needed = d.positions.includes(pos) && !d.dayHours[day]?.closed
                        return (
                          <div key={pos} className={cx('flex items-center gap-1.5 whitespace-nowrap text-[12px] tabular-nums', n === 0 && needed ? 'font-medium text-accent' : 'text-muted')}>
                            <PositionSwatch position={pos} className="h-2 w-2 rounded-[2px]" />
                            <span className="w-10">{POSITION_SHORT[pos]}</span>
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
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <PositionLegend positions={shownPositions} />
        <Link href="/settings?tab=layout" className="text-[12.5px] font-medium text-accent hover:underline">
          Change shop layout
        </Link>
      </div>

      {editing && <ShiftModal data={d} init={editing} onClose={() => setEditing(null)} />}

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
        {uncoveredDays && <p className="mt-3 text-[13px] text-accent">Some days have positions with nobody on them.</p>}
      </Modal>
    </div>
  )
}

function ShiftChip({ shift, unavailable, onClick }: { shift: Shift; unavailable?: boolean; onClick: () => void }) {
  const hybrid = shift.segments.length > 1
  const positions = shift.segments.map((s) => POSITION_LABEL[s.position]).join(' → ')
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${fmtMinutesOfDay(shift.startMin, true)}–${fmtMinutesOfDay(shift.endMin, true)} · ${positions}${unavailable ? ' · outside availability' : ''}${shift.source === 'auto' ? ` · Auto${shift.note ? `: ${shift.note}` : ''}` : ''}`}
      className="flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-lg border border-line bg-bg px-1 py-1.5 text-left xl:px-1.5 transition-[background-color,border-color] duration-150 hover:border-line-strong hover:bg-hover"
    >
      <span className="flex items-center gap-1">
        <span className="truncate whitespace-nowrap text-[12px] font-medium leading-tight tabular-nums tracking-tight xl:text-[12.5px]">
          {fmtMinutesOfDay(shift.startMin, true)}–{fmtMinutesOfDay(shift.endMin, true)}
        </span>
        {shift.source === 'auto' && <Icon name="wand" className="ml-auto h-3 w-3 shrink-0 text-faint" />}
      </span>
      <SegmentBar segments={shift.segments} />
      <span className="truncate text-[11.5px] leading-tight text-muted">{hybrid ? shift.segments.map((s) => POSITION_SHORT[s.position]).join(' → ') : POSITION_LABEL[shift.segments[0]?.position]}</span>
      {unavailable && <span className="truncate text-[11px] font-medium leading-tight text-accent">Unavailable</span>}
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
  const initialOpen = data.dayHours[s?.date ?? init.date ?? data.days[0]]?.open ?? 6 * 60
  const [start, setStart] = useState(toTimeInput(s?.startMin ?? initialOpen - 30))
  const [end, setEnd] = useState(toTimeInput(s?.endMin ?? initialOpen + 7 * 60 + 30))
  const [segs, setSegs] = useState<{ position: ShiftPosition; hours: string }[]>(
    s ? s.segments.map((x) => ({ position: x.position, hours: String(x.minutes / 60) })) : [{ position: data.positions[0], hours: '' }],
  )
  // Only the shop's positions, plus one an existing shift still uses (so it shows; saving asks for a new one).
  const options = (current: ShiftPosition) => (data.positions.includes(current) ? data.positions : [...data.positions, current])
  const nextPosition = () => data.positions.find((p) => !segs.some((x) => x.position === p)) ?? data.positions[0]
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
  const localError = data.dayHours[date]?.closed
    ? 'The store is closed that day.'
    : !(total > 0) ? 'End time must be after start time.' : total > data.maxShiftMinutes ? `Shifts can’t be longer than ${data.maxShiftMinutes / 60} hours.` : segments.some((x) => x.minutes <= 0) ? 'Each position needs some time.' : null
  const off = data.timeOff.find((t) => t.userId === userId && t.startDate <= date && date <= t.endDate)
  const person = data.people.find((p) => p.id === userId)
  const avail = data.availability[userId] ?? null
  const prefs = data.preferences[userId] ?? null
  const day = data.dayHours[date]
  const hoursWarning = total > 0 && day ? storeHoursWarning(day, startMin, endMin, data.hoursLimits) : null
  const warnings = [...(total > 0 && person ? availabilityWarnings(avail, person.firstName, { date, startMin, endMin }) : []), ...(hoursWarning ? [hoursWarning] : [])]
  const avoided = prefs ? segments.filter((x) => prefs.positions[POSITION_BASE[x.position]] === 'avoid').map((x) => POSITION_LABEL[x.position]) : []
  // Availability is a soft rule: warn once, then save on the second press.
  const [warned, setWarned] = useState('')
  const warnKey = warnings.join('|')
  const needsConfirm = warnings.length > 0 && warned !== warnKey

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
          <Button variant="primary" loading={save.isPending} disabled={!!localError} onClick={() => (needsConfirm ? setWarned(warnKey) : save.mutate(undefined, { onSuccess: onClose }))}>
            {warnings.length && !needsConfirm ? 'Schedule anyway' : s ? 'Save' : 'Add shift'}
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
        {day && (
          <div className={cx('-mt-1 text-[12.5px]', day.closed ? 'font-medium text-accent' : 'text-muted')}>
            {day.closed ? `The store is closed ${DAY_NAMES[weekdayIndex(date)] ?? 'that day'}${day.name ? ` (${day.name})` : ''}. Shifts can't be added.` : `Store hours ${dowLabel(date)}: ${dayHoursText(day)}`}
            {day.note && <span className="block text-muted">{day.note}</span>}
          </div>
        )}
        {person && (
          <div className="-mt-1 flex flex-col gap-0.5 text-[12.5px] text-muted">
            <span>{avail ? `${person.firstName}'s ${DAY_NAMES[weekdayIndex(date)]} availability: ${dayText(dayFor(avail, date))}` : `${person.firstName} hasn't set availability yet.`}</span>
            {prefs && <span>Preferences: {preferenceSummary(prefs)}</span>}
            {avoided.length > 0 && <span className="text-accent">{person.firstName} would {POSITION_PREF_LABEL.avoid.toLowerCase()} work {avoided.join(', ')}.</span>}
          </div>
        )}
        {warned === warnKey && warnings.length > 0 && (
          <div className="border border-line p-2.5 text-[12.5px]" style={{ borderLeft: '3px solid var(--status-warning)' }}>
            {warnings.join(' ')} Press Schedule anyway to keep it.
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[13.5px]">{segs.length > 1 ? 'Positions, in order (hybrid shift)' : 'Position'}</span>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => setSegs([...segs, { position: nextPosition(), hours: '' }])}>
              Split into another position
            </Button>
          </div>
          {segs.map((seg, i) => {
            const last = i === segs.length - 1
            return (
              <div key={i} className="flex items-center gap-2">
                <Select value={seg.position} onChange={(e) => setSegs(segs.map((x, j) => (j === i ? { ...x, position: e.target.value as ShiftPosition } : x)))}>
                  {options(seg.position).map((p) => (
                    <option key={p} value={p}>
                      {POSITION_LABEL[p]}
                      {data.positions.includes(p) ? '' : ' (not in shop layout)'}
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
