import { sqliteTable, text, integer, real, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core'

// Conventions: timestamps are UTC epoch milliseconds; money is integer cents; durations are minutes.
// Calendar dates (business days, hire dates) are 'YYYY-MM-DD' strings in the store's local time zone.

export const stores = sqliteTable('stores', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  phone: text('phone'),
  timezone: text('timezone').notNull().default('America/Chicago'),
  // Customer opening hours as minutes from local midnight.
  weekdayOpen: integer('weekday_open').notNull(),
  weekdayClose: integer('weekday_close').notNull(),
  saturdayOpen: integer('saturday_open').notNull(),
  saturdayClose: integer('saturday_close').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  // 'hq' is Headquarters: no schedule, tablet or regional; its people clock in from their own devices.
  kind: text('kind', { enum: ['store', 'hq'] }).notNull().default('store'),
  // Shop layout (one or two drive-thru lanes, which other positions are used). Null = default. shared/shopLayout.ts
  layout: text('layout', { mode: 'json' }).$type<import('../../../shared/shopLayout').ShopLayout>(),
})

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    phone: text('phone').notNull(), // E.164, e.g. +18705551234
    access: text('access', { enum: ['admin', 'regional', 'manager', 'crew'] }).notNull().default('crew'),
    role: text('role', {
      enum: ['trainee', 'barista', 'animal', 'shift_leader', 'assistant_manager', 'manager'],
    }),
    storeId: integer('store_id').references(() => stores.id),
    wageCents: integer('wage_cents'),
    hireDate: text('hire_date'),
    lastReviewDate: text('last_review_date'),
    lastRaiseDate: text('last_raise_date'),
    // The day they started at their current role and wage (hire, last raise or last promotion): raise checks count from it.
    gradeSince: text('grade_since'),
    pinHash: text('pin_hash'),
    // Name as Touchpoint writes it ("First Last"), when it differs from the Crew name. Used to match timecards.
    touchpointName: text('touchpoint_name'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    // When someone is deactivated: their last day and why (turnover reporting, shared/managerStats.ts).
    leftDate: text('left_date'),
    leftReason: text('left_reason', { enum: ['quit', 'let_go', 'no_show', 'moved', 'school', 'other'] }),
    leftNote: text('left_note'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('users_phone_unique').on(t.phone),
    uniqueIndex('users_store_pin_unique').on(t.storeId, t.pinHash),
    index('users_store_idx').on(t.storeId),
  ],
)

export const regionalStores = sqliteTable(
  'regional_stores',
  {
    userId: integer('user_id').notNull().references(() => users.id),
    storeId: integer('store_id').notNull().references(() => stores.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.storeId] })],
)

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(), // SHA-256 of the cookie token
  userId: integer('user_id').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
})

// Only used when AUTH_MODE=demo (Twilio Verify stores its own codes).
export const loginCodes = sqliteTable('login_codes', {
  phone: text('phone').primaryKey(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: integer('expires_at').notNull(),
})

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(), // SHA-256 of the device cookie token
  storeId: integer('store_id').notNull().references(() => stores.id),
  name: text('name').notNull(),
  registeredBy: integer('registered_by').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
  revokedAt: integer('revoked_at'),
})

export const weeks = sqliteTable(
  'weeks',
  {
    storeId: integer('store_id').notNull().references(() => stores.id),
    weekStart: text('week_start').notNull(), // Monday, YYYY-MM-DD
    status: text('status', { enum: ['draft', 'published'] }).notNull().default('draft'),
    publishedAt: integer('published_at'),
    editedSincePublish: integer('edited_since_publish', { mode: 'boolean' }).notNull().default(false),
    // Publishing deadline tracking (docs/schedule-deadlines.md). Re-publishing doesn't change the first publish.
    firstPublishedAt: integer('first_published_at'),
    firstPublishedBy: integer('first_published_by').references(() => users.id),
    publishCount: integer('publish_count').notNull().default(0),
    editCount: integer('edit_count').notNull().default(0),
    buildMinutes: integer('build_minutes').notNull().default(0), // active editing time; gaps over 10 min don't count
    lastEditAt: integer('last_edit_at'),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.weekStart] })],
)

