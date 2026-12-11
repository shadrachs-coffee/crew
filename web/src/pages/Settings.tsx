import { useEffect, useState, type ReactNode } from 'react'
import { standardText } from '../../../shared/deadlines'
import { addDays, fmtDate, fmtDateLong, fmtMoney, fmtPhone, fmtTimeIn, fmtWeek, mondayOf, utcToZoned } from '../../../shared/dates'
import { ROLE_LABEL, type Role } from '../../../shared/constants'
import { useApp } from '../App'
import { api, useAction, useApi, type Settings, type Store } from '../lib/api'
import { downloadUrl, localToday } from '../lib/util'
import { ShopLayoutPanel } from './ShopLayout'
import { Button, Checkbox, cx, Empty, ErrorNote, Eyebrow, Field, Icon, Input, Loading, Modal, PageHeader, Panel, Pill, Row, Segmented, Select, Textarea, toast } from '../ui/kit'

type Tab = 'layout' | 'tablets' | 'payroll' | 'import' | 'rules' | 'stores' | 'audit' | 'texts'

export function SettingsPage() {
  const { me, store, isOverseer } = useApp()
  const admin = me.user.access === 'admin'
  // Store managers only set their Shop layout; everything else here is for Regional Managers and Admins.
  const tabs: { value: Tab; label: string }[] = [
    ...(store?.kind !== 'hq' ? [{ value: 'layout' as Tab, label: 'Shop layout' }] : []),
    ...(isOverseer
      ? [
          { value: 'tablets' as Tab, label: 'Time clock tablets' },
          { value: 'payroll' as Tab, label: 'Payroll export' },
          { value: 'import' as Tab, label: 'Import' },
          { value: 'rules' as Tab, label: 'Rules' },
          ...(admin ? [{ value: 'stores' as Tab, label: 'Stores' }] : []),
          { value: 'audit' as Tab, label: 'Audit log' },
          ...(admin ? [{ value: 'texts' as Tab, label: 'Text log' }] : []),
        ]
      : []),
  ]
  // ?tab=layout opens a tab directly (the Schedule page links to Shop layout).
  const [tab, setTab] = useState<Tab>(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null
    return t && tabs.some((x) => x.value === t) ? t : tabs[0].value
  })
  if (!store) return null
  return (
    <div className="animate-fade-in">
      <PageHeader title={admin ? 'Settings' : 'Store settings'} subtitle={store.name} />
      {tabs.length > 1 && (
        <div className="-mx-4 mb-5 overflow-x-auto px-4">
          <Segmented value={tab} onChange={setTab} options={tabs} />
        </div>
      )}
      {tab === 'layout' && store.kind !== 'hq' && <ShopLayoutPanel store={store} />}
      {tab === 'tablets' && isOverseer && <Tablets store={store} />}
      {tab === 'payroll' && isOverseer && <Payroll store={store} />}
      {tab === 'import' && isOverseer && <ImportTeam store={store} />}
      {tab === 'rules' && isOverseer && <Rules editable={admin} />}
      {tab === 'stores' && admin && <Stores />}
      {tab === 'audit' && isOverseer && <Audit storeId={admin ? null : store.id} />}
      {tab === 'texts' && admin && <TextLog />}
    </div>
  )
}

// ---------------------------------------------------------------------------

