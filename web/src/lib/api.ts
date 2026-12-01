import { QueryClient, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type { Access, Position, PunchType, Role, Settings } from '../../../shared/constants'
import type { AutoConfig, Availability, Preferences } from '../../../shared/autoschedule'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`)
  }
  return res.json() as Promise<T>
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, staleTime: 15_000, refetchOnWindowFocus: true },
  },
})

export function useApi<T>(path: string | null, opts: Partial<UseQueryOptions<T>> = {}) {
  return useQuery<T>({ queryKey: [path], queryFn: () => api<T>(path!), enabled: path != null, ...opts })
}

/** Mutation that refreshes every cached query afterwards (simple and always correct at this scale). */
export function useAction<V = void, T = unknown>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient()
  return useMutation<T, ApiError, V>({ mutationFn: fn, onSuccess: () => qc.invalidateQueries() })
}

// ---- Response types ----

export interface Store {
  id: number
  name: string
  address: string
  phone: string | null
  timezone: string
  weekdayOpen: number
  weekdayClose: number
  saturdayOpen: number
  saturdayClose: number
}

export interface Me {
  user: { id: number; access: Access; storeId: number | null; regionalStoreIds: number[]; firstName: string; lastName: string; phone: string; role: Role | null; hasPin: boolean; preferences: StoredPreferences | null; availability: Availability | null }
  managedStores: Store[]
  homeStore: Store | null
  canSeeReportCards: boolean
  authMode: 'demo' | 'twilio'
}

export interface Segment {
  position: Position
  minutes: number
}

export interface Shift {
  id: number
  storeId: number
  userId: number
  date: string
  startMin: number
  endMin: number
  startsAt: number
  endsAt: number
  segments: Segment[]
  note: string | null
  source?: 'manual' | 'auto'
}

export interface SchedulePayload {
  store: Store
  week: string
  days: string[]
  today: string
  status: 'draft' | 'published'
  publishedAt: number | null
  editedSincePublish: boolean
  editable: boolean
  lastWeek: string
  overtimeMinutes: number
  maxShiftMinutes: number
  people: { id: number; name: string; firstName: string; role: Role | null; availability: Availability | null; preferences: StoredPreferences | null }[]
  shifts: Shift[]
  /** The store's shifts in the weeks around this one (for rule warnings). */
  context: { userId: number; date: string; startMin: number; endMin: number; segments: Segment[] }[]
  auto: AutoConfig
  timeOff: { id: number; userId: number; startDate: string; endDate: string; status: 'approved' | 'pending'; type: string }[]
}

export interface Person {
  id: number
  firstName: string
  lastName: string
  name: string
  phone: string
  access: Access
  role: Role | null
  storeId: number | null
  hireDate: string | null
  lastReviewDate: string | null
  lastRaiseDate: string | null
  wageCents: number | null
  hasPin: boolean
  active: boolean
  availability: Availability | null
  preferences: StoredPreferences | null
  nextReview?: string | null
  nextRaise?: string | null
  reviewDue?: 'overdue' | 'due' | null
  raiseDue?: 'overdue' | 'due' | null
  regionalStoreIds: number[]
}

export interface TimeOffRequest {
  id: number
  userId: number
  storeId: number
  startDate: string
  endDate: string
  type: 'paid' | 'unpaid'
  note: string | null
  status: 'pending' | 'approved' | 'denied' | 'cancelled'
  createdAt: number
  decidedAt: number | null
  decisionNote: string | null
  name?: string
  createdByName?: string | null
  decidedByName?: string | null
  conflicts?: Shift[]
}

export interface Session {
  date: string
  clockIn: number
  clockOut: number | null
  breaks: { start: number; end: number | null; paid: boolean }[]
  workedMinutes: number
  unpaidBreakMinutes: number
  paidBreakMinutes: number
  open: boolean
  issues: string[]
  missed: boolean
}

export interface TimesheetRow {
  userId: number
  name: string
  role: Role | null
  scheduledMinutes: number
  workedMinutes: number
  overtimeMinutes: number
  byDay: { date: string; scheduledMinutes: number; workedMinutes: number }[]
  sessions: Session[]
  orphanPunches: number
  needsFix: boolean
  approved: { at: number; minutes: number } | null
}

export interface MissedPunch {
  userId: number
  name: string
  date: string
  clockIn: number | null
  problem: string
}

export interface Punch {
  id: number
  type: PunchType
  at: number
  date: string
  minutes: number
  breakPaid: boolean | null
  source: 'kiosk' | 'manager'
}

export interface RaiseRequest {
  id: number
  userId: number
  storeId: number
  requestedBy: number
  fromRole: Role | null
  toRole: Role | null
  fromWageCents: number | null
  toWageCents: number | null
  note: string
  status: 'pending' | 'awaiting_admin' | 'approved' | 'denied'
  decisionNote: string | null
  createdAt: number
  decidedAt: number | null
  name: string
  storeName?: string
  hireDate?: string
  requestedByName?: string
  decidedByName?: string | null
  canDecide?: boolean
}

export interface FollowUp {
  id: number
  userId: number
  storeId: number
  note: string
  dueDate: string
  doneAt: number | null
  name: string
  due?: boolean
}

export type { Settings }

export type { AutoConfig, Availability, Preferences }
export type StoredPreferences = Preferences & { updatedAt?: number; updatedBy?: string | null }

export interface AutoGenerateResult {
  mode: 'replace' | 'fill'
  created: number[]
  removed: { userId: number; date: string; startMin: number; endMin: number; segments: Segment[]; note: string | null; source?: string }[]
  rejected: string[]
  report: {
    shiftCount: number
    totalMinutes: number
    wageCents: number
    unfilled: { date: string; startMin: number; endMin: number; position: Position; lead: boolean; why: string }[]
    why: { samePos: number; sat: number; leaders: number }
    leaders: { userId: number; firstName: string; role: Role | null; missing: Position[]; swaps: number; floaterShifts: number }[]
    prefStats: { n: number; like: number; avoid: number; timeN: number; timeOk: number; timeBad: number }
    underTarget: { name: string; minutes: number; target: number }[]
    config: AutoConfig
  }
}
