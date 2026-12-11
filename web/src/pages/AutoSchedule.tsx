import { useEffect, useState, type ReactNode } from 'react'
import { POSITION_LABEL, type Position } from '../../../shared/constants'
import { fmtDate, fmtDuration, fmtMinutesOfDay, fmtMoney } from '../../../shared/dates'
import { RULE_BLOCK_TEXT, unfilledLabel, type AutoRules, type GenSummary, type RuleKey } from '../../../shared/autoSchedule'
import { api, useAction, useApi, type SchedulePayload } from '../lib/api'
import { fromTimeInput, toTimeInput } from '../lib/util'
import { Button, Checkbox, cx, ErrorNote, Icon, Input, Modal, Select, toast } from '../ui/kit'

type RunSummary = GenSummary & { mode: 'replace' | 'fill'; removedCount: number; keptCount: number; published: boolean }
interface AutoState {
  enabled: boolean
  rules: AutoRules
  defaults: AutoRules
  summaryText: string
  salesData: boolean
  lastRun: { id: number; createdAt: number; createdBy: string; mode: 'replace' | 'fill'; summary: RunSummary; undone: boolean } | null
}

/**
 * The auto-schedule bar on the Schedule page (docs/auto-schedule.md): on/off, Rules, Generate this week,
 * and the Draft ready summary with Undo. Store Managers, Regional Managers and Admins.
 */
export function AutoScheduleBar({ data, week }: { data: SchedulePayload; week: string }) {
  const storeId = data.store.id
  const q = useApi<AutoState>(`/auto-schedule?storeId=${storeId}&week=${week}`)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [genOpen, setGenOpen] = useState(false)
  const [hidden, setHidden] = useState<number | null>(null)
  const toggle = useAction((enabled: boolean) => api('/auto-schedule/settings', { method: 'PUT', body: { storeId, enabled } }))
  const a = q.data
  if (!a) return null
  const run = a.lastRun && !a.lastRun.undone && hidden !== a.lastRun.id ? a.lastRun : null

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 border border-line bg-surface px-3 py-2 text-[13px]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Icon name="wand" className="h-4 w-4 text-accent" />
          Auto-schedule
        </span>
        {a.enabled ? (
          <>
            <span className="min-w-0 flex-1 truncate text-muted" title={a.summaryText}>
              {a.summaryText}
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" icon="settings" onClick={() => setRulesOpen(true)}>
                Rules
              </Button>
              <Button size="sm" variant="primary" icon="wand" disabled={!data.editable} onClick={() => setGenOpen(true)}>
                Generate this week
              </Button>
            </div>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 text-muted">Off for this store. Turn it on to build a draft week from availability, preferences and your rules.</span>
            <div className="flex items-center gap-2">
              <Button size="sm" icon="settings" onClick={() => setRulesOpen(true)}>
                Rules
              </Button>
              <Button size="sm" loading={toggle.isPending} onClick={() => toggle.mutate(true, { onSuccess: () => toast('Auto-schedule is on.') })}>
                Turn on
              </Button>
            </div>
          </>
        )}
      </div>
      {run && <DraftReady run={run} data={data} onHide={() => setHidden(run.id)} />}
      {rulesOpen && <RulesModal storeId={storeId} state={a} onClose={() => setRulesOpen(false)} />}
      {genOpen && <GenerateModal data={data} week={week} onClose={() => setGenOpen(false)} />}
    </>
  )
}

// ---------------------------------------------------------------------------

