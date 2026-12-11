import { DEFAULT_FOLLOW_UP_RULES, type FollowUpRules } from './followups'
import { DEFAULT_SHOP_REPORT, type ShopReportSettings } from './shopReport'
import { DEFAULT_ADMIN_TIME, type AdminTimeSettings } from './adminTime'
/**
 * Base positions: what people have preferences for and what colors are keyed on.
 * Shops with two drive-thru lanes split Window and Hot Bar into Left and Right (see shared/shopLayout.ts).
 */
export const POSITIONS = ['window', 'hot_bar', 'middle', 'line_buster', 'floater'] as const
export type Position = (typeof POSITIONS)[number]
/** Every position a shift can be scheduled at. */
export const SHIFT_POSITIONS = ['window', 'window_left', 'window_right', 'hot_bar', 'hot_bar_left', 'hot_bar_right', 'middle', 'line_buster', 'floater'] as const
export type ShiftPosition = (typeof SHIFT_POSITIONS)[number]
/** The base position behind a Left/Right one (for colors and preferences). */
export const POSITION_BASE: Record<ShiftPosition, Position> = {
  window: 'window',
  window_left: 'window',
  window_right: 'window',
  hot_bar: 'hot_bar',
  hot_bar_left: 'hot_bar',
  hot_bar_right: 'hot_bar',
  middle: 'middle',
  line_buster: 'line_buster',
  floater: 'floater',
}
export const POSITION_LABEL: Record<ShiftPosition, string> = {
  window: 'Window',
  window_left: 'Left Window',
  window_right: 'Right Window',
  hot_bar: 'Hot Bar',
  hot_bar_left: 'Left Hot Bar',
  hot_bar_right: 'Right Hot Bar',
  middle: 'Middle',
  line_buster: 'Line Buster',
  floater: 'Floater',
}
export const POSITION_SHORT: Record<ShiftPosition, string> = {
  window: 'WIN',
  window_left: 'L WIN',
  window_right: 'R WIN',
  hot_bar: 'HOT',
  hot_bar_left: 'L HOT',
  hot_bar_right: 'R HOT',
  middle: 'MID',
  line_buster: 'LB',
  floater: 'FLT',
}

// In order of seniority.
/** Why someone left (asked when they're deactivated). */
export const LEFT_REASONS = ['quit', 'let_go', 'no_show', 'moved', 'school', 'other'] as const
export type LeftReason = (typeof LEFT_REASONS)[number]
export const LEFT_REASON_LABEL: Record<LeftReason, string> = {
  quit: 'Quit',
  let_go: 'Let go',
  no_show: 'Stopped showing up',
  moved: 'Moved away',
  school: 'Left for school',
  other: 'Other',
}

export const ROLES = ['trainee', 'barista', 'animal', 'shift_leader', 'assistant_manager', 'manager'] as const
export type Role = (typeof ROLES)[number]
export const ROLE_LABEL: Record<Role, string> = {
  trainee: 'Trainee',
  barista: 'Barista',
  animal: 'Animal',
  shift_leader: 'Shift Leader',
  assistant_manager: 'Assistant Manager',
  manager: 'Manager',
}

export const ACCESS = ['admin', 'regional', 'manager', 'crew'] as const
export type Access = (typeof ACCESS)[number]
export const ACCESS_LABEL: Record<Access, string> = {
  admin: 'Admin',
  regional: 'Regional Manager',
  manager: 'Store Manager',
  crew: 'Crew',
}

export const PUNCH_TYPES = ['clock_in', 'break_start', 'break_end', 'clock_out'] as const
export type PunchType = (typeof PUNCH_TYPES)[number]
export const PUNCH_LABEL: Record<PunchType, string> = {
  clock_in: 'Clocked in',
  break_start: 'Started break',
  break_end: 'Ended break',
  clock_out: 'Clocked out',
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

// Configurable rules. Values are placeholders from CLAUDE.md; open questions noted inline.
export interface Settings {
  reviews: {
    traineeReviewDays: number
    traineeRaiseDays: number
    reviewDays: number
    raiseDays: number
    dueSoonDays: number
  }
  scheduling: {
    weeksAhead: number
    maxShiftMinutes: number
    weeklyOvertimeMinutes: number // Open question 4
    minutesBeforeOpen: number | null // Decided Dec 10, 2026: 60. Beyond this is a warning, not a block. Null = no limit
    minutesAfterClose: number | null
    publishDaysBefore: number // Decided Dec 10, 2026: each week is due the Saturday 9 days before it starts (docs/schedule-deadlines.md)
    publishDeadlineMinutes: number // … at 7:00 PM store time
  }
  breaks: {
    defaultPaid: boolean // Open question 1
  }
  timeclock: {
    missedPunchAfterMinutes: number // an open punch older than this is flagged as missed
  }
  approvals: {
    regionalChangesNeedAdmin: boolean // Open question 7
  }
  permissions: {
    crewSeeReportCards: boolean
  }
  followUps: FollowUpRules
  shopReport: ShopReportSettings // docs/shop-report.md thresholds (placeholders from the spec)
  adminTime: AdminTimeSettings // docs/manager-admin-time.md
  hq: {
    timesheetApproverId: number | null // the accountant who approves Headquarters timesheets (Corey)
  }
  payroll: {
    anchorPayday: string // any real payday (a Friday); paydays repeat every periodDays from it
    periodDays: number // 14: paid every two weeks
    periodEndsDaysBeforePayday: number // 5: Dec 11 payday pays work through Sunday, Dec 6
    deadlineDaysBeforePayday: number // 3: timesheets finalized by Tuesday...
    deadlineMinutes: number // ...at 12:00 PM store time
    reminderMinutes: number // reminders go out Monday and Tuesday at this time (8:00 AM)
  }
}

export const DEFAULT_SETTINGS: Settings = {
  followUps: DEFAULT_FOLLOW_UP_RULES,
  shopReport: DEFAULT_SHOP_REPORT,
  reviews: { traineeReviewDays: 90, traineeRaiseDays: 90, reviewDays: 180, raiseDays: 365, dueSoonDays: 14 },
  scheduling: {
    weeksAhead: 13,
    maxShiftMinutes: 12 * 60,
    weeklyOvertimeMinutes: 40 * 60,
    minutesBeforeOpen: 60,
    minutesAfterClose: 60,
    publishDaysBefore: 9,
    publishDeadlineMinutes: 19 * 60,
  },
  breaks: { defaultPaid: false },
  timeclock: { missedPunchAfterMinutes: 14 * 60 },
  approvals: { regionalChangesNeedAdmin: false },
  permissions: { crewSeeReportCards: false },
  adminTime: DEFAULT_ADMIN_TIME,
  hq: { timesheetApproverId: null },
  payroll: { anchorPayday: '2026-12-11', periodDays: 14, periodEndsDaysBeforePayday: 5, deadlineDaysBeforePayday: 3, deadlineMinutes: 12 * 60, reminderMinutes: 8 * 60 },
}
