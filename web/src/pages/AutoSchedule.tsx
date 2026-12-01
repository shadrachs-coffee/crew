import { useState } from 'react'
import { POSITION_LABEL, ROLE_LABEL } from '../../../shared/constants'
import { fmtDate, fmtDuration, fmtMinutesOfDay, fmtMoney, fmtWeek } from '../../../shared/dates'
import type { AutoConfig } from '../../../shared/autoschedule'
import { api, useAction, type AutoGenerateResult, type SchedulePayload } from '../lib/api'
import { fromTimeInput, localToday, toTimeInput } from '../lib/util'
import { Button, Checkbox, ErrorNote, Eyebrow, Input, Modal, Pill, Segmented, toast } from '../ui/kit'

const t = (m: number) => fmtMinutesOfDay(m, true)

export function ruleSummary(c: AutoConfig): string {
  return [
    c.samePos && `no ${c.samePosN} days in a row in one position`,
    c.sat3 && 'no 3 Saturdays in a row',
    c.leaders && `max ${c.leadersN} managers/AMs at once`,
    c.leadAll && 'leaders rotate all positions',
    c.leadFloat && 'leaders float first',
    c.prefs && 'team preferences',
    c.crew && `${c.openN} openers, ${c.closeN} closers`,
    c.rush && `${c.rushN} on for rush ${t(c.rushFrom)}–${t(c.rushTo)}`,
    c.noTrainees ? 'no trainees' : c.noTraineeOpenClose && "trainees don't open/close",
    c.leadersOnly && 'leaders only',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The strip above the schedule grid: turn auto-schedule on/off, open the rules, generate a draft. */
export function AutoScheduleBar({ data, week }: { data: SchedulePayload; week: string }) {
  const cfg = data.auto
  const [open, setOpen] = useState<'rules' | 'generate' | null>(null)
  const toggle = useAction(() => api<AutoConfig>('/schedule/auto/config', { method: 'PUT', body: { storeId: data.store.id, config: { ...cfg, enabled: !cfg.enabled } } }))

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5">
      <span className="text-[13.5px] font-medium">Auto-schedule</span>
      {cfg.enabled ? <Pill status="success">On</Pill> : <Pill status="neutral">Off</Pill>}
      {cfg.enabled ? (
        <>
          <Button variant="primary" icon="calendar" disabled={!data.editable} onClick={() => setOpen('generate')}>
            Generate this week
          </Button>
          <Button onClick={() => setOpen('rules')}>Rules</Button>
          <span className="min-w-0 flex-1 basis-60 text-[12.5px] text-muted">{ruleSummary(cfg)}</span>
          <Button variant="ghost" loading={toggle.isPending} onClick={() => toggle.mutate(undefined, { onSuccess: () => toast('Auto-schedule turned off.'), onError: (e) => toast(e.message) })}>
            Turn off
          </Button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 basis-60 text-[12.5px] text-muted">Builds a draft week from availability, store hours, time off, roles and each person’s preferences.</span>
          <Button onClick={() => setOpen('rules')}>Rules</Button>
          <Button
            variant="primary"
            loading={toggle.isPending}
            onClick={() => toggle.mutate(undefined, { onSuccess: () => toast('Auto-schedule turned on. Use “Generate this week” to build a draft.'), onError: (e) => toast(e.message) })}
          >
            Turn on
          </Button>
        </>
      )}
      {open === 'rules' && <RulesModal data={data} onClose={() => setOpen(null)} />}
      {open === 'generate' && <GenerateModal data={data} week={week} onClose={() => setOpen(null)} />}
    </div>
  )
}

function Num({ value, onChange, min, max, label }: { value: number; onChange: (v: number) => void; min: number; max: number; label: string }) {
  return <Input aria-label={label} type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mx-1 inline-block h-8 w-16 px-2 align-middle" />
}

function RulesModal({ data, onClose }: { data: SchedulePayload; onClose: () => void }) {
  const [c, setC] = useState<AutoConfig>(data.auto)
  const set = <K extends keyof AutoConfig>(k: K, v: AutoConfig[K]) => setC((x) => ({ ...x, [k]: v }))
  const save = useAction(() => api<AutoConfig>('/schedule/auto/config', { method: 'PUT', body: { storeId: data.store.id, config: c } }))
  const box = (k: keyof AutoConfig, label: React.ReactNode) => <Checkbox checked={c[k] as boolean} onChange={(v) => set(k, v as never)} label={label} />

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={`Auto-schedule rules · ${data.store.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (toast(`Rules saved for ${data.store.name}.`), onClose()) })}>
            Save rules
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {box(
          'samePos',
          <span>
            Don’t allow
            <Num label="Days in a row" value={c.samePosN} min={2} max={6} onChange={(v) => set('samePosN', v)} />
            or more days in a row in the same position
          </span>,
        )}
        {box('sat3', 'Don’t allow anyone to work 3 Saturdays in a row')}
        {box(
          'leaders',
          <span>
            No more than
            <Num label="Managers at once" value={c.leadersN} min={1} max={4} onChange={(v) => set('leadersN', v)} />
            managers / assistant managers on at the same time
          </span>,
        )}
        {box('leadAll', 'Managers & assistant managers work every position at least once a week')}
        {box('leadFloat', 'Give managers & assistant managers first pick of Floater shifts')}
        {box('prefs', 'Take each person’s favorite positions and morning / evening preference into account')}
        {box(
          'crew',
          <span>
            Every day, schedule
            <Num label="Openers" value={c.openN} min={1} max={8} onChange={(v) => set('openN', v)} />
            openers and
            <Num label="Closers" value={c.closeN} min={1} max={8} onChange={(v) => set('closeN', v)} />
            closers
          </span>,
        )}
        {box(
          'rush',
          <span>
            Have at least
            <Num label="People for the rush" value={c.rushN} min={1} max={12} onChange={(v) => set('rushN', v)} />
            people on the floor for the morning rush, from
            <Input aria-label="Rush starts" type="time" step={900} value={toTimeInput(c.rushFrom)} onChange={(e) => set('rushFrom', fromTimeInput(e.target.value))} className="mx-1 inline-block h-8 w-32 px-2 align-middle" />
            to
            <Input aria-label="Rush ends" type="time" step={900} value={toTimeInput(c.rushTo)} onChange={(e) => set('rushTo', fromTimeInput(e.target.value))} className="mx-1 inline-block h-8 w-32 px-2 align-middle" />
          </span>,
        )}
        {box('noTraineeOpenClose', 'Trainees can’t open or close')}
        {box('noTrainees', 'Leave trainees off the schedule')}
        {box('leadersOnly', 'Schedule leaders only (Managers, Assistant Managers and Shift Leaders). Shifts they can’t cover are left open for you to fill.')}
        {box('target', 'Aim for each person’s requested weekly hours')}
        <ErrorNote error={save.error} />
        <div className="flex flex-col gap-2 border-t border-line pt-3 text-[12.5px] text-muted">
          <p>Managers and assistant managers who are short a position are swapped with a crew member on the same shift where possible, so their shift becomes a split (hybrid) shift.</p>
          <p>
            Always applied: availability and max hours per day, approved time off, store hours, the {data.overtimeMinutes / 60}-hour weekly cap, one shift per person per day, and a Shift Leader or above on every opening and closing crew. These rules
            also warn you when you edit shifts by hand.
          </p>
          <p>Coming with Touchpoint data: busier days and stations, report-card strengths by position, promo days and a labor % target.</p>
        </div>
      </div>
    </Modal>
  )
}

function GenerateModal({ data, week, onClose }: { data: SchedulePayload; week: string; onClose: () => void }) {
  const today = localToday()
  const replaceable = data.shifts.filter((s) => s.date >= today).length
  const [mode, setMode] = useState<'replace' | 'fill'>('replace')
  const [result, setResult] = useState<AutoGenerateResult | null>(null)
  const gen = useAction(() => api<AutoGenerateResult>('/schedule/auto/generate', { body: { storeId: data.store.id, week, mode: replaceable ? mode : 'replace' } }))
  const undo = useAction(() => api<{ restored: number; skipped: string[] }>('/schedule/auto/undo', { body: { storeId: data.store.id, week, created: result!.created, removed: result!.removed } }))

  if (result) return <ResultModal data={data} result={result} undo={() => undo.mutate(undefined, { onSuccess: (r) => (toast(r.skipped.length ? `Draft removed. ${r.skipped.length} earlier shifts couldn’t be restored.` : 'Draft removed. Your previous shifts are back.'), onClose()) })} undoing={undo.isPending} undoError={undo.error} onClose={onClose} />

  return (
    <Modal
      open
      onClose={onClose}
      title={`Generate week of ${fmtWeek(week)}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={gen.isPending} onClick={() => gen.mutate(undefined, { onSuccess: setResult })}>
            Generate
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13.5px]">
        <p className="text-muted">
          The draft is built from team availability and max hours, approved time off, store hours, roles and preferences. Nothing is published. You can edit every shift afterward.
        </p>
        {replaceable > 0 && (
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'replace', label: `Replace the ${replaceable} current shifts` },
              { value: 'fill', label: 'Keep them and fill the gaps' },
            ]}
          />
        )}
        {data.days.some((d) => d < today) && <p className="text-[12.5px] text-muted">Days that have already started this week are left as they are.</p>}
        {data.status === 'published' && <Pill status="warning">This week is already published. Changes stay in draft until you republish.</Pill>}
        <ErrorNote error={gen.error} />
      </div>
    </Modal>
  )
}

