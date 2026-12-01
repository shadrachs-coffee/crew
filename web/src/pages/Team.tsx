import { useState } from 'react'
import { ACCESS, ACCESS_LABEL, ROLE_LABEL, ROLES, type Access, type Role } from '../../../shared/constants'
import { fmtDate, fmtMoney, fmtPhone } from '../../../shared/dates'
import { canRecommendRaise, percentChange } from '../../../shared/rules'
import { useApp } from '../App'
import { api, useAction, useApi, type FollowUp, type Person, type RaiseRequest } from '../lib/api'
import { localToday } from '../lib/util'
import { AvailabilityForm, PreferencesForm, prefSummary } from '../ui/Planning'
import { Button, Checkbox, Empty, ErrorNote, Eyebrow, Field, Input, Loading, Modal, PageHeader, Pill, Row, Segmented, Select, Textarea, toast, type Status } from '../ui/kit'

const dollarsToCents = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 100))
const centsToDollars = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2))

function DuePill({ label, state, date }: { label: string; state?: 'overdue' | 'due' | null; date?: string | null }) {
  if (!state || !date) return null
  return <Pill status={state === 'overdue' ? 'warning' : 'pending'}>{`${label} ${state === 'overdue' ? 'overdue' : 'due'} ${fmtDate(date)}`}</Pill>
}

const RAISE_STATUS: Record<RaiseRequest['status'], [Status, string]> = {
  pending: ['pending', 'Waiting on regional'],
  awaiting_admin: ['info', 'Waiting on admin'],
  approved: ['success', 'Approved'],
  denied: ['inert', 'Denied'],
}

export function TeamPage() {
  const { store, me } = useApp()
  const isAdmin = me.user.access === 'admin'
  const [tab, setTab] = useState<'team' | 'follow' | 'raises'>('team')
  const [scope, setScope] = useState<'store' | 'admins'>('store')
  const [showFormer, setShowFormer] = useState(false)
  const [selected, setSelected] = useState<Person | null>(null)
  const [adding, setAdding] = useState(false)

  const teamPath = !store ? null : scope === 'admins' ? '/team?storeId=admins' : `/team?storeId=${store.id}${showFormer ? '&inactive=1' : ''}`
  const team = useApi<Person[]>(teamPath)
  if (!store) return null
  const people = team.data ?? []
  const reviewsDue = people.filter((p) => p.reviewDue).length
  const raisesDue = people.filter((p) => p.raiseDue).length

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Team"
        subtitle={scope === 'admins' ? 'Admins and regional managers' : `${store.name} · ${people.filter((p) => p.active).length} people · ${reviewsDue} reviews due · ${raisesDue} raises due`}
        actions={
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
            Add team member
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'team', label: 'Team' },
            { value: 'follow', label: 'Follow-ups' },
            { value: 'raises', label: 'Raise requests' },
          ]}
        />
        {tab === 'team' && isAdmin && (
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: 'store', label: 'Store team' },
              { value: 'admins', label: 'Admins & regionals' },
            ]}
          />
        )}
        {tab === 'team' && scope === 'store' && <Checkbox checked={showFormer} onChange={setShowFormer} label="Show former" />}
      </div>

      {tab === 'team' &&
        (team.isLoading ? (
          <Loading />
        ) : people.length === 0 ? (
          <Empty title="No one here yet" icon="users">
            Add your first team member.
          </Empty>
        ) : (
          <div className="flex flex-col gap-2">
            {people.map((p) => (
              <Row
                key={p.id}
                onClick={() => setSelected(p)}
                attention={!!(p.reviewDue === 'overdue' || p.raiseDue === 'overdue')}
                title={
                  <span className={p.active ? '' : 'text-faint'}>
                    {p.name}
                    {!p.active && ' (former)'}
                  </span>
                }
                meta={[p.role ? ROLE_LABEL[p.role] : ACCESS_LABEL[p.access], p.hireDate ? `Hired ${fmtDate(p.hireDate)}` : null, p.wageCents != null ? `${fmtMoney(p.wageCents)}/hr` : null].filter(Boolean).join(' · ')}
              >
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <DuePill label="Review" state={p.reviewDue} date={p.nextReview} />
                  <DuePill label="Raise" state={p.raiseDue} date={p.nextRaise} />
                  {p.storeId != null && !p.hasPin && <Pill status="neutral">No PIN</Pill>}
                </div>
              </Row>
            ))}
          </div>
        ))}

      {tab === 'follow' && <FollowUps storeId={store.id} people={people} />}
      {tab === 'raises' && <StoreRaises storeId={store.id} />}

      {selected && <PersonModal person={selected} onClose={() => setSelected(null)} />}
      {adding && <AddPersonModal onClose={() => setAdding(false)} />}
    </div>
  )
}

