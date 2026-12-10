# Shop report (regional manager scorecard)

**Status:** proposed by Dustin Laster, December 2026. **Built on `dustin-1210`** (Dec 10, 2026) as its own page (**Shop report** under My stores). Not built yet, so shown as "No data": everything that needs Touchpoint sales (sales columns, §6 trend and charts) and the report card average. Attendance review times come from the Attendance page (built Dec 10, 2026). Robby still needs to confirm the scope.
**Source:** the prototype's **Shop report** page (regional managers) in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.
**Depends on:** `docs/store-calendar.md` (alerts), `docs/schedule-deadlines.md`, `docs/attendance.md`, and Touchpoint sales (`docs/touchpoint-import.md`) for the trend section. Each section should still work, showing "No data", when its source isn't built yet.

**Purpose:** one page that shows a regional manager **how each store manager is keeping up, how schedules are being built, and how each store is trending**. It's a different page from the existing Regional overview (CLAUDE.md feature 9), which covers sales and labor numbers.

**Who:** Regional Managers (their stores) and Admins (all stores).

---

## 1. Status ratings

Every check gets one of: **✓ On track / ! Watch / ✕ Behind / – No data**. "On track" for a store = how many of its rated checks are On track, e.g. "11/14". A few checks are shown **for context** and never rated (build time).

*Decided by Dustin Laster, Dec 10, 2026 (confirm with Robby):*
- **Stores new to Crew** show **New** instead of ratings for their first 4 weeks (`newStoreWeeks`), counted from the store's first week in Crew. At launch every store is New for 4 weeks.
- **Response times** are rated only once at least 3 items reached the manager in the last 90 days (`minItems`); below that the time shows with "Only N … in 90 days".
- **Counts that depend on store size** are rated as rates: over 40 per 15 team members, punches added by hand as a % of all punches.
- **Unusual weeks** (a holiday, closure, special hours or promo in Mon–Sat) are skipped on both sides of "hours vs a typical week".
- The final numbers should be set from real data after 4–6 weeks live: On track ≈ the median store, Behind ≈ the worst fifth.

## 2. Page layout

1. **Stores side by side:** for each store, an on-track bar (11/14), sales for the last 4 weeks (with week-over-week change), sales per labor hour (with change), labor cost %, % published on time (+ "N overdue" tag), build time, time-off response time, late clock-ins in the last 4 weeks, and a **Details** button.
2. **Needs attention:** up to 10 items across all stores, Behind first, e.g. "#102 Riverside: time-off requests waiting 3+ days — 2", each with **Open**.
3. **Selected store details:** the manager's name and "N of M checks on track," then the sections below.
4. **Copy summary:** copies a plain-text summary of every store, plus the Behind items, to paste into an email or text.

## 3. Manager tasks

Response times need at least 3 items in 90 days to be rated.

| Check | On track | Watch | Behind |
|---|---|---|---|
| Time-off requests answered in (avg days, request → decision) | ≤ 2 | ≤ 4 | > 4 |
| Time-off requests waiting 3+ days | 0 | 1 | 2+ |
| Attendance flags (late or no clock-in) reviewed in (avg days) | ≤ 2 | ≤ 4 | > 4 |
| Attendance flags waiting 2+ days | 0 | ≤ 2 | 3+ |
| Regional updates acknowledged in (avg days) | ≤ 2 | ≤ 4 | > 4 |
| Availability changes answered in (avg days) | ≤ 2 | ≤ 4 | > 4 |
| Reviews overdue | 0 | 1 | 2+ |
| Raise checks overdue (no decision: recommend or wait) | 0 | 1 | 2+ |
| People told to wait on a raise 3+ times in a row | 0 | ≤ 2 | 3+ |
| Follow-ups overdue (other than raise checks) | 0 | ≤ 2 | 3+ |

## 4. Scheduling