export const shifts = sqliteTable(
  'shifts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    storeId: integer('store_id').notNull().references(() => stores.id),
    userId: integer('user_id').notNull().references(() => users.id),
    date: text('date').notNull(), // local business date
    startsAt: integer('starts_at').notNull(), // UTC ms
    endsAt: integer('ends_at').notNull(), // UTC ms
    // Ordered list of { position, minutes }. One entry = a regular shift; more = hybrid.
    segments: text('segments', { mode: 'json' }).$type<{ position: string; minutes: number }[]>().notNull(),
    note: text('note'),
    // 'auto' when the auto-scheduler made it (shared/autoSchedule.ts); editing it by hand makes it 'manual'.
    source: text('source', { enum: ['manual', 'auto'] }).notNull().default('manual'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('shifts_store_date_idx').on(t.storeId, t.date), index('shifts_user_date_idx').on(t.userId, t.date)],
)

/** Auto-schedule switch and rules per store (docs/auto-schedule.md §4). Rules are JSON, filled from defaults (shared/autoSchedule.ts autoRules). */
export const autoScheduleSettings = sqliteTable('auto_schedule_settings', {
  storeId: integer('store_id').primaryKey().references(() => stores.id),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  rules: text('rules', { mode: 'json' }).$type<Record<string, unknown>>(),
  updatedBy: integer('updated_by').references(() => users.id),
  updatedAt: integer('updated_at'),
})

/** Each Generate: what it removed and made, so it can be undone, and its Draft ready summary. */
export const autoScheduleRuns = sqliteTable(
  'auto_schedule_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    storeId: integer('store_id').notNull().references(() => stores.id),
    weekStart: text('week_start').notNull(),
    mode: text('mode', { enum: ['replace', 'fill'] }).notNull(),
    rules: text('rules', { mode: 'json' }).notNull(),
    removed: text('removed', { mode: 'json' }).notNull().$type<unknown[]>(), // full shift rows replaced
    createdIds: text('created_ids', { mode: 'json' }).notNull().$type<number[]>(),
    summary: text('summary', { mode: 'json' }).notNull(),
    createdBy: integer('created_by').notNull().references(() => users.id),
    createdAt: integer('created_at').notNull(),
    undoneAt: integer('undone_at'),
    undoneBy: integer('undone_by').references(() => users.id),
  },
  (t) => [index('auto_runs_store_week_idx').on(t.storeId, t.weekStart)],
)

export const timeOff = sqliteTable(
  'time_off',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id),
    storeId: integer('store_id').notNull().references(() => stores.id),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    type: text('type', { enum: ['paid', 'unpaid'] }).notNull(),
    note: text('note'),
    status: text('status', { enum: ['pending', 'approved', 'denied', 'cancelled'] }).notNull().default('pending'),
    createdBy: integer('created_by').notNull().references(() => users.id),
    createdAt: integer('created_at').notNull(),
    decidedBy: integer('decided_by').references(() => users.id),
    decidedAt: integer('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [index('time_off_store_idx').on(t.storeId, t.status)],
)

export const punches = sqliteTable(
  'punches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id),
    storeId: integer('store_id').notNull().references(() => stores.id),
    type: text('type', { enum: ['clock_in', 'break_start', 'break_end', 'clock_out'] }).notNull(),
    at: integer('at').notNull(), // UTC ms
    breakPaid: integer('break_paid', { mode: 'boolean' }), // only on break_start
    // kiosk: store tablet. manager: a manager's fix. web: HQ person clocking in live. self_entry: HQ person adding time afterwards.
    // touchpoint: imported from a Touchpoint Timecard Audit Log (externalId = Touchpoint shift ID).
    source: text('source', { enum: ['kiosk', 'manager', 'web', 'self_entry', 'touchpoint'] }).notNull(),
    externalId: text('external_id'),
    deviceId: text('device_id'),
    // Approximate location of a live web punch (rounded to ~100 m), when the browser shared it.
    lat: real('lat'),
    lon: real('lon'),
    deletedAt: integer('deleted_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('punches_user_at_idx').on(t.userId, t.at), index('punches_store_at_idx').on(t.storeId, t.at)],
)

/** One free-text note per person per day (HQ day notes). */
export const dayNotes = sqliteTable(
  'day_notes',
  {
    userId: integer('user_id').notNull().references(() => users.id),
    date: text('date').notNull(),
    note: text('note').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
)

export const timesheetApprovals = sqliteTable(
  'timesheet_approvals',
  {
    userId: integer('user_id').notNull().references(() => users.id),
    storeId: integer('store_id').notNull().references(() => stores.id),
    weekStart: text('week_start').notNull(),
    approvedBy: integer('approved_by').notNull().references(() => users.id),
    approvedAt: integer('approved_at').notNull(),
    workedMinutes: integer('worked_minutes').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.storeId, t.weekStart] })],
)

