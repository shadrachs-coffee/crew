import { useState } from 'react'
import { POSITION_LABEL, POSITIONS, WEEKDAYS, type Position } from '../../../shared/constants'
import { fmtDate } from '../../../shared/dates'
import type { Availability, PrefLevel, Preferences, TimePref } from '../../../shared/autoschedule'
import type { StoredPreferences } from '../lib/api'
import { fromTimeInput, toTimeInput } from '../lib/util'
import { Button, Checkbox, ErrorNote, Input, PositionSwatch, Segmented } from './kit'

const LEVELS: { value: PrefLevel; label: string }[] = [
  { value: 'like', label: 'Favorite' },
  { value: 'ok', label: 'Fine' },
  { value: 'avoid', label: 'Rather not' },
]
const TIMES: { value: TimePref; label: string }[] = [
  { value: 'am', label: 'Mornings' },
  { value: 'pm', label: 'Evenings' },
  { value: 'any', label: 'No preference' },
]

export function prefSummary(p: Preferences | null): string {
  if (!p) return ''
  const like = POSITIONS.filter((x) => p.positions[x] === 'like').map((x) => POSITION_LABEL[x])
  const avoid = POSITIONS.filter((x) => p.positions[x] === 'avoid').map((x) => POSITION_LABEL[x])
  return [like.length && `Likes ${like.join(', ')}`, avoid.length && `rather not ${avoid.join(', ')}`, p.time !== 'any' && TIMES.find((t) => t.value === p.time)?.label].filter(Boolean).join(' · ')
}

export function PreferencesForm({ value, self, saving, error, onSave }: { value: StoredPreferences | null; self?: boolean; saving: boolean; error: unknown; onSave: (p: Preferences) => void }) {
  const [pos, setPos] = useState<Record<Position, PrefLevel>>(() => Object.fromEntries(POSITIONS.map((p) => [p, value?.positions[p] ?? 'ok'])) as Record<Position, PrefLevel>)
  const [time, setTime] = useState<TimePref>(value?.time ?? 'any')
  const allAvoid = POSITIONS.every((p) => pos[p] === 'avoid')
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {POSITIONS.map((p) => (
          <div key={p} className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13.5px]">
              <PositionSwatch position={p} />
              {POSITION_LABEL[p]}
            </span>
            <Segmented value={pos[p]} onChange={(v) => setPos({ ...pos, [p]: v })} options={LEVELS} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13.5px]">{self ? 'I prefer to work' : 'Prefers to work'}</span>
        <Segmented value={time} onChange={setTime} options={TIMES} />
      </div>
      <p className="text-[12.5px] text-muted">
        {self
          ? 'Your manager sees these, and auto-schedule leans toward them. They aren’t guarantees: the store still needs every position covered.'
          : 'Auto-schedule leans toward these when it builds a draft. They aren’t guarantees: availability, coverage and the other rules come first.'}
        {value?.updatedAt ? ` Last updated ${fmtDate(new Date(value.updatedAt).toISOString().slice(0, 10))}${value.updatedBy ? ` by ${value.updatedBy}` : ''}.` : ''}
      </p>
      <ErrorNote error={allAvoid ? 'Leave at least one position as Fine or Favorite.' : error} />
      <div>
        <Button variant="primary" disabled={allAvoid} loading={saving} onClick={() => onSave({ positions: pos, time })}>
          Save preferences
        </Button>
      </div>
    </div>
  )
}

const blank = (): Availability => ({ weekMinutes: 32 * 60, days: WEEKDAYS.map(() => ({ on: true, from: 5 * 60 + 30, to: 22 * 60, maxMinutes: 8 * 60 })) })

export function AvailabilityForm({ value, saving, error, onSave }: { value: Availability | null; saving: boolean; error: unknown; onSave: (a: Availability | null) => void }) {
  const [a, setA] = useState<Availability>(() => value ?? blank())
  const setDay = (i: number, patch: Partial<Availability['days'][number]>) => setA({ ...a, days: a.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
  return (
    <div className="flex flex-col gap-3">
      {!value && <p className="text-[12.5px] text-muted">Not set yet, so auto-schedule treats them as available any time the store is open.</p>}
      <div className="flex flex-col gap-2">
        {WEEKDAYS.map((dn, i) => {
          const d = a.days[i]
          return (
            <div key={dn} className="flex flex-wrap items-center gap-2">
              <span className="w-24">
                <Checkbox checked={d.on} onChange={(on) => setDay(i, { on })} label={dn} />
              </span>
              {d.on ? (
                <>
                  <Input aria-label={`${dn} from`} type="time" step={900} className="h-8 w-32 px-2" value={toTimeInput(d.from)} onChange={(e) => setDay(i, { from: fromTimeInput(e.target.value) })} />
                  <span className="text-[12.5px] text-muted">to</span>
                  <Input aria-label={`${dn} to`} type="time" step={900} className="h-8 w-32 px-2" value={toTimeInput(d.to)} onChange={(e) => setDay(i, { to: fromTimeInput(e.target.value) })} />
                  <span className="text-[12.5px] text-muted">up to</span>
                  <Input aria-label={`${dn} max hours`} type="number" min={1} max={12} step={0.5} className="h-8 w-16 px-2" value={d.maxMinutes / 60} onChange={(e) => setDay(i, { maxMinutes: Math.round(Number(e.target.value) * 60) })} />
                  <span className="text-[12.5px] text-muted">hrs</span>
                </>
              ) : (
                <span className="text-[12.5px] text-muted">Unavailable</span>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-24 text-[13.5px]">Per week</span>
        <Input aria-label="Hours per week" type="number" min={0} max={60} step={1} className="h-8 w-16 px-2" value={a.weekMinutes / 60} onChange={(e) => setA({ ...a, weekMinutes: Math.round(Number(e.target.value) * 60) })} />
        <span className="text-[12.5px] text-muted">hours wanted</span>
      </div>
      <ErrorNote error={error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" loading={saving} onClick={() => onSave(a)}>
          Save availability
        </Button>
        {value && (
          <Button variant="ghost" onClick={() => onSave(null)}>
            Clear (no limits)
          </Button>
        )}
      </div>
    </div>
  )
}
