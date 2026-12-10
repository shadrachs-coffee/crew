// Shop report (regional managers and admins): how each store manager is keeping up, how schedules are built,
// and how each store is trending. docs/shop-report.md.
import { useState } from 'react'
import { useLocation } from 'wouter'
import { fmtDate, fmtWeek } from '../../../shared/dates'
import { RATING_LABEL, RATING_MARK, SECTION_LABEL, type AttentionItem, type Check, type Rating, type Section, type StoreFacts, type StoreScore } from '../../../shared/shopReport'
import { useApp } from '../App'
import { useApi } from '../lib/api'
import { Button, cx, Empty, Eyebrow, Loading, PageHeader, Panel, Pill, toast, type Status } from '../ui/kit'

interface StoreRow {
  id: number
  name: string
  manager: string | null
  facts: StoreFacts
  checks: Check[]
  score: StoreScore
}

interface Report {
  today: string
  stores: StoreRow[]
  attention: AttentionItem[]
  summary: string
}

const RATING_STATUS: Record<Rating, Status> = { ok: 'success', watch: 'warning', behind: 'accent', none: 'inert' }
const RATING_COLOR: Record<Rating, string> = { ok: 'var(--status-success)', watch: 'var(--status-warning)', behind: 'var(--accent)', none: 'var(--ink-faint)' }

function RatingPill({ r, info }: { r: Rating; info?: boolean }) {
  if (info) return <Pill status="inert" dot={false}>For context</Pill>
  return (
    <Pill status={RATING_STATUS[r]} dot={false}>
      {RATING_MARK[r]} {RATING_LABEL[r]}
    </Pill>
  )
}

const check = (s: StoreRow, key: string) => s.checks.find((c) => c.key === key)!
const days = (v: number | null) => (v == null ? '—' : `${v < 10 ? v.toFixed(1).replace(/\.0$/, '') : Math.round(v)}d`)
const mins = (v: number | null) => (v == null ? '—' : v < 60 ? `${Math.round(v)}m` : `${(v / 60).toFixed(1).replace(/\.0$/, '')}h`)

function OnTrackBar({ score }: { score: StoreScore }) {
  const w = (n: number) => `${score.rated ? (n / score.rated) * 100 : 0}%`
  return (
    <div className="flex min-w-24 flex-col gap-1">
      <span className="text-[13px] font-semibold tabular-nums">
        {score.onTrack}/{score.rated}
      </span>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-sunken">
        <span style={{ width: w(score.onTrack), background: RATING_COLOR.ok }} />
        <span style={{ width: w(score.watch), background: RATING_COLOR.watch }} />
        <span style={{ width: w(score.behind), background: RATING_COLOR.behind }} />
      </div>
    </div>
  )
}

/** A cell with the value colored by its rating. */
function Cell({ c, children }: { c: Check; children: React.ReactNode }) {
  return (
    <td className="px-3 py-2.5 text-[13px] tabular-nums" title={`${c.label}: ${c.value} · ${RATING_LABEL[c.rating]}${c.note ? ` · ${c.note}` : ''}`}>
      <span style={{ color: c.rating === 'behind' ? 'var(--accent)' : c.rating === 'watch' ? 'var(--status-warning)' : undefined }} className={cx(c.rating === 'none' && !c.info && 'text-faint')}>
        {children}
      </span>
    </td>
  )
}