function GenerateModal({ data, week, onClose }: { data: SchedulePayload; week: string; onClose: () => void }) {
  const upcoming = data.shifts.filter((s) => s.date >= data.today).length
  const [mode, setMode] = useState<'replace' | 'fill'>(upcoming ? 'fill' : 'replace')
  const gen = useAction(() => api<{ runId: number; summary: RunSummary }>('/auto-schedule/generate', { body: { storeId: data.store.id, week, mode } }))
  return (
    <Modal
      open
      onClose={onClose}
      title="Generate this week"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="wand" loading={gen.isPending} onClick={() => gen.mutate(undefined, { onSuccess: (r) => (onClose(), toast(`Draft ready: ${r.summary.created} shifts.`)) })}>
            Generate
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13.5px]">
        <p className="text-muted">
          Builds a draft from availability, time off, preferences and your rules. Nothing is published or texted. Review it, edit anything, then publish as usual.
        </p>
        {upcoming > 0 && (
          <div className="flex flex-col gap-2">
            <label className="flex cursor-pointer items-start gap-2">
              <input type="radio" className="mt-1 accent-[var(--accent)]" checked={mode === 'fill'} onChange={() => setMode('fill')} />
              <span>
                <span className="font-medium">Keep the {upcoming} current shifts and fill the gaps</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="radio" className="mt-1 accent-[var(--accent)]" checked={mode === 'replace'} onChange={() => setMode('replace')} />
              <span>
                <span className="font-medium">Replace the {upcoming} current shifts</span>
                <span className="block text-[12.5px] text-muted">Undo puts them back.</span>
              </span>
            </label>
          </div>
        )}
        {data.days[0] < data.today && <p className="text-[12.5px] text-muted">Only today and later are scheduled. Earlier days this week stay as they are.</p>}
        {data.status === 'published' && <p className="text-[12.5px] font-medium text-accent">This week is published. Changes stay in draft until you republish.</p>}
        <ErrorNote error={gen.error} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------

function Line({ children, tone }: { children: ReactNode; tone?: 'warn' }) {
  return <li className={cx('text-[13px]', tone === 'warn' ? 'text-accent' : 'text-muted')}>{children}</li>
}

function DraftReady({ run, data, onHide }: { run: NonNullable<AutoState['lastRun']>; data: SchedulePayload; onHide: () => void }) {
  const s = run.summary
  const undo = useAction(() => api<{ removed: number; restored: number }>('/auto-schedule/undo', { body: { runId: run.id } }))
  const blocks = Object.entries(s.ruleBlocks).filter(([, n]) => n) as [RuleKey, number][]
  const time = (m: number) => fmtMinutesOfDay(m, true)
  return (
    <div className="mb-3 border border-line bg-surface p-3" style={{ borderLeft: '3px solid var(--status-success)' }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[14px] font-medium">Draft ready</div>
          <div className="text-[12.5px] text-muted">
            {s.created} shift{s.created === 1 ? '' : 's'} · {fmtDuration(s.minutes)}
            {s.unfilled.length ? ` · ${s.unfilled.length} left unfilled` : ''}
            {s.mode === 'replace' && s.removedCount ? ` · replaced ${s.removedCount}` : ''}
            {s.mode === 'fill' && s.keptCount ? ` · kept ${s.keptCount}` : ''} · by {run.createdBy}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" loading={undo.isPending} onClick={() => undo.mutate(undefined, { onSuccess: (r) => toast(`Undone: removed ${r.removed} shifts, put back ${r.restored}.`) })}>
            Undo
          </Button>
          <Button size="sm" variant="ghost" onClick={onHide}>
            Review the schedule
          </Button>
        </div>
      </div>
      <ErrorNote error={undo.error} />
      <div className="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2">
        {s.unfilled.length > 0 && (
          <section>
            <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-faint">Couldn't fill</div>
            <ul className="flex flex-col gap-0.5">
              {s.unfilled.slice(0, 12).map((u, i) => (
                <Line key={i} tone="warn">
                  {fmtDate(u.date, true)} {time(u.startMin)}–{time(u.endMin)} · {unfilledLabel(u)}
                  {u.leftForCrew ? ' · left open for crew' : ''}
                </Line>
              ))}
              {s.unfilled.length > 12 && <Line>and {s.unfilled.length - 12} more</Line>}
            </ul>
          </section>
        )}
        <section>
          <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-faint">Labor</div>
          <ul className="flex flex-col gap-0.5">
            <Line>
              {fmtMoney(s.laborCents)} in wages for the new shifts.
            </Line>
            <Line>Labor % of sales needs Touchpoint sales data (not imported yet).</Line>
          </ul>
        </section>
        {s.leaders.length > 0 && (
          <section>
            <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-faint">Managers & assistant managers</div>
            <ul className="flex flex-col gap-0.5">
              {s.leaders.map((l) => (
                <Line key={l.userId}>
                  {l.name}: {l.missing.length ? `hasn't worked ${l.missing.map((p: Position) => POSITION_LABEL[p]).join(', ')} this week` : 'works every position this week'}
                  {l.floaters ? ` · ${l.floaters} Floater shift${l.floaters === 1 ? '' : 's'}` : ''}
                </Line>
              ))}
            </ul>
          </section>
        )}
        {blocks.length > 0 && (
          <section>
            <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-faint">Rules that changed who was picked</div>
            <ul className="flex flex-col gap-0.5">
              {blocks.map(([k, n]) => (
                <Line key={k}>{RULE_BLOCK_TEXT[k](n)}</Line>
              ))}
            </ul>
          </section>
        )}
        <section>
          <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-faint">Preferences</div>
          <ul className="flex flex-col gap-0.5">
            <Line>
              {s.prefs.favorite} in a favorite position · {s.prefs.ratherNot} in a Rather not position · {s.prefs.preferredTime} at their preferred time of day
            </Line>
          </ul>
        </section>
        {(s.belowRequested.length > 0 || s.noAvailability.length > 0) && (
          <section>
            <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-faint">Hours</div>
            <ul className="flex flex-col gap-0.5">
              {s.belowRequested.map((b) => (
                <Line key={b.userId}>
                  {b.name}: {fmtDuration(b.minutes)} of the {fmtDuration(b.target)} they asked for
                </Line>
              ))}
              {s.noAvailability.length > 0 && <Line tone="warn">Not scheduled (no availability set): {s.noAvailability.map((p) => p.name).join(', ')}</Line>}
            </ul>
          </section>
        )}
      </div>
      {s.published && data.status === 'published' && <p className="mt-3 text-[12.5px] text-accent">This week is published. Changes stay in draft until you republish.</p>}
    </div>
  )
}

// ---------------------------------------------------------------------------

function NumberRule({ value, onChange, min, max, disabled }: { value: number; onChange: (v: number) => void; min: number; max: number; disabled?: boolean }) {
  return <Input type="number" className="w-16" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))} />
}