export const followUps = sqliteTable('follow_ups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  storeId: integer('store_id').notNull().references(() => stores.id),
  // manual, or created automatically: new_hire_2w, new_hire_1m, trainee_checkin, role_checkin, late, raise_check (shared/followups.ts)
  kind: text('kind', { enum: ['manual', 'new_hire_2w', 'new_hire_1m', 'trainee_checkin', 'role_checkin', 'late', 'raise_check'] }).notNull().default('manual'),
  // Who acts on it: the store manager, or the regional manager (raise checks for a store manager).
  audience: text('audience', { enum: ['manager', 'regional'] }).notNull().default('manager'),
  // Raise checks: how it was closed. wait = look again later (a new raise check is created); recommended = a raise
  // request was sent; raised = a regional or admin changed the wage or role directly.
  decision: text('decision', { enum: ['wait', 'recommended', 'raised'] }),
  raiseRequestId: integer('raise_request_id').references(() => raiseRequests.id),
  note: text('note').notNull(),
  dueDate: text('due_date').notNull(),
  triggerDate: text('trigger_date'), // late: the date of the late clock-in that triggered it
  doneAt: integer('done_at'),
  doneBy: integer('done_by').references(() => users.id),
  outcome: text('outcome'), // what the manager noted when finishing it
  createdBy: integer('created_by').references(() => users.id), // null = created automatically
  createdAt: integer('created_at').notNull(),
})

export const raiseRequests = sqliteTable('raise_requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  storeId: integer('store_id').notNull().references(() => stores.id),
  requestedBy: integer('requested_by').notNull().references(() => users.id),
  fromRole: text('from_role'),
  toRole: text('to_role'),
  fromWageCents: integer('from_wage_cents'),
  toWageCents: integer('to_wage_cents'),
  note: text('note').notNull(),
  // pending -> approved/denied by regional. 'awaiting_admin' when a regional's own change needs an admin.
  status: text('status', { enum: ['pending', 'awaiting_admin', 'approved', 'denied'] }).notNull().default('pending'),
  decidedBy: integer('decided_by').references(() => users.id),
  decidedAt: integer('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: integer('created_at').notNull(),
})

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
})

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    actorId: integer('actor_id').references(() => users.id),
    storeId: integer('store_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    before: text('before', { mode: 'json' }),
    after: text('after', { mode: 'json' }),
    reason: text('reason'),
    at: integer('at').notNull(),
  },
  (t) => [index('audit_at_idx').on(t.at), index('audit_entity_idx').on(t.entity, t.entityId)],
)

export const notifications = sqliteTable('notifications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  kind: text('kind').notNull(),
  body: text('body').notNull(),
  status: text('status', { enum: ['sent', 'logged', 'failed'] }).notNull(),
  error: text('error'),
  createdAt: integer('created_at').notNull(),
})