// ---------------------------------------------------------------------------

function FollowUps({ storeId, people }: { storeId: number; people: Person[] }) {
  const q = useApi<FollowUp[]>(`/follow-ups?storeId=${storeId}`)
  const [userId, setUserId] = useState<number | ''>('')
  const [note, setNote] = useState('')
  const [dueDate, setDueDate] = useState(localToday())
  const add = useAction(() => api('/follow-ups', { body: { userId, note, dueDate } }))
  const done = useAction((id: number) => api(`/follow-ups/${id}/done`, { method: 'POST' }))
  const today = localToday()
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <div className="flex flex-col gap-2">
        {q.isLoading ? (
          <Loading />
        ) : !q.data?.length ? (
          <Empty title="No open follow-ups" />
        ) : (
          q.data.map((f) => (
            <Row
              key={f.id}
              attention={f.dueDate < today}
              title={f.name}
              meta={`${f.note} · due ${fmtDate(f.dueDate)}`}
              actions={
                <Button size="sm" icon="check" onClick={() => done.mutate(f.id, { onSuccess: () => toast('Follow-up done.') })}>
                  Done
                </Button>
              }
            />
          ))
        )}
      </div>
      <div className="flex h-fit flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <Eyebrow>New follow-up</Eyebrow>
        <Field label="Team member">
          <Select value={userId} onChange={(e) => setUserId(Number(e.target.value) || '')}>
            <option value="">Choose…</option>
            {people.filter((p) => p.active).map((p) => (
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
        <Button
          variant="primary"
          disabled={!userId || !note.trim()}
          loading={add.isPending}
          onClick={() => add.mutate(undefined, { onSuccess: () => (setNote(''), toast('Follow-up added.')) })}
        >
          Add follow-up
        </Button>
      </div>
    </div>
  )
}

function StoreRaises({ storeId }: { storeId: number }) {
  const q = useApi<RaiseRequest[]>('/raises')
  const rows = (q.data ?? []).filter((r) => r.storeId === storeId)
  if (q.isLoading) return <Loading />
  if (!rows.length) return <Empty title="No raise or promotion requests" icon="trending" />
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => {
        const [st, label] = RAISE_STATUS[r.status]
        const pct = percentChange(r.fromWageCents, r.toWageCents)
        return (
          <Row key={r.id} title={r.name} meta={changeSummary(r, pct)}>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Pill status={st}>{label}</Pill>
              <span className="text-[12px] text-faint">by {r.requestedByName}</span>
            </div>
            <div className="mt-1 text-[12.5px] text-muted">“{r.note}”</div>
            {r.decisionNote && (
              <div className="mt-1 text-[12.5px]">
                <span className="text-faint">{r.decidedByName ?? 'Decision'}: </span>
                {r.decisionNote}
              </div>
            )}
          </Row>
        )
      })}
    </div>
  )
}

export function changeSummary(r: Pick<RaiseRequest, 'fromRole' | 'toRole' | 'fromWageCents' | 'toWageCents'>, pct: number | null) {
  const parts: string[] = []
  if (r.toRole !== r.fromRole) parts.push(`${r.fromRole ? ROLE_LABEL[r.fromRole] : '—'} → ${r.toRole ? ROLE_LABEL[r.toRole] : '—'}`)
  if (r.toWageCents !== r.fromWageCents) parts.push(`${fmtMoney(r.fromWageCents)} → ${fmtMoney(r.toWageCents)}${pct != null ? ` (${pct > 0 ? '+' : ''}${pct}%)` : ''}`)
  return parts.join(' · ') || 'No change'
}

// ---------------------------------------------------------------------------

