# Shop report (regional manager scorecard)

**Status:** proposed by Dustin Laster, December 2026. **Built on `dustin-1210`** (Dec 10, 2026) as its own page (**Shop report** under My stores). Not built yet, so shown as "No data": everything that needs Touchpoint sales (sales columns, §6 trend and charts), late clock-in review times (needs the attendance review page) and the report card average. Robby still needs to confirm the scope.
**Source:** the prototype's **Shop report** page (regional managers) in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.
**Depends on:** `docs/store-calendar.md` (alerts), `docs/schedule-deadlines.md`, `docs/attendance.md`, and Touchpoint sales (`docs/touchpoint-import.md`) for the trend section. Each section should still work, showing "No data", when its source isn't built yet.

**Purpose:** one page that shows a regional manager **how each store manager is keeping up, how schedules are being built, and how each store is trending**. It's a different page from the existing Regional overview (CLAUDE.md feature 9), which covers sales and labor numbers.

**Who:** Regional Managers (their stores) and Admins (all stores).

---

## 1. Status ratings

Every check gets one of: **✓ On track / ! Watch / ✕ Behind / – No data**. "On track" for a store = how many of its rated checks are On track, e.g. "11/14".

## 2. Page layout

1. **Stores side by side:** for each store, an on-track bar (11/14), sales for the last 4 weeks (with week-over-week change), sales per labor hour (with change), labor cost %, % published on time (+ "N overdue" tag), build time, time-off response time, late clock-ins in the last 4 weeks, and a **Details** button.
2. **Needs attention:** up to 10 items across all stores, Behind first, e.g. "#102 Riverside: time-off requests waiting 3+ days — 2", each with **Open**.
3. **Selected store details:** the manager's name and "N of M checks on track," then the sections below.
4. **Copy summary:** copies a plain-text summary of every store, plus the Behind items, to paste into an email or text.

## 3. Manager tasks

| Check | On track | Watch | Behind |
|---|---|---|---|
| Time-off requests answered in (avg days, request → decision) | ≤ 2 | ≤ 4 | > 4 |
| Time-off requests waiting 3+ days | 0 | 1 | 2+ |
| Late clock-ins reviewed in (avg days) | ≤ 2 | ≤ 4 | > 4 |
| Late clock-ins waiting 2+ days | 0 | ≤ 2 | 3+ |
| Regional updates acknowledged in (avg days) | ≤ 1 | ≤ 3 | > 3 |
| Availability changes answered in (avg days) | ≤ 2 | ≤ 4 | > 4 |
| Reviews overdue | 0 | ≤ 2 | 3+ |
| Raises overdue (not yet recommended) | 0 | ≤ 2 | 3+ |
| Follow-ups overdue | 0 | ≤ 2 | 3+ |

## 4. Scheduling

| Check | On track | Watch | Behind |
|---|---|---|---|
| Weeks past deadline, not published | 0 | | 1+ |
| Published on time (by Sat 7pm), last 6 weeks, with average days published ahead | 100% | ≥ 80% | < 80% |
| Next deadline | more than 48 hrs away | within 48 hrs | |
| Time spent building a week (active editing, avg) | ≤ 60 min | ≤ 120 min | > 120 min |
| Shifts outside availability (this week and next) | 0 | ≤ 3 | 4+ |
| Shifts outside store hours (this week and next) | 0 | ≤ 2 | 3+ |
| People over 40 hours (this week and next) | 0 | ≤ 2 | 3+ |
| Days missing Window, Hot Bar or Middle (this week and next) | 0 | ≤ 2 | 3+ |
| Hours scheduled next week vs a typical week | within 10% | within 20% | more |

Also a **week-by-week table** for the last 6 weeks: edits, build time, and published date with days ahead (or "Not yet").

## 5. Timecards

| Check | On track | Watch | Behind |
|---|---|---|---|
| Missed clock-outs (30 days) | 0 | 1 | 2+ |
| Punches added or edited after the fact (30 days) | 0 | ≤ 3 | 4+ |
| Hours worked vs scheduled (last full week) | within 5% | within 12% | more |

These come from the Touchpoint Timecard Audit Log import (store staff clock in on Touchpoint), the same as in the prototype.

## 6. How the shop is trending (needs Touchpoint sales)

- Last week's sales, sales per labor hour and labor cost %, each with week-over-week change, plus average ticket and average service time
- Bar charts for the last 6 weeks: weekly sales, sales per labor hour, labor cost %, and late clock-ins / no-shows flagged
- Week-over-week sales and sales per labor hour are rated: up = On track, down less than 5% = Watch, down 5%+ = Behind

## 7. Team

Headcount, average tenure (months), trainees, average report card score, people without availability set, and raise requests waiting on the regional manager.

---

## Notes for the build

- Response times count **days from when an item lands on the manager's dashboard to when they act on it**.
- Keep all thresholds in one settings object so they can be tuned.
- Most numbers come from data the repo already stores (time off, availability requests, reviews, raises, follow-ups, shifts, punches). The new fields needed: alert acknowledgement times (`docs/store-calendar.md`), publish and build-time tracking (`docs/schedule-deadlines.md`) and attendance flags (`docs/attendance.md`).

## Open questions

*Decided by Dustin Laster, Dec 10, 2026 (confirm with Robby):*

1. **Checks and thresholds:** built with the placeholders above, all in `settings.shopReport` (`shared/shopReport.ts`, bands of [on track up to, watch up to]). **Dustin has changes to send**; update the defaults and this table when he does.
2. ~~Store managers see their own?~~ **No.** Regional Managers (their stores) and Admins only.
3. ~~Weekly automatic send?~~ **No.** A **Copy summary** button only.
4. ~~Combine with the Regional overview?~~ **No, its own page**, next to the Manager report.

Build notes:
- Response times average the last 90 days (`responseLookbackDays`) and count items still waiting up to now, so leaving things unanswered doesn't look fast. Time-off requests a manager entered for someone aren't counted.
- Reviews and raises overdue leave out the store manager (their own review is the regional's job). A raise isn't overdue once a recommendation is waiting.
- Scheduling checks for "this week and next" count from today on. "Days missing Window, Hot Bar or Middle" counts open days only.
- On time counts only weeks that exist in Crew; older weeks show "Before Crew" in the week table.
- Timecard checks are "No data" when the store has no Touchpoint timecards in the last 30 days.
- The page reads every store's data in about 20 queries in total (not per store), to stay inside D1's per-request query limit.