function RuleRow({ checked, onChange, children, hint, disabled }: { checked?: boolean; onChange?: (v: boolean) => void; children: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <div className={cx('flex flex-col gap-1 border-b border-line py-2.5 last:border-b-0', disabled && 'opacity-60')}>
      <label className="flex cursor-pointer flex-wrap items-center gap-2 text-[13.5px]">
        {onChange ? <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 cursor-pointer rounded-[5px] accent-[var(--accent)]" /> : <span className="w-4" />}
        {children}
      </label>
      {hint && <div className="pl-6 text-[12px] text-muted">{hint}</div>}
    </div>
  )
}

function RulesModal({ storeId, state, onClose }: { storeId: number; state: AutoState; onClose: () => void }) {
  const [r, setR] = useState<AutoRules>(state.rules)
  const [enabled, setEnabled] = useState(state.enabled)
  useEffect(() => setR(state.rules), [state.rules])
  const set = (patch: Partial<AutoRules>) => setR({ ...r, ...patch })
  const save = useAction(() => api('/auto-schedule/settings', { method: 'PUT', body: { storeId, enabled, rules: r } }))
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Auto-schedule rules"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => setR(state.defaults)}>
            Reset to defaults
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Rules saved.')) })}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Checkbox checked={enabled} onChange={setEnabled} label={<span className="font-medium">Auto-schedule is on for this store</span>} />
        <div className="text-[12.5px] text-muted">
          Always applied: never outside someone's availability or max hours a day, never on approved time off, one shift a day, 40 hours a week, 12 hours a shift, a Shift Leader or above leads every
          opening and closing crew, and Window is always covered. Only the positions in your shop layout are used.
        </div>
        <div>
          <RuleRow hint="Openers start this long before opening; closers stay this long after closing.">
            Prep and cleanup time
            <Select className="w-28" value={r.prepMinutes} onChange={(e) => set({ prepMinutes: Number(e.target.value) })}>
              {[0, 15, 30, 45, 60].map((m) => (
                <option key={m} value={m}>
                  {m ? `${m} min` : 'None'}
                </option>
              ))}
            </Select>
          </RuleRow>
          <RuleRow checked={r.samePosLimitOn} onChange={(v) => set({ samePosLimitOn: v })}>
            Don't allow
            <NumberRule value={r.samePosLimitDays} min={2} max={6} onChange={(v) => set({ samePosLimitDays: v })} />
            or more days in a row in the same position
          </RuleRow>
          <RuleRow checked={r.noThreeSaturdays} onChange={(v) => set({ noThreeSaturdays: v })}>
            Don't allow anyone to work 3 Saturdays in a row
          </RuleRow>
          <RuleRow checked={r.leaderCapOn} onChange={(v) => set({ leaderCapOn: v })}>
            No more than
            <NumberRule value={r.leaderCap} min={1} max={6} onChange={(v) => set({ leaderCap: v })} />
            managers / assistant managers on at the same time
          </RuleRow>
          <RuleRow checked={r.leadersRotateAll} onChange={(v) => set({ leadersRotateAll: v })} hint="Prefers them for positions they haven't worked yet this week.">
            Managers & assistant managers work every position at least once a week
          </RuleRow>
          <RuleRow checked={r.leadersFloatFirst} onChange={(v) => set({ leadersFloatFirst: v })}>
            Give managers & assistant managers first pick of Floater shifts
          </RuleRow>
          <RuleRow checked={r.usePreferences} onChange={(v) => set({ usePreferences: v })}>
            Take each person's favorite positions and morning / evening preference into account
          </RuleRow>
          <RuleRow checked={r.aimRequestedHours} onChange={(v) => set({ aimRequestedHours: v })} hint="Favors people below the weekly hours they asked for (32 if not set).">
            Aim for each person's requested weekly hours
          </RuleRow>
          <RuleRow checked={r.crewSizeOn} onChange={(v) => set({ crewSizeOn: v })} hint="Off: one person per Window and Hot Bar, plus Middle.">
            Every day, schedule
            <NumberRule value={r.openers} min={1} max={10} onChange={(v) => set({ openers: v })} />
            openers and
            <NumberRule value={r.closers} min={1} max={10} onChange={(v) => set({ closers: v })} />
            closers
          </RuleRow>
          <RuleRow checked={r.rushOn} onChange={(v) => set({ rushOn: v })} hint="Off: a Line Buster and a Floater for 6 hours from just after opening.">
            Have at least
            <NumberRule value={r.rushPeople} min={1} max={20} onChange={(v) => set({ rushPeople: v })} />
            people on for the morning rush, from
            <Input type="time" step={900} className="w-32" value={toTimeInput(r.rushStartMin)} onChange={(e) => set({ rushStartMin: fromTimeInput(e.target.value) })} />
            to
            <Input type="time" step={900} className="w-32" value={toTimeInput(r.rushEndMin)} onChange={(e) => set({ rushEndMin: fromTimeInput(e.target.value) })} />
          </RuleRow>
          <RuleRow checked={r.promoExtra} onChange={(v) => set({ promoExtra: v })} hint="Uses the promo's extra-staff number and rush window.">
            Add extra people on promo days
          </RuleRow>
          <RuleRow checked={r.traineesNoOpenClose} onChange={(v) => set({ traineesNoOpenClose: v })}>
            Trainees can't open or close
          </RuleRow>
          <RuleRow checked={r.traineesOff} onChange={(v) => set({ traineesOff: v })}>
            Leave trainees off the schedule
          </RuleRow>
          <RuleRow checked={r.leadersOnly} onChange={(v) => set({ leadersOnly: v })} hint="Shifts leaders can't cover are left open for you to fill.">
            Schedule leaders only (Managers, AMs, Shift Leaders)
          </RuleRow>
          <RuleRow checked={r.laborTargetOn} disabled={!state.salesData} onChange={(v) => set({ laborTargetOn: v })} hint={state.salesData ? undefined : 'Available once Touchpoint sales are imported.'}>
            Keep labor at or below
            <NumberRule value={r.laborTargetPct} min={5} max={60} disabled={!state.salesData} onChange={(v) => set({ laborTargetPct: v })} />% of projected sales
          </RuleRow>
        </div>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}