function Tablets({ store }: { store: Store }) {
  const q = useApi<{ id: string; name: string; createdAt: number; thisDevice: boolean }[]>(`/devices?storeId=${store.id}`)
  const [name, setName] = useState(`${store.name} tablet`)
  useEffect(() => setName(`${store.name} tablet`), [store.name])
  const register = useAction(() => api('/devices/register', { body: { storeId: store.id, name } }))
  const revoke = useAction((id: string) => api(`/devices/${id}/revoke?storeId=${store.id}`, { method: 'POST' }))
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Register a tablet">
        <p className="mb-4 max-w-xl text-[13.5px] text-muted">Open Crew on the store tablet, sign in as a manager, and register it here. After that it shows only the clock-in screen.</p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:w-72">
            <Field label="Tablet name">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <Button variant="primary" icon="tablet" loading={register.isPending} onClick={() => register.mutate(undefined, { onSuccess: () => (window.location.href = '/kiosk') })}>
            Register this device as {store.name}'s time clock
          </Button>
          <Button icon="clock" onClick={() => (window.location.href = '/kiosk')}>
            Open kiosk view
          </Button>
        </div>
        <div className="mt-3">
          <ErrorNote error={register.error} />
        </div>
      </Panel>
      <Panel title="Registered tablets" pad={false}>
        {q.isLoading ? (
          <Loading />
        ) : !q.data?.length ? (
          <div className="p-4">
            <Empty title="No tablets registered" icon="tablet" />
          </div>
        ) : (
          <div className="flex flex-col gap-2 p-3">
            {q.data.map((d) => (
              <Row
                key={d.id}
                title={
                  <span className="flex items-center gap-2">
                    {d.name}
                    {d.thisDevice && <Pill status="info">This device</Pill>}
                  </span>
                }
                meta={`Registered ${fmtDateLong(new Date(d.createdAt).toISOString().slice(0, 10))}`}
                actions={
                  <Button size="sm" loading={revoke.isPending && revoke.variables === d.id} onClick={() => revoke.mutate(d.id, { onSuccess: () => toast('Tablet removed.') })}>
                    Revoke
                  </Button>
                }
              />
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------------------

function Payroll({ store }: { store: Store }) {
  const lastMonday = addDays(mondayOf(localToday()), -7)
  const [from, setFrom] = useState(lastMonday)
  const [to, setTo] = useState(addDays(lastMonday, 5))
  const [format, setFormat] = useState('generic-csv')
  const formats = useApi<{ id: string; label: string }[]>('/payroll/formats')
  const valid = !!from && !!to && to >= from
  const summary = useApi<{ week: string; approved: number; pending: number }[]>(valid ? `/payroll/summary?storeId=${store.id}&from=${from}&to=${to}` : null)
  const pending = summary.data?.reduce((a, w) => a + w.pending, 0) ?? 0
  return (
    <Panel title="Export approved hours">
      <p className="mb-4 max-w-xl text-[13.5px] text-muted">
        Only approved timesheets are exported. Approve each week on the Timesheets page first. The payroll provider and its file format are still to be decided, so this exports a generic CSV for now.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="From">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Format">
          <Select value={format} onChange={(e) => setFormat(e.target.value)}>
            {(formats.data ?? [{ id: 'generic-csv', label: 'Generic CSV' }]).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {summary.data && (
        <div className="mt-4 flex flex-col gap-1.5">
          <Eyebrow>Weeks in range</Eyebrow>
          {summary.data.map((w) => (
            <div key={w.week} className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="w-40 tabular-nums">{fmtWeek(w.week)}</span>
              <Pill status="success">{w.approved} approved</Pill>
              {w.pending > 0 && <Pill status="pending">{w.pending} not approved</Pill>}
            </div>
          ))}
        </div>
      )}
      {pending > 0 && <p className="mt-3 text-[12.5px] text-muted">{pending} timesheets with hours aren't approved and won't be in the file.</p>}
      <div className="mt-4">
        <Button variant="primary" icon="download" disabled={!valid} onClick={() => downloadUrl(`/api/payroll/export?storeId=${store.id}&from=${from}&to=${to}&format=${format}`)}>
          Download CSV
        </Button>
      </div>
    </Panel>
  )
}

// ---------------------------------------------------------------------------

interface ImportPreview {
  columns: Record<string, string>
  rows: { line: number; firstName?: string; lastName?: string; phone: string | null; role: Role; wageCents: number | null; hireDate: string | null; problems: string[] }[]
  ready: number
}

function ImportTeam({ store }: { store: Store }) {
  const [csv, setCsv] = useState('')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const check = useAction(() => api<ImportPreview>('/import/team', { body: { storeId: store.id, csv } }))
  const commit = useAction(() => api<{ imported: number; skipped: number }>('/import/team', { body: { storeId: store.id, csv, commit: true } }))
  const onFile = async (f: File | undefined) => {
    if (!f) return
    setCsv(await f.text())
    setPreview(null)
  }
  return (
    <div className="flex flex-col gap-4">
      <Panel title={`Import team into ${store.name}`}>
        <p className="mb-4 max-w-2xl text-[13.5px] text-muted">
          Paste a When I Work employee export or upload the CSV. The real export format isn't confirmed yet, so column names are matched loosely: First Name, Last Name (or Name), Phone, Role, Wage, Hire Date. People whose phone is already in Crew are skipped.
        </p>
        <div className="flex flex-col gap-3">
          <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => onFile(e.target.files?.[0])} className="text-[13px] text-muted file:mr-3 file:h-8 file:cursor-pointer file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:text-[13px] file:font-semibold file:text-ink" />
          <Textarea
            rows={6}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value)
              setPreview(null)
            }}
            placeholder={'First Name,Last Name,Phone,Role,Wage,Hire Date\nJordan,Lee,(870) 555-0199,Barista,12.50,2026-03-01'}
            className="font-mono text-[12.5px]"
          />
          <div className="flex gap-2">
            <Button icon="file" disabled={!csv.trim()} loading={check.isPending} onClick={() => check.mutate(undefined, { onSuccess: setPreview })}>
              Preview
            </Button>
            {preview && preview.ready > 0 && (
              <Button
                variant="primary"
                icon="upload"
                loading={commit.isPending}
                onClick={() =>
                  commit.mutate(undefined, {
                    onSuccess: (r) => {
                      toast(`Imported ${r.imported} people${r.skipped ? `, skipped ${r.skipped}` : ''}.`)
                      setPreview(null)
                      setCsv('')
                    },
                  })
                }
              >
                Import {preview.ready} {preview.ready === 1 ? 'person' : 'people'}
              </Button>
            )}
          </div>
          <ErrorNote error={check.error ?? commit.error} />
        </div>
      </Panel>
      {preview && (
        <Panel title="Preview" pad={false}>
          <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-3">
            {Object.entries(preview.columns).map(([field, col]) => (
              <Pill key={field} status="info" dot={false}>
                {field} ← “{col}”
              </Pill>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wide text-faint">
                  <th className="px-4 py-2 font-medium">Line</th>
                  <th className="px-2 py-2 font-medium">Name</th>
                  <th className="px-2 py-2 font-medium">Phone</th>
                  <th className="px-2 py-2 font-medium">Role</th>
                  <th className="px-2 py-2 font-medium">Wage</th>
                  <th className="px-2 py-2 font-medium">Hired</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 tabular-nums text-faint">{r.line}</td>
                    <td className="px-2 py-2">
                      {r.firstName} {r.lastName}
                    </td>
                    <td className="px-2 py-2 tabular-nums">{r.phone ? fmtPhone(r.phone) : '—'}</td>
                    <td className="px-2 py-2">{ROLE_LABEL[r.role]}</td>
                    <td className="px-2 py-2 tabular-nums">{fmtMoney(r.wageCents)}</td>
                    <td className="px-2 py-2 tabular-nums">{r.hireDate ? fmtDate(r.hireDate) : 'today'}</td>
                    <td className="px-4 py-2">
                      {r.problems.length ? (
                        <div className="flex flex-wrap gap-1">
                          {r.problems.map((p) => (
                            <Pill key={p} status="warning">
                              {p}
                            </Pill>
                          ))}
                        </div>
                      ) : (
                        <Pill status="success">Ready</Pill>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

const TBD = (
  <Pill status="pending" dot={false}>
    Placeholder — to confirm
  </Pill>
)

function NumField({ label, value, onChange, disabled, hint, unit, nullable, tbd }: { label: string; value: number | null; onChange: (v: number | null) => void; disabled: boolean; hint?: ReactNode; unit?: string; nullable?: boolean; tbd?: boolean }) {
  return (
    <Field
      label={
        (
          <span className="flex flex-wrap items-center gap-2">
            {label}
            {tbd && TBD}
          </span>
        ) as unknown as string
      }
      hint={hint}
    >
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={0}
          step="any"
          value={value ?? ''}
          placeholder={nullable ? 'No limit' : undefined}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? (nullable ? null : 0) : Number(e.target.value))}
          className="w-32"
        />
        {unit && <span className="text-[13px] text-muted">{unit}</span>}
      </div>
    </Field>
  )
}

function Rules({ editable }: { editable: boolean }) {
  const q = useApi<{ settings: Settings }>('/admin/settings')
  const [s, setS] = useState<Settings | null>(null)
  useEffect(() => {
    if (q.data) setS(structuredClone(q.data.settings))
  }, [q.data])
  const save = useAction(() => api('/admin/settings', { method: 'PUT', body: s }))
  if (!s) return <Loading />
  const set = <K extends keyof Settings>(k: K, patch: Partial<Settings[K]>) => setS({ ...s, [k]: { ...s[k], ...patch } })
  const hrs = (m: number | null) => (m == null ? null : Math.round((m / 60) * 100) / 100)
  const mins = (h: number | null) => (h == null ? null : Math.round(h * 60))
  const ro = !editable
  return (
    <div className="flex flex-col gap-4">
      {ro && <p className="text-[13px] text-muted">Only admins can change these rules.</p>}
      <Panel title="Reviews & raises">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <NumField tbd label="Trainee review after" unit="days" value={s.reviews.traineeReviewDays} onChange={(v) => set('reviews', { traineeReviewDays: v ?? 0 })} disabled={ro} />
          <NumField tbd label="Trainee raise check after" unit="days" value={s.reviews.traineeRaiseDays} onChange={(v) => set('reviews', { traineeRaiseDays: v ?? 0 })} disabled={ro} />
          <NumField tbd label="Review every" unit="days" value={s.reviews.reviewDays} onChange={(v) => set('reviews', { reviewDays: v ?? 0 })} disabled={ro} />
          <NumField tbd label="Raise check after (same role and wage)" unit="days" value={s.reviews.raiseDays} onChange={(v) => set('reviews', { raiseDays: v ?? 0 })} disabled={ro} />
          <NumField label="Show as due" unit="days ahead" value={s.reviews.dueSoonDays} onChange={(v) => set('reviews', { dueSoonDays: v ?? 0 })} disabled={ro} />
        </div>
      </Panel>
      <Panel title="Scheduling">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <NumField label="Build ahead" unit="weeks" value={s.scheduling.weeksAhead} onChange={(v) => set('scheduling', { weeksAhead: v ?? 0 })} disabled={ro} />
          <NumField label="Longest shift" unit="hours" value={hrs(s.scheduling.maxShiftMinutes)} onChange={(v) => set('scheduling', { maxShiftMinutes: mins(v) ?? 0 })} disabled={ro} />
          <NumField tbd label="Overtime after" unit="hours / week" value={hrs(s.scheduling.weeklyOvertimeMinutes)} onChange={(v) => set('scheduling', { weeklyOvertimeMinutes: mins(v) ?? 0 })} disabled={ro} />
          <NumField tbd nullable label="Earliest start before opening" unit="minutes" hint="Blank = no limit" value={s.scheduling.minutesBeforeOpen} onChange={(v) => set('scheduling', { minutesBeforeOpen: v })} disabled={ro} />
          <NumField tbd nullable label="Latest end after closing" unit="minutes" hint="Blank = no limit" value={s.scheduling.minutesAfterClose} onChange={(v) => set('scheduling', { minutesAfterClose: v })} disabled={ro} />
          <NumField label="Each week due" unit="days before it starts" hint={`${standardText(s.scheduling)} 9 = the Saturday before last.`} value={s.scheduling.publishDaysBefore} onChange={(v) => set('scheduling', { publishDaysBefore: Math.max(1, v ?? 9) })} disabled={ro} />
          <NumField label="Due at" unit="o'clock (0–23, store time)" value={Math.floor(s.scheduling.publishDeadlineMinutes / 60)} onChange={(v) => set('scheduling', { publishDeadlineMinutes: Math.min(23, Math.max(0, v ?? 19)) * 60 })} disabled={ro} />
        </div>
      </Panel>
      <Panel title="Time clock">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox checked={s.breaks.defaultPaid} onChange={(v) => !ro && set('breaks', { defaultPaid: v })} label="Breaks are paid by default" />
            {TBD}
          </div>
          <NumField label="Flag a missed clock-out after" unit="hours on the clock" value={hrs(s.timeclock.missedPunchAfterMinutes)} onChange={(v) => set('timeclock', { missedPunchAfterMinutes: mins(v) ?? 0 })} disabled={ro} />
        </div>
      </Panel>
      <Panel title="Approvals & permissions">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox checked={s.approvals.regionalChangesNeedAdmin} onChange={(v) => !ro && set('approvals', { regionalChangesNeedAdmin: v })} label="Regional managers' wage and role changes need an admin's approval" />
            {TBD}
          </div>
          <Checkbox checked={s.permissions.crewSeeReportCards} onChange={(v) => !ro && set('permissions', { crewSeeReportCards: v })} label="Crew can see their own report cards" />
        </div>
      </Panel>
      {editable && (
        <div className="flex items-center gap-3">
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => toast('Rules saved.') })}>
            Save rules
          </Button>
          <ErrorNote error={save.error} />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

type AdminStore = Store & { regionals: { id: number; name: string }[] }

function Stores() {
  const q = useApi<AdminStore[]>('/admin/stores')
  const [editing, setEditing] = useState<AdminStore | null>(null)
  if (q.isLoading || !q.data) return <Loading />
  return (
    <>
      <div className="flex flex-col gap-2">
        {q.data.map((s) => (
          <Row
            key={s.id}
            title={s.name}
            meta={
              <span className="text-muted">Hours are set under Hours &amp; events</span>
            }
            actions={
              <Button size="sm" onClick={() => setEditing(s)}>
                Edit
              </Button>
            }
          >
            <div className="truncate text-[12.5px] text-muted">
              {s.address}
              {s.phone ? ` · ${s.phone}` : ''} · Regional: {s.regionals.length ? s.regionals.map((r) => r.name).join(', ') : 'not assigned'}
            </div>
          </Row>
        ))}
      </div>
      {editing && <StoreModal store={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function StoreModal({ store, onClose }: { store: AdminStore; onClose: () => void }) {
  const [f, setF] = useState({
    name: store.name,
    address: store.address,
    phone: store.phone ?? '',
  })
  const save = useAction(() =>
    api(`/admin/stores/${store.id}`, {
      method: 'PATCH',
      body: {
        name: f.name,
        address: f.address,
        phone: f.phone,
      },
    }),
  )
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${store.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (onClose(), toast('Store saved.')) })}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <Input value={f.name} onChange={up('name')} />
        </Field>
        <Field label="Address">
          <Input value={f.address} onChange={up('address')} />
        </Field>
        <Field label="Phone">
          <Input value={f.phone} onChange={up('phone')} />
        </Field>
        <p className="text-[12px] text-muted">Store hours, holidays and special hours are set under Hours &amp; events.</p>
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------

interface AuditRow {
  id: number
  actorName: string
  subjectName: string | null
  action: string
  entity: string
  entityId: string | null
  before: unknown
  after: unknown
  reason: string | null
  at: number
}

const TZ = 'America/Chicago'

function Audit({ storeId }: { storeId: number | null }) {
  const q = useApi<AuditRow[]>(storeId ? `/admin/audit?storeId=${storeId}` : '/admin/audit')
  const [open, setOpen] = useState<number | null>(null)
  if (q.isLoading) return <Loading />
  if (!q.data?.length) return <Empty title="Nothing logged yet" icon="file" />
  return (
    <div className="flex flex-col gap-1.5">
      {q.data.map((r) => {
        const isOpen = open === r.id
        return (
          <div key={r.id} className="overflow-hidden rounded-xl border border-line bg-surface">
            <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} className="flex w-full cursor-pointer items-start gap-3 px-3.5 py-2.5 text-left hover:bg-hover">
              <span className={cx('mt-0.5 text-faint transition-transform duration-200', isOpen && 'rotate-90')}>
                <Icon name="chevronRight" className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px]">
                  <span className="font-medium">{r.actorName}</span> {r.action.replace(/_/g, ' ')} {r.entity.replace(/_/g, ' ')}
                  {r.subjectName ? ` · ${r.subjectName}` : r.entityId ? ` #${r.entityId}` : ''}
                </span>
                {r.reason && <span className="block truncate text-[12.5px] text-muted">Reason: {r.reason}</span>}
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-faint">
                {fmtDate(utcToZoned(r.at, TZ).date)} {fmtTimeIn(r.at, TZ)}
              </span>
            </button>
            {isOpen && (
              <div className="animate-fade-in grid gap-2 border-t border-line p-3 sm:grid-cols-2">
                {(['before', 'after'] as const).map((k) => (
                  <div key={k}>
                    <Eyebrow className="mb-1">{k}</Eyebrow>
                    <pre className="max-h-64 overflow-auto rounded-lg bg-sunken p-2.5 text-[11.5px] leading-relaxed">{r[k] == null ? '—' : JSON.stringify(r[k], null, 2)}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------

function TextLog() {
  const { me } = useApp()
  const q = useApi<{ id: number; name: string; phone: string; kind: string; body: string; status: 'sent' | 'logged' | 'failed'; error: string | null; createdAt: number }[]>('/admin/notifications')
  return (
    <div className="flex flex-col gap-3">
      {me.authMode === 'demo' && <p className="text-[13px] text-muted">Demo mode: no texts are sent. Each message Crew would have texted is logged here instead.</p>}
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <Empty title="No texts yet" icon="send" />
      ) : (
        <div className="flex flex-col gap-1.5">
          {q.data.map((n) => (
            <Row
              key={n.id}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {n.name}
                  {n.status === 'sent' ? <Pill status="success">Sent</Pill> : n.status === 'logged' ? <Pill status="neutral">Logged (demo)</Pill> : <Pill status="warning">Failed</Pill>}
                </span>
              }
              meta={`${fmtPhone(n.phone)} · ${n.kind.replace(/_/g, ' ')} · ${fmtDate(utcToZoned(n.createdAt, TZ).date)} ${fmtTimeIn(n.createdAt, TZ)}`}
            >
              <div className="text-[13px] text-ink">{n.body}</div>
              {n.error && <div className="text-[12px] text-muted">{n.error}</div>}
            </Row>
          ))}
        </div>
      )}
    </div>
  )
}