/** Pay-period reminders and late notices already sent, so the hourly job sends each once. Late rows are the log of missed deadlines. */
export const payPeriodNotices = sqliteTable(
  'pay_period_notices',
  {
    payday: text('payday').notNull(),
    storeId: integer('store_id').notNull().references(() => stores.id),
    kind: text('kind', { enum: ['reminder_1', 'reminder_2', 'late'] }).notNull(),
    detail: text('detail'), // JSON: counts at the time
    at: integer('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.payday, t.storeId, t.kind] })],
)

/** Reminder and late notices for the schedule publishing deadline, so each is recorded (and sent) once per store and week. */
export const scheduleNotices = sqliteTable(
  'schedule_notices',
  {
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    weekStart: text('week_start').notNull(),
    kind: text('kind', { enum: ['reminder', 'late'] }).notNull(),
    at: integer('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.weekStart, t.kind] })],
)

/** Each person's weekly availability (Mon–Sat). Set once by the employee; later changes go through availabilityRequests. */
export const availability = sqliteTable('availability', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id),
  days: text('days', { mode: 'json' }).notNull().$type<import('../../../shared/availability').AvailabilityDay[]>(), // 6 entries, Mon–Sat
  weekMinutes: integer('week_minutes').notNull(), // hours they'd like per week
  setAt: text('set_at').notNull(), // date it was set or last approved
  updatedAt: integer('updated_at').notNull(),
})

export const availabilityRequests = sqliteTable(
  'availability_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    days: text('days', { mode: 'json' }).notNull().$type<import('../../../shared/availability').AvailabilityDay[]>(),
    weekMinutes: integer('week_minutes').notNull(),
    note: text('note').notNull(),
    status: text('status', { enum: ['pending', 'approved', 'denied', 'withdrawn'] }).notNull(),
    createdAt: integer('created_at').notNull(),
    decidedBy: integer('decided_by').references(() => users.id),
    decidedAt: integer('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [index('availability_requests_store_idx').on(t.storeId, t.status), index('availability_requests_user_idx').on(t.userId)],
)

/** Position and shift-time preferences. Anyone can change their own any time; managers can too. Not guarantees. */
export const preferences = sqliteTable('preferences', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id),
  positions: text('positions', { mode: 'json' }).notNull().$type<Record<string, import('../../../shared/availability').PositionPref>>(),
  time: text('time', { enum: ['am', 'pm', 'any'] }).notNull(),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: integer('updated_by').references(() => users.id),
})

// ---- Store calendar: regular hours, holidays / special hours, regional alerts ----

/** Regular customer hours per weekday (0 = Monday … 5 = Saturday). Replaces stores.weekday_* / saturday_*. */
export const storeHours = sqliteTable(
  'store_hours',
  {
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    weekday: integer('weekday').notNull(),
    isOpen: integer('is_open', { mode: 'boolean' }).notNull().default(true),
    openMin: integer('open_min').notNull(),
    closeMin: integer('close_min').notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.weekday] })],
)

/** A holiday, day off or special-hours entry covering one or more stores. Removed entries keep deletedAt. */
export const storeExceptions = sqliteTable(
  'store_exceptions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    type: text('type', { enum: ['closed', 'special'] }).notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    openMin: integer('open_min'),
    closeMin: integer('close_min'),
    note: text('note'),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: integer('created_at').notNull(),
    deletedBy: integer('deleted_by').references(() => users.id),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('store_exceptions_dates').on(t.endDate, t.startDate)],
)

export const storeExceptionStores = sqliteTable(
  'store_exception_stores',
  {
    exceptionId: integer('exception_id')
      .notNull()
      .references(() => storeExceptions.id),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
  },
  (t) => [primaryKey({ columns: [t.exceptionId, t.storeId] }), index('store_exception_stores_store').on(t.storeId)],
)

/** Messages from a regional manager to a store's managers: hours, closures, special hours, promos. */
export const storeAlerts = sqliteTable(
  'store_alerts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    kind: text('kind', { enum: ['hours', 'closed', 'special', 'promo', 'removed'] }).notNull(),
    text: text('text').notNull(),
    relatedDate: text('related_date'),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: integer('created_at').notNull(),
    acknowledgedBy: integer('acknowledged_by').references(() => users.id),
    acknowledgedAt: integer('acknowledged_at'),
  },
  (t) => [index('store_alerts_store').on(t.storeId, t.acknowledgedAt)],
)

/** Promo days (docs/promos.md). Removed promos keep deletedAt; past promos are kept for later sales comparisons. */
export const promos = sqliteTable(
  'promos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    details: text('details').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    rushStartMin: integer('rush_start_min'),
    rushEndMin: integer('rush_end_min'),
    extraStaff: integer('extra_staff'),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedBy: integer('updated_by').references(() => users.id),
    updatedAt: integer('updated_at'),
    deletedBy: integer('deleted_by').references(() => users.id),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('promos_dates').on(t.endDate, t.startDate)],
)

export const promoStores = sqliteTable(
  'promo_stores',
  {
    promoId: integer('promo_id')
      .notNull()
      .references(() => promos.id),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
  },
  (t) => [primaryKey({ columns: [t.promoId, t.storeId] }), index('promo_stores_store').on(t.storeId)],
)

// ---- Touchpoint timecard import and late clock-ins ----

export const touchpointImports = sqliteTable('touchpoint_imports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id),
  kind: text('kind', { enum: ['timecards'] }).notNull(),
  fromDate: text('from_date').notNull(),
  toDate: text('to_date').notNull(),
  shifts: integer('shifts').notNull(),
  unmatched: integer('unmatched').notNull(),
  createdAt: integer('created_at').notNull(),
})