function ResultModal({ data, result, undo, undoing, undoError, onClose }: { data: SchedulePayload; result: AutoGenerateResult; undo: () => void; undoing: boolean; undoError: unknown; onClose: () => void }) {
  const r = result.report
  const c = r.config
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  const why = [
    c.samePos && r.why.samePos ? `${n(r.why.samePos, 'person', 'people')} kept off a position they’d already worked ${c.samePosN - 1} days in a row` : '',
    c.sat3 && r.why.sat ? `${n(r.why.sat, 'person', 'people')} kept off a 3rd straight Saturday` : '',
    c.leaders && r.why.leaders ? `leadership capped at ${c.leadersN} on ${r.why.leaders > 1 ? 'several shifts' : 'a shift'}` : '',
  ].filter(Boolean)
  const anyFloater = data.shifts.some((s) => s.segments.some((g) => g.position === 'floater'))

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title="Draft ready"
      footer={
        <>
          <Button className="mr-auto" loading={undoing} onClick={undo}>
            Undo
          </Button>
          <Button variant="primary" onClick={onClose}>
            Review the schedule
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-[13.5px]">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Shifts created', String(r.shiftCount)],
            ['Hours', fmtDuration(r.totalMinutes)],
            ['Wages', fmtMoney(r.wageCents)],
            ['Unfilled', String(r.unfilled.length)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-[10px] bg-sunken px-3 py-2">
              <Eyebrow>{k}</Eyebrow>
              <div className="text-[18px] font-semibold tabular-nums">{v}</div>
            </div>
          ))}
        </div>

        {r.unfilled.length ? (
          <section>
            <div className="font-medium">{c.leadersOnly ? 'Left open for crew (leaders-only is on, so these are yours to fill)' : 'Couldn’t fill (nobody available within the rules)'}</div>
            <ul className="mt-1 list-disc pl-5 text-muted">
              {r.unfilled.map((u, i) => (
                <li key={i}>
                  {fmtDate(u.date, true)} · {t(u.startMin)}–{t(u.endMin)} · {u.lead ? 'Shift Leader or above (any position)' : POSITION_LABEL[u.position]}
                  {u.why ? ` · ${u.why}` : ''}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <p>Every slot was filled.</p>
        )}

        {r.leaders.length > 0 && (c.leadAll || c.leadFloat) && (
          <section>
            <div className="font-medium">Managers & assistant managers</div>
            <ul className="mt-1 list-disc pl-5 text-muted">
              {r.leaders.map((x) => (
                <li key={x.userId}>
                  {x.firstName} ({x.role ? ROLE_LABEL[x.role] : '—'}):{' '}
                  {c.leadAll &&
                    (x.missing.length ? (
                      <span className="text-accent">
                        missing {x.missing.map((p) => POSITION_LABEL[p]).join(', ')}
                        {x.missing.includes('floater') && !anyFloater ? ' (no Floater shifts this week)' : ''}
                      </span>
                    ) : (
                      'works all 5 positions'
                    ))}
                  {c.leadFloat && `${c.leadAll ? ' · ' : ''}${n(x.floaterShifts, 'Floater shift', 'Floater shifts')}`}
                  {x.swaps > 0 && ` · ${n(x.swaps, 'position swap', 'position swaps')} made`}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-[12.5px] text-muted">Rules that changed who was picked: {why.length ? why.join('; ') : 'none needed this week'}.</p>
        {c.prefs && r.prefStats.n > 0 && (
          <p className="text-[12.5px] text-muted">
            <span className="font-medium text-ink">Preferences:</span> {r.prefStats.like} of {r.prefStats.n} shifts for people with preferences are in a favorite position
            {r.prefStats.avoid ? `, ${r.prefStats.avoid} in a position they’d rather not work` : ''}.
            {r.prefStats.timeN > 0 && ` ${r.prefStats.timeOk} of ${r.prefStats.timeN} shifts for people who prefer mornings or evenings land at their preferred time${r.prefStats.timeBad ? ` (${r.prefStats.timeBad} at the opposite time)` : ''}.`}
          </p>
        )}
        {r.underTarget.length > 0 && (
          <p className="text-[12.5px] text-muted">Below their requested weekly hours: {r.underTarget.map((u) => `${u.name.split(' ')[0]} (${fmtDuration(u.minutes)} of ${fmtDuration(u.target)})`).join(', ')}.</p>
        )}
        {result.rejected.length > 0 && <p className="text-[12.5px] text-accent">{n(result.rejected.length, 'shift was', 'shifts were')} left out because they broke a scheduling rule.</p>}
        <p className="text-[12.5px] text-muted">Generated shifts are marked “Auto”. Click any shift to change it. Rules still warn you as you edit.</p>
        <ErrorNote error={undoError} />
      </div>
    </Modal>
  )
}