function PersonModal({ person: p, onClose }: { person: Person; onClose: () => void }) {
  const { me } = useApp()
  const canEditPay = me.user.access === 'admin' || me.user.access === 'regional'
  const isAdmin = me.user.access === 'admin'

  const [firstName, setFirst] = useState(p.firstName)
  const [lastName, setLast] = useState(p.lastName)
  const [phone, setPhone] = useState(fmtPhone(p.phone))
  const [hireDate, setHire] = useState(p.hireDate ?? '')
  const [role, setRole] = useState<Role | ''>(p.role ?? '')
  const [wage, setWage] = useState(centsToDollars(p.wageCents))
  const [reason, setReason] = useState('')
  const [access, setAccess] = useState<Access>(p.access)
  const [regional, setRegional] = useState<number[]>(p.regionalStoreIds ?? [])
  const [pinInput, setPinInput] = useState('')
  const [newPin, setNewPin] = useState<string | null>(null)

  const save = useAction(() => {
    const b: Record<string, unknown> = { firstName, lastName, phone }
    if (hireDate) b.hireDate = hireDate
    if (canEditPay) {
      const newRole = role || null
      const newWage = dollarsToCents(wage)
      if (newRole !== p.role) b.role = newRole
      if (newWage !== p.wageCents) b.wageCents = newWage
      if (reason.trim()) b.reason = reason.trim()
    }
    if (isAdmin && access !== p.access) b.access = access
    if (isAdmin && access === 'regional') b.regionalStoreIds = regional
    return api<{ awaitingAdmin?: boolean }>(`/team/${p.id}`, { method: 'PATCH', body: b })
  })
  const review = useAction(() => api(`/team/${p.id}/review`, { body: {} }))
  const pin = useAction(() => api<{ pin: string }>(`/team/${p.id}/pin`, { body: pinInput ? { pin: pinInput } : {} }))
  const setActive = useAction((active: boolean) => api(`/team/${p.id}`, { method: 'PATCH', body: { active } }))
  const saveAvail = useAction((availability: unknown) => api(`/team/${p.id}/availability`, { method: 'PUT', body: { availability } }))
  const savePrefs = useAction((preferences: unknown) => api(`/team/${p.id}/preferences`, { method: 'PUT', body: { preferences } }))

  // Recommendation (store managers)
  const recommendBlock = canRecommendRaise(me.user, p)
  const [recRole, setRecRole] = useState<Role | ''>(p.role ?? '')
  const [recWage, setRecWage] = useState(centsToDollars(p.wageCents))
  const [recNote, setRecNote] = useState('')
  const recommend = useAction(() => api('/raises', { body: { userId: p.id, toRole: recRole || null, toWageCents: dollarsToCents(recWage), note: recNote } }))
  const recPct = percentChange(p.wageCents, dollarsToCents(recWage))
  const editPct = percentChange(p.wageCents, dollarsToCents(wage))
  const managerRoles = ROLES.filter((r) => r !== 'manager')

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={p.name}
      footer={
        <>
          {p.id !== me.user.id && (
            <Button className="mr-auto" loading={setActive.isPending} onClick={() => setActive.mutate(!p.active, { onSuccess: () => (toast(p.active ? 'Deactivated.' : 'Reactivated.'), onClose()) })}>
              {p.active ? 'Deactivate' : 'Reactivate'}
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: (r) => {
                  toast(r.awaitingAdmin ? 'Saved. Pay/role change sent to an admin for approval.' : 'Saved.')
                  onClose()
                },
              })
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap gap-1.5">
          <Pill status="neutral">{ACCESS_LABEL[p.access]}</Pill>
          {p.role && <Pill status="neutral">{ROLE_LABEL[p.role]}</Pill>}
          <DuePill label="Review" state={p.reviewDue} date={p.nextReview} />
          <DuePill label="Raise" state={p.raiseDue} date={p.nextRaise} />
        </div>

        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="First name">
            <Input value={firstName} onChange={(e) => setFirst(e.target.value)} />
          </Field>
          <Field label="Last name">
            <Input value={lastName} onChange={(e) => setLast(e.target.value)} />
          </Field>
          <Field label="Phone" hint="Used to sign in.">
            <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Hire date">
            <Input type="date" value={hireDate} onChange={(e) => setHire(e.target.value)} />
          </Field>
        </section>

        {canEditPay && (
          <section className="flex flex-col gap-3 border-t border-line pt-4">
            <Eyebrow>Role & wage</Eyebrow>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Role">
                <Select value={role} onChange={(e) => setRole(e.target.value as Role | '')}>
                  <option value="">None</option>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Hourly wage ($)" hint={editPct != null && editPct !== 0 ? `${editPct > 0 ? '+' : ''}${editPct}% from ${fmtMoney(p.wageCents)}` : undefined}>
                <Input type="number" min={0} step={0.05} value={wage} onChange={(e) => setWage(e.target.value)} />
              </Field>
            </div>
            <Field label="Reason (saved to the audit log)">
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual raise" />
            </Field>
          </section>
        )}

        {isAdmin && (
          <section className="flex flex-col gap-3 border-t border-line pt-4">
            <Eyebrow>Access (admins only)</Eyebrow>
            <Field label="Access level">
              <Select value={access} onChange={(e) => setAccess(e.target.value as Access)} disabled={p.id === me.user.id}>
                {ACCESS.map((a) => (
                  <option key={a} value={a}>
                    {ACCESS_LABEL[a]}
                  </option>
                ))}
              </Select>
            </Field>
            {access === 'regional' && (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {me.managedStores.map((s) => (
                  <Checkbox key={s.id} checked={regional.includes(s.id)} onChange={(v) => setRegional(v ? [...regional, s.id] : regional.filter((x) => x !== s.id))} label={s.name} />
                ))}
              </div>
            )}
          </section>
        )}

        {!canEditPay && p.storeId != null && (
          <section className="flex flex-col gap-3 border-t border-line pt-4">
            <Eyebrow>Recommend raise / promotion</Eyebrow>
            {recommendBlock ? (
              <p className="text-[13px] text-muted">{recommendBlock}</p>
            ) : (
              <>
                <p className="text-[12.5px] text-muted">Your regional manager reviews this with the employee’s report card before anything changes.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="New role">
                    <Select value={recRole} onChange={(e) => setRecRole(e.target.value as Role | '')}>
                      {managerRoles.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                          {r === p.role ? ' (current)' : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="New hourly wage ($)" hint={recPct != null && recPct !== 0 ? `${recPct > 0 ? '+' : ''}${recPct}% from ${fmtMoney(p.wageCents)}` : `Current ${fmtMoney(p.wageCents)}`}>
                    <Input type="number" min={0} step={0.05} value={recWage} onChange={(e) => setRecWage(e.target.value)} />
                  </Field>
                </div>
                <Field label="Why? (required)">
                  <Textarea rows={2} value={recNote} onChange={(e) => setRecNote(e.target.value)} />
                </Field>
                <ErrorNote error={recommend.error} />
                <div>
                  <Button
                    variant="primary"
                    icon="send"
                    disabled={!recNote.trim()}
                    loading={recommend.isPending}
                    onClick={() => recommend.mutate(undefined, { onSuccess: () => (toast('Sent to your regional manager.'), onClose()) })}
                  >
                    Send recommendation
                  </Button>
                </div>
              </>
            )}
          </section>
        )}

        <section className="flex flex-col gap-3 border-t border-line pt-4">
          <Eyebrow>Review & clock-in PIN</Eyebrow>
          <div className="flex flex-wrap items-end gap-2">
            <Button icon="check" loading={review.isPending} onClick={() => review.mutate(undefined, { onSuccess: () => toast('Review marked done today.') })}>
              Mark review done
            </Button>
            {p.storeId != null && (
              <>
                <Input className="w-32" inputMode="numeric" placeholder="New PIN (optional)" value={pinInput} onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                <Button loading={pin.isPending} onClick={() => pin.mutate(undefined, { onSuccess: (r) => (setNewPin(r.pin), setPinInput('')) })}>
                  {p.hasPin ? 'Reset PIN' : 'Set PIN'}
                </Button>
              </>
            )}
          </div>
          {newPin && (
            <div className="rounded-[10px] border border-dashed border-line-strong px-3 py-2 text-[13.5px]">
              Tell {p.firstName} their new PIN: <span className="text-[17px] font-semibold tabular-nums tracking-wider">{newPin}</span>
              <div className="text-[12px] text-muted">It won’t be shown again.</div>
            </div>
          )}
          <ErrorNote error={pin.error ?? review.error} />
        </section>

        {p.storeId != null && p.role != null && (
          <>
            <section className="flex flex-col gap-3 border-t border-line pt-4">
              <Eyebrow>Availability (used by auto-schedule)</Eyebrow>
              <AvailabilityForm value={p.availability} saving={saveAvail.isPending} error={saveAvail.error} onSave={(a) => saveAvail.mutate(a, { onSuccess: () => toast(a ? 'Availability saved.' : 'Availability cleared.') })} />
            </section>
            <section className="flex flex-col gap-3 border-t border-line pt-4">
              <Eyebrow>Position & shift preferences</Eyebrow>
              {p.preferences && <div className="text-[12.5px] text-muted">{prefSummary(p.preferences) || 'No favorites set.'}</div>}
              <PreferencesForm value={p.preferences} saving={savePrefs.isPending} error={savePrefs.error} onSave={(v) => savePrefs.mutate(v, { onSuccess: () => toast(`Preferences saved for ${p.firstName}.`) })} />
            </section>
          </>
        )}

        <ErrorNote error={save.error ?? setActive.error} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------

function AddPersonModal({ onClose }: { onClose: () => void }) {
  const { me, store } = useApp()
  const isAdmin = me.user.access === 'admin'
  const roles = me.user.access === 'manager' ? ROLES.filter((r) => ['trainee', 'barista', 'animal', 'shift_leader'].includes(r)) : ROLES
  const [firstName, setFirst] = useState('')
  const [lastName, setLast] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<Role>('trainee')
  const [access, setAccess] = useState<Access>('crew')
  const [storeId, setStoreId] = useState<number>(store?.id ?? me.managedStores[0]?.id)
  const [wage, setWage] = useState('')
  const [hireDate, setHire] = useState(localToday())
  const noStore = access === 'admin' || access === 'regional'
  const add = useAction(() =>
    api('/team', {
      body: {
        firstName,
        lastName,
        phone,
        role: noStore ? null : role,
        storeId: noStore ? null : storeId,
        wageCents: noStore ? null : dollarsToCents(wage),
        hireDate,
        access: isAdmin ? access : role === 'manager' ? 'manager' : 'crew',
      },
    }),
  )
  return (
    <Modal
      open
      onClose={onClose}
      title="Add team member"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={add.isPending} disabled={!firstName.trim() || !lastName.trim() || phone.replace(/\D/g, '').length < 10} onClick={() => add.mutate(undefined, { onSuccess: () => (toast(`${firstName} added. Set their PIN next.`), onClose()) })}>
            Add
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First name">
          <Input value={firstName} onChange={(e) => setFirst(e.target.value)} />
        </Field>
        <Field label="Last name">
          <Input value={lastName} onChange={(e) => setLast(e.target.value)} />
        </Field>
        <Field label="Phone" hint="They sign in with this number.">
          <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(870) 555-0123" />
        </Field>
        <Field label="Hire date">
          <Input type="date" value={hireDate} onChange={(e) => setHire(e.target.value)} />
        </Field>
        {isAdmin && (
          <Field label="Access level">
            <Select
              value={access}
              onChange={(e) => {
                const a = e.target.value as Access
                setAccess(a)
                if (a === 'manager') setRole('manager')
              }}
            >
              {ACCESS.map((a) => (
                <option key={a} value={a}>
                  {ACCESS_LABEL[a]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!noStore && (
          <>
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
            </Field>
            {me.managedStores.length > 1 && (
              <Field label="Store">
                <Select value={storeId} onChange={(e) => setStoreId(Number(e.target.value))}>
                  {me.managedStores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Starting wage ($/hr)">
              <Input type="number" min={0} step={0.05} value={wage} onChange={(e) => setWage(e.target.value)} />
            </Field>
          </>
        )}
      </div>
      <div className="mt-3">
        <ErrorNote error={add.error} />
      </div>
    </Modal>
  )
}
