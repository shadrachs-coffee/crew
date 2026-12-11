import { QueryClient, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type { Access, PunchType, Role, Settings, ShiftPosition } from '../../../shared/constants'
import type { ShopLayout } from '../../../shared/shopLayout'
import type { Availability, Preferences } from '../../../shared/availability'
import type { DayHours, HoursLimits } from '../../../shared/calendar'
import type { Promo } from '../../../shared/promos'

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
  kind?: 'store' | 'hq'
  layout?: ShopLayout | null
}

export interface Me {
  user: { id: number; access: Access; storeId: number | null; regionalStoreIds: number[]; firstName: string; lastName: string; phone: string; role: Role | null; hasPin: boolean }
  managedStores: Store[]
  homeStore: Store | null
  hq: { member: boolean; approver: boolean; canSeeTimesheets: boolean }
  canSeeReportCards: boolean
  adminTime: boolean
  authMode: 'demo' | 'twilio'
}

export interface Segment {
  position: ShiftPosition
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
  /** The positions this shop schedules (its shop layout), in display order. */
  positions: ShiftPosition[]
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
  people: { id: number; name: string; firstName: string; role: Role | null }[]
  shifts: Shift[]
  timeOff: { id: number; userId: number; startDate: string; endDate: string; status: 'approved' | 'pending'; type: string }[]
  availability: Record<number, (Availability & { setAt: string }) | null>
  preferences: Record<number, Preferences>
  pendingUserIds: number[]
  dayHours: Record<string, DayHours>
  promos: Promo[]
  hoursLimits: HoursLimits
  unreadAlerts: number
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
  kind: import('../../../shared/followups').FollowUpKind
  auto?: boolean
  outcome?: string | null
}

export type { Settings }