/** Timecard problems from the last import covering a date: missed clock-outs, after-the-fact entries, edits. */
export const touchpointFlags = sqliteTable(
  'touchpoint_flags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    importId: integer('import_id')
      .notNull()
      .references(() => touchpointImports.id),
    userId: integer('user_id').references(() => users.id),
    date: text('date').notNull(),
    kind: text('kind', { enum: ['missed_out', 'retro', 'edit'] }).notNull(),
    text: text('text').notNull(),
  },
  (t) => [index('touchpoint_flags_store_date').on(t.storeId, t.date)],
)

/**
 * Late clock-ins and no clock-ins against published shifts (docs/attendance.md). Each person, day and shift
 * start is flagged once. Managers log them to the attendance record or disregard them with a reason.
 */
export const attendanceFlags = sqliteTable(
  'attendance_flags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    shiftId: integer('shift_id'), // not a foreign key: the shift may be deleted later and the flag stays
    date: text('date').notNull(),
    kind: text('kind', { enum: ['late', 'no_show'] }).notNull(),
    scheduledAt: integer('scheduled_at').notNull(),
    clockInAt: integer('clock_in_at'), // null for a no clock-in
    minutesLate: integer('minutes_late').notNull(),
    // open until reviewed on the Attendance page; disregarded ones don't count anywhere
    status: text('status', { enum: ['open', 'logged', 'disregarded'] }).notNull().default('open'),
    disregardReason: text('disregard_reason', { enum: ['approved_later', 'swap', 'clock_problem', 'verified', 'other'] }),
    disregardNote: text('disregard_note'),
    decidedBy: integer('decided_by').references(() => users.id),
    decidedAt: integer('decided_at'),
    createdAt: integer('created_at').notNull(), // when it was first found (kept when re-imports re-check the day)
  },
  (t) => [uniqueIndex('attendance_flags_unique').on(t.userId, t.date, t.scheduledAt), index('attendance_flags_user').on(t.userId, t.date), index('attendance_flags_store_status').on(t.storeId, t.status)],
)

/** The attendance record: logged flags and managers' own notes. Kept for good; the page shows 90 days. */
export const attendanceLog = sqliteTable(
  'attendance_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    date: text('date').notNull(),
    kind: text('kind', { enum: ['late', 'no_show', 'note'] }).notNull(),
    text: text('text').notNull(),
    comment: text('comment'),
    flagId: integer('flag_id').references(() => attendanceFlags.id),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('attendance_log_user').on(t.userId, t.date), index('attendance_log_store').on(t.storeId, t.date)],
)

// ---- Manager admin time (docs/manager-admin-time.md) ----

/** Paid work a store manager does away from the shop, clocked in Crew. In-shop time comes from Touchpoint. */
export const adminTime = sqliteTable(
  'admin_time',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    date: text('date').notNull(), // business date (store time zone) the entry started
    inAt: integer('in_at').notNull(),
    outAt: integer('out_at'), // null while still clocked in
    note: text('note').notNull(),
    live: integer('live', { mode: 'boolean' }).notNull(), // clocked in live (true) or added afterwards
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('admin_time_user_date').on(t.userId, t.date), index('admin_time_store_date').on(t.storeId, t.date)],
)

/** A regional manager's approval of one manager's admin time for a week (Monday). Removed when the week changes. */
export const adminTimeWeeks = sqliteTable(
  'admin_time_weeks',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    weekStart: text('week_start').notNull(),
    approvedBy: integer('approved_by')
      .notNull()
      .references(() => users.id),
    approvedAt: integer('approved_at').notNull(),
    minutes: integer('minutes').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.weekStart] })],
)

// ---- History for the manager report (trainee time, turnover) ----

/** Every job-title change, with the date it took effect. */
export const roleChanges = sqliteTable(
  'role_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    storeId: integer('store_id').references(() => stores.id),
    fromRole: text('from_role'),
    toRole: text('to_role'),
    date: text('date').notNull(),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('role_changes_user').on(t.userId), index('role_changes_store_date').on(t.storeId, t.date)],
)

/** Who was Store Manager of each store, and when. endDate null = still the manager. */
export const storeManagers = sqliteTable(
  'store_managers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    startDate: text('start_date').notNull(),
    endDate: text('end_date'),
  },
  (t) => [index('store_managers_store').on(t.storeId)],
)