export function ShopReportPage() {
  const q = useApi<Report>('/reports/shops')
  const { setStoreId } = useApp()
  const [, navigate] = useLocation()
  const [selected, setSelected] = useState<number | null>(null)
  if (q.isLoading || !q.data) return <Loading />
  const d = q.data
  if (!d.stores.length) return <Empty title="No stores assigned" icon="store">An admin assigns stores to regional managers.</Empty>
  const open = (storeId: number, link: string) => {
    setStoreId(storeId)
    navigate(link)
  }
  const sel = d.stores.find((s) => s.id === selected) ?? null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(d.summary)
      toast('Summary copied. Paste it into an email or text.')
    } catch {
      toast("Couldn't copy. Select the text in the summary box instead.")
    }
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Shop report"
        subtitle={`How each store manager is keeping up · ${d.stores.length} store${d.stores.length === 1 ? '' : 's'}`}
        actions={
          <Button icon="copy" onClick={copy}>
            Copy summary
          </Button>
        }
      />
      <div className="flex flex-col gap-5">
        <Panel title="Stores" pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium uppercase tracking-wide text-faint">
                  <th className="px-3 py-2.5">Store</th>
                  <th className="px-3 py-2.5">On track</th>
                  <th className="px-3 py-2.5" title="Sales (4 weeks), sales per labor hour and labor cost %">Sales</th>
                  <th className="px-3 py-2.5">Published on time</th>
                  <th className="px-3 py-2.5">Build time</th>
                  <th className="px-3 py-2.5">Time-off answered</th>
                  <th className="px-3 py-2.5">Late clock-ins (4 wks)</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {d.stores.map((s) => {
                  const onTime = check(s, 'onTime')
                  return (
                    <tr key={s.id} className={cx('border-b border-line last:border-b-0', selected === s.id && 'bg-sunken/60')}>
                      <td className="px-3 py-2.5">
                        <div className="text-[14px] font-medium">{s.name}</div>
                        <div className="text-[12px] text-muted">{s.manager ?? 'No manager'}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        {s.facts.newToCrew ? (
                          <span title={`New to Crew; rated after its first weeks.`}>
                            <Pill status="inert">New</Pill>
                          </span>
                        ) : (
                          <OnTrackBar score={s.score} />
                        )}
                      </td>
                      {/* Sales, sales per labor hour and labor % get their own columns once the Touchpoint sales import exists. */}
                      <td className="px-3 py-2.5 text-[13px] text-faint" title="Needs the Touchpoint sales import (not built yet).">
                        No data
                      </td>
                      <Cell c={onTime}>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {s.facts.onTimePct == null ? '—' : `${Math.round(s.facts.onTimePct)}%`}
                          {s.facts.weeksOverdue > 0 && <Pill status="accent">{s.facts.weeksOverdue} overdue</Pill>}
                        </span>
                      </Cell>
                      <Cell c={check(s, 'buildTime')}>{mins(s.facts.buildMinutesAvg)}</Cell>
                      <Cell c={check(s, 'timeOffAnswer')}>{days(s.facts.timeOffAnswerDays)}</Cell>
                      <td className="px-3 py-2.5 text-[13px] tabular-nums">{s.facts.lateClockIns4w}</td>
                      <td className="px-3 py-2.5 text-right">
                        <Button size="sm" variant={selected === s.id ? 'primary' : 'secondary'} onClick={() => setSelected(selected === s.id ? null : s.id)}>
                          Details
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        {sel && <StoreDetails s={sel} onOpen={(link) => open(sel.id, link)} onClose={() => setSelected(null)} />}

        <Panel title="Needs attention" actions={<span className="text-[12px] text-muted">Behind first · up to 10</span>}>
          {!d.attention.length ? (
            <div className="text-[13px] text-muted">Nothing behind or worth watching. Every rated check is on track.</div>
          ) : (
            <div className="flex flex-col">
              {d.attention.map((a, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 text-[13.5px] last:border-0">
                  <RatingPill r={a.rating} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{a.storeName}:</span> {a.text}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => open(a.storeId, a.link)}>
                    Open
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Summary to paste" actions={<Button size="sm" icon="copy" onClick={copy}>Copy</Button>}>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-[12.5px] text-muted">{d.summary}</pre>
        </Panel>

        <p className="text-[12px] text-muted">
          ✓ On track · ! Watch · ✕ Behind · – No data. Response times count days from when an item reaches the manager to when they act on it, including items still waiting, and are rated once a store has a few. Counts that depend on store size are rated per team member or per punch. Weeks with a holiday, special hours or a promo aren't compared with typical weeks. Stores new to Crew show New for their first weeks. Thresholds are starting points an admin can change in settings.
        </p>
      </div>
    </div>
  )
}

function StoreDetails({ s, onOpen, onClose }: { s: StoreRow; onOpen: (link: string) => void; onClose: () => void }) {
  const sections: Section[] = ['tasks', 'scheduling', 'timecards', 'trend']
  const f = s.facts
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {s.name}
          <span className="text-[13px] font-normal text-muted">
            {s.manager ?? 'No manager'} · {f.newToCrew ? 'New to Crew, not rated yet' : `${s.score.onTrack} of ${s.score.rated} checks on track`}
          </span>
        </span>
      }
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        {sections.map((sec) => (
          <div key={sec}>
            <Eyebrow>{SECTION_LABEL[sec]}</Eyebrow>
            <div className="mt-1.5 flex flex-col">
              {s.checks
                .filter((c) => c.section === sec)
                .map((c) => (
                  <div key={c.key} className="flex items-center gap-3 border-b border-line py-1.5 text-[13px] last:border-0">
                    <span className="w-[6.5rem] shrink-0">
                      <RatingPill r={c.rating} info={c.info} />
                    </span>
                    <span className="min-w-0 flex-1">
                      {c.label}
                      {c.note && <span className="block text-[11.5px] text-faint">{c.note}</span>}
                    </span>
                    <span className="shrink-0 text-right tabular-nums">{c.value}</span>
                    {(c.rating === 'behind' || c.rating === 'watch') && (
                      <button type="button" className="shrink-0 cursor-pointer text-[12px] font-medium text-accent hover:underline" onClick={() => onOpen(c.link)}>
                        Open
                      </button>
                    )}
                  </div>
                ))}
            </div>
          </div>
        ))}
        <div>
          <Eyebrow>Team</Eyebrow>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(
              [
                ['Headcount', String(f.headcount)],
                ['Average tenure', f.avgTenureMonths == null ? '—' : `${Math.round(f.avgTenureMonths)} mo`],
                ['Trainees', String(f.trainees)],
                ['Report card avg', 'No data'],
                ['No availability set', String(f.noAvailability)],
                ['Raise requests waiting on you', String(f.raiseRequestsWaiting)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-lg bg-sunken p-2.5">
                <div className="text-[11px] text-muted">{label}</div>
                <div className={cx('text-[15px] font-semibold tabular-nums', value === 'No data' && 'text-[13px] font-normal text-faint')}>{value}</div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <Eyebrow>Schedules, week by week</Eyebrow>
          <table className="mt-1.5 w-full text-left text-[13px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-faint">
                <th className="py-1 font-medium">Week</th>
                <th className="py-1 font-medium">Edits</th>
                <th className="py-1 font-medium">Build time</th>
                <th className="py-1 font-medium">Published</th>
              </tr>
            </thead>
            <tbody>
              {f.weeks.map((w) => (
                <tr key={w.week} className="border-t border-line">
                  <td className="py-1.5">{fmtWeek(w.week)}</td>
                  <td className="py-1.5 tabular-nums">{w.editCount}</td>
                  <td className="py-1.5 tabular-nums">{w.buildMinutes ? mins(w.buildMinutes) : '—'}</td>
                  <td className="py-1.5">
                    {!w.inCrew ? (
                      <span className="text-faint">Before Crew</span>
                    ) : w.firstPublishedAt == null ? (
                      <span className="text-accent">Not yet</span>
                    ) : (
                      <span style={{ color: w.onTime === false ? 'var(--accent)' : undefined }}>
                        {fmtDate(new Date(w.firstPublishedAt).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }))} · {Math.round(w.daysAhead ?? 0)} days ahead{w.onTime === false ? ' · late' : ''}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  )
}