| Check | On track | Watch | Behind |
|---|---|---|---|
| Weeks past deadline, not published | 0 | | 1+ |
| Published on time (by Sat 7pm), last 6 weeks, with average days published ahead | 100% | ≥ 80% | < 80% |
| Next deadline | more than 48 hrs away | within 48 hrs | |
| Time spent building a week (active editing, avg) | shown for context, not rated | | |
| Shifts outside availability (this week and next; only people who set availability) | ≤ 1 | ≤ 4 | 5+ |
| Shifts outside store hours (this week and next) | 0 | ≤ 2 | 3+ |
| People over 40 hours (this week and next), per 15 team members | 0 | ≤ 1 | more |
| Days missing Window, Hot Bar or Middle (this week and next) | 0 | ≤ 2 | 3+ |
| Hours scheduled next week vs a typical week (average of the last 4 usual weeks; not rated when next week is unusual) | within 15% | within 25% | more |

Also a **week-by-week table** for the last 6 weeks: edits, build time, and published date with days ahead (or "Not yet").

## 5. Timecards

| Check | On track | Watch | Behind |
|---|---|---|---|
| Missed clock-outs (30 days) | 0 | 1 | 2+ |
| Punches added or edited after the fact (30 days), % of all punches | ≤ 2% | ≤ 5% | more |
| Hours worked vs scheduled (last full week) | within 5% | within 10% | more |

These come from the Touchpoint Timecard Audit Log import (store staff clock in on Touchpoint), the same as in the prototype.

## 6. How the shop is trending (needs Touchpoint sales)

- Last week's sales, sales per labor hour and labor cost %, each with week-over-week change, plus average ticket and average service time
- Bar charts for the last 6 weeks: weekly sales, sales per labor hour, labor cost %, and late clock-ins / no-shows flagged
- Sales and sales per labor hour are rated against the **average of the last 4 usual weeks** (not last week alone, which swings with weather and holidays): down up to 3% = On track, up to 10% = Watch, more = Behind. Later: compare with the same week last year.

## 7. Team

Headcount, average tenure (months), trainees, average report card score, people without availability set, and raise requests waiting on the regional manager.

---

## Notes for the build

- Response times count **days from when an item lands on the manager's dashboard to when they act on it**.
- Keep all thresholds in one settings object so they can be tuned.
- Most numbers come from data the repo already stores (time off, availability requests, reviews, raises, follow-ups, shifts, punches). The new fields needed: alert acknowledgement times (`docs/store-calendar.md`), publish and build-time tracking (`docs/schedule-deadlines.md`) and attendance flags (`docs/attendance.md`).

## Open questions

*Decided by Dustin Laster, Dec 10, 2026 (confirm with Robby):*

1. **Checks and thresholds:** the tables above, revised by Dustin on Dec 10, 2026, all in `settings.shopReport` (`shared/shopReport.ts`, bands of [on track up to, watch up to]). Starting points: tune them from real data after 4–6 weeks live.
2. ~~Store managers see their own?~~ **No.** Regional Managers (their stores) and Admins only.
3. ~~Weekly automatic send?~~ **No.** A **Copy summary** button only.
4. ~~Combine with the Regional overview?~~ **No, its own page**, next to the Manager report.

Build notes:
- Response times average the last 90 days (`responseLookbackDays`) and count items still waiting up to now, so leaving things unanswered doesn't look fast. Time-off requests a manager entered for someone aren't counted.
- Reviews and raises overdue leave out the store manager (their own review is the regional's job). Raises are based on performance, not time (CLAUDE.md feature 5): what's rated is whether raise checks get a decision, and whether someone is told to wait again and again. A store manager's own raise check belongs to the regional and isn't counted.
- Scheduling checks for "this week and next" count from today on. "Days missing Window, Hot Bar or Middle" counts open days only.
- On time counts only weeks that exist in Crew; older weeks show "Before Crew" in the week table.
- Timecard checks are "No data" when the store has no Touchpoint timecards in the last 30 days.
- The page reads every store's data in about 20 queries in total (not per store), to stay inside D1's per-request query limit.
