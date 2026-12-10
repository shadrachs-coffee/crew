// Touchpoint import: Timecard Audit Logs for one store (docs/touchpoint-import.md). Regional managers and admins.
import { useState } from 'react'
import { ROLE_LABEL, type Role } from '../../../shared/constants'
import { fmtDate } from '../../../shared/dates'
import { useApp } from '../App'
import { api, useAction, useApi } from '../lib/api'
import { Button, Empty, ErrorNote, Eyebrow, Field, Loading, PageHeader, Panel, Pill, Row, Select, Textarea, toast } from '../ui/kit'

interface Preview {
  store: { id: number; name: string }
  from: string
  to: string
  shifts: number
  open: number
  duplicates: number
  hours: number
  flags: { kind: 'missed_out' | 'retro' | 'edit'; name: string; date: string; text: string }[]
  people: { name: string; role: Role; shifts: number; minutes: number; matchId: number | null }[]
  staff: { id: number; name: string }[]
}

interface ImportRow {
  id: number
  fromDate: string
  toDate: string
  shifts: number
  unmatched: number
  createdAt: number
  by: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const FLAG_LABEL = { missed_out: ['Missed clock-out', 'accent'], retro: ['Entered later', 'pending'], edit: ['Edited', 'neutral'] } as const

export function TouchpointPage() {
  const { store, isOverseer } = useApp()
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [matches, setMatches] = useState<Record<string, number>>({})
  const history = useApi<ImportRow[]>(store && isOverseer ? `/touchpoint/imports?storeId=${store.id}` : null)
  const preview = useAction(() => api<Preview>('/touchpoint/timecards/preview', { body: { storeId: store!.id, csv, matches } }))
  const run = useAction(() => api<{ punches: number; flags: number; lates: number; followUps: number }>('/touchpoint/timecards/import', { body: { storeId: store!.id, csv, matches } }))
  if (!store) return <Empty title="No store assigned" />
  if (!isOverseer) return <Empty title="Regional managers and admins only" icon="x" />
  const p = preview.data

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setFileName(f.name)
    setCsv(await f.text())
    setMatches({})
    preview.reset()
    run.reset()
  }

  return (
    <div className="animate-fade-in">
      <PageHeader title="Touchpoint import" subtitle={`${store.name} · Timecard Audit Logs: who was on the clock, late clock-ins, missed clock-outs`} />
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-5">
          <Panel title="1. Timecard Audit Log">
            <div className="flex flex-col gap-3">
              <Field label="CSV file from Touchpoint" hint="Touchpoint allows 7 days per pull. Re-importing the same days replaces them.">
                <input type="file" accept=".csv,.txt,.tsv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
              </Field>
              <Field label="Or paste the rows">
                <Textarea
                  rows={4}
                  value={fileName ? `${fileName} (${csv.split('\n').length - 1} rows)` : csv}
                  readOnly={!!fileName}
                  onChange={(e) => (setCsv(e.target.value), preview.reset())}
                  placeholder="Employee Name,Action,Role ID,Shift ID,Action Time,Shift Start,Shift End"
                  className="font-mono text-xs"
                />
              </Field>
              <ErrorNote error={preview.error} />
              <div className="flex gap-2">
                <Button variant="primary" icon="file" disabled={!csv.trim()} loading={preview.isPending} onClick={() => preview.mutate()}>
                  Preview
                </Button>
                {fileName && (
                  <Button variant="ghost" onClick={() => (setFileName(null), setCsv(''), preview.reset(), run.reset())}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
          </Panel>

          {p && !run.data && (
            <Panel title={`2. Preview · ${store.name}`}>
              <div className="flex flex-col gap-4 text-sm">
                <p>
                  <b>{p.from === p.to ? fmtDate(p.from, true) : `${fmtDate(p.from, true)} – ${fmtDate(p.to, true)}`}</b>: {plural(p.shifts, 'shift')}, {p.hours} hours on the clock, {plural(p.people.length, 'person', 'people')}.
                  {p.open > 0 && ` ${p.open} still clocked in (no clock-out yet).`}
                  {p.duplicates > 0 && ` ${p.duplicates} shifts under 15 minutes ignored as duplicates.`}
                </p>

                <div>
                  <Eyebrow className="mb-2">People</Eyebrow>
                  <div className="flex flex-col gap-1.5">
                    {p.people.map((x) => {
                      const id = matches[x.name] ?? x.matchId
                      return (
                        <div key={x.name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                          <span>
                            <b>{x.name}</b> <span className="text-ink-muted">· {ROLE_LABEL[x.role]} · {plural(x.shifts, 'shift')} · {Math.round(x.minutes / 6) / 10} hrs</span>
                          </span>
                          {x.matchId != null && matches[x.name] == null ? (
                            <Pill status="success">Matched</Pill>
                          ) : (
                            <Select value={id ?? ''} onChange={(e) => (setMatches({ ...matches, [x.name]: Number(e.target.value) }), preview.reset())} className="w-56" aria-label={`Match ${x.name}`}>
                              <option value="">Not in Crew: skip</option>
                              {p.staff.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </Select>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  {p.people.some((x) => x.matchId == null) && <p className="mt-2 text-ink-muted">Unmatched names are skipped. Pick the person to match them; Crew remembers the match for next time.</p>}
                </div>

                <div>
                  <Eyebrow className="mb-2">Timecard problems</Eyebrow>
                  {p.flags.length === 0 ? (
                    <Pill status="success">No timecard problems found</Pill>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {p.flags.map((f, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Pill status={FLAG_LABEL[f.kind][1]}>{FLAG_LABEL[f.kind][0]}</Pill>
                          <span>{f.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <ErrorNote error={run.error} />
                <div>
                  <Button variant="primary" icon="upload" loading={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: () => toast('Timecards imported.') })}>
                    Import timecards for {store.name}
                  </Button>
                </div>
              </div>
            </Panel>
          )}

          {run.data && (
            <Panel title="Imported">
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                <li>{run.data.punches} clock-ins and clock-outs saved to timesheets.</li>
                <li>{run.data.flags} timecard problems saved.</li>
                <li>{run.data.lates} late clock-ins found on published shifts.</li>
                <li>{run.data.followUps} new follow-ups for the store manager.</li>
              </ul>
            </Panel>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <Panel title="Recent imports">
            {history.isLoading ? (
              <Loading />
            ) : !history.data?.length ? (
              <p className="text-sm text-ink-muted">Nothing imported for {store.name} yet.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {history.data.map((h) => (
                  <Row key={h.id} title={`${fmtDate(h.fromDate)} – ${fmtDate(h.toDate)}`} meta={`${h.shifts} shifts${h.unmatched ? ` · ${h.unmatched} unmatched` : ''} · ${h.by}, ${fmtDate(new Date(h.createdAt).toISOString().slice(0, 10))}`} />
                ))}
              </div>
            )}
          </Panel>
          <Panel title="How to pull it">
            <p className="text-sm text-ink-muted">
              In Touchpoint, run <b>Timecard Audit Logs</b> for this store, up to 7 days, and export it as CSV. It needs the columns Employee Name, Action, Role ID, Shift ID, Action Time, Shift Start and Shift End. Late clock-ins (more than 5 minutes after the scheduled start) are checked against published schedules.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  )
}
