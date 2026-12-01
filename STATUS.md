# Crew Scheduler: Status Report

**Date:** November 30, 2026
**Goal:** Replace When I Work with our own scheduling system for all locations, plus features When I Work doesn't have (position-based scheduling, Touchpoint POS performance data, employee report cards, raise/promotion approvals).

---

## Where things stand

| Item | Status |
|---|---|
| Clickable prototype (all features below) | ✅ Built and tested |
| Shared link (Crew Scheduler artifact) | ⚠️ Shows version 1. It does **not** yet include the raise/promotion approval workflow |
| Latest version (with approvals) | ✅ Built and tested; delivered as `index.html`. The shared link has not been updated (needs your OK because the page is shared) |
| Production version (real logins, shared database, employee app) | ⬜ Not started |

**Important:** This is a prototype. It runs on sample data (4 stores, 44 employees, 4 weeks of simulated Touchpoint sales). Any changes save only in the browser you're using. Nothing is shared between users yet.

---

## Features built

### 1. Access control by role and location
- **Store managers** see only their own location. The location picker is locked.
- **Regional managers** see only the stores assigned to them and can switch between those.
- Demo users (switch with the "Signed in as" menu):
  - Dana Brooks, Regional: #101 Main Street, #102 Riverside
  - Marcus Hale, Regional: #103 Northgate, #104 Westgate
  - One Store Manager per location
- Employee roles: Trainee, Barista, Animal, Shift Leader, Assistant Manager, Manager.

### 2. Manager dashboard
- Count cards for **time-off requests**, **reviews due**, **raises due** and **follow-ups due**.
- Action lists for each: approve or deny time off, mark a review done, recommend a raise, close a follow-up.
- **Schedule built ahead** strip: all 13 weeks, marked empty, draft or published. Click a week to open it.
- **Raise & promotion requests** panel showing pending requests and the regional manager's decisions and notes.

### 3. Schedule builder
- Monday through Saturday only. **Sundays are left out completely.**
- Build up to **3 months ahead** (13 weeks).
- Every shift is given a position: **Window, Hot Bar, Middle, Line Buster, Floater**. Each position has its own color.
- **Hybrid shifts:** split one shift across any number of positions (e.g., 3 hrs Window → 5 hrs Hot Bar). Each position hands off to the next automatically, and a preview bar shows the split.
- Weekly hours per person, with a warning over 40 hours.
- Daily coverage count for each position. Positions with nobody on them are flagged.
- Copy last week, clear a week, publish a week (shows "Edited since publishing" after changes).
- Filter by role.
- Safeguards: no overlapping shifts, no shifts on approved time-off days, 12-hour max, no Sundays, nothing past 3 months.

### 4. Time off
- Pending / Approved / Denied tabs.
- Shows schedule conflicts for each request.
- When approving a request that has shifts on it, the manager chooses **Approve & remove shifts** or **Approve, keep shifts**.
- Managers can enter a request for an employee.

### 5. Team, reviews, raises and follow-ups
- Team list with hire date, next review, next raise and wage.
- Due rules (adjustable):
  - Trainees: reviewed and raise-eligible at 90 days
  - Everyone else: reviewed every 180 days, raise-eligible every 365 days
  - Items show as "due" 14 days ahead
- Follow-ups: add with an employee, note and due date; mark done.
- Add team member.

### 6. Raise & promotion approvals (latest version only)
- **Managers cannot give raises or change roles.** They use **Recommend raise / promotion**:
  - Pick a new role, a new wage, or both
  - A note explaining why is **required**
  - The request goes to that store's regional manager
- Managers can't recommend themselves or another person with the Manager role (regional manager handles those).
- **Regional managers** see an approvals list at the top of the Regional page. Each request shows the employee's grade and the change requested.
- The **review screen** shows the change and the % increase, the manager's note, and the **employee's full report card**, all on one screen.
- The regional manager can adjust the wage or role before approving, or deny. Denying requires a note back to the manager.
- Approval updates the employee's wage, role and last-raise date automatically.
- The manager sees the decision and note on their dashboard.

### 7. Touchpoint POS import (regional managers)
- Upload a CSV file or paste rows.
- Column names are matched loosely: Business Date, Hour, Employee or Employee ID, Net Sales, Transactions, and optionally Store, Station/Position and Avg Service Time.
- A preview appears before importing: column mapping, row counts, unmatched employees, skipped Sunday rows.
- If a row has no position, it's filled in from the schedule.
- Rows for stores the regional manager doesn't oversee are rejected.
- Re-importing the same hours replaces the old data.

### 8. Report cards & team insights
- **Employee report card:** a letter grade (A–F) for each position worked, compared with that store's average for the position.
  - Scoring: orders per hour 40%, sales per hour 30%, service time 30%. A score of 75 = store average.
  - Shows strengths, areas to improve (with coaching suggestions) and where the person is best placed.
- **Best options by position:** top 3 people at each position, plus a suggested strongest crew for busy periods.
- **Most and least efficient shifts:** sales per labor hour for each Open / Mid / Close, with the crew who worked it.
- **Heat map:** sales per labor hour by day and hour, to spot over- and understaffing.

### 9. Regional overview
- Each store's sales, sales per labor hour, labor cost %, average ticket, service time and labor hours.
- Each store's open manager items (time off, reviews, raises, raise requests, follow-ups).
- Store comparison of sales per labor hour.
- Top performers across all assigned stores.

---

## Assumptions to confirm

1. **Brand red:** "#b22292e" isn't a valid color code (one character too many). The prototype uses **#B2292E**.
2. **Touchpoint export format:** built without seeing a real export. A sample export from Touchpoint will let us match columns exactly.
3. **Report card scoring weights** (40/30/30) and **review/raise timing rules** are placeholders.
4. **Store hours** in the sample data run 5 am–7 pm.
5. **Regional managers** can still change roles and wages directly. Should they also need approval from someone above them (owner/HR)?

---

## Needed before it can replace When I Work

1. **Real sign-in and permissions** in place of the demo user switcher
2. **Shared database** so all managers and regional managers see the same live data
3. **Employee app** (phone-friendly): view schedule, request time off, set availability, swap shifts
4. **Notifications** (email/text): schedule published, time-off decisions, new raise requests for regional managers
5. **Touchpoint connection:** automatic import if Touchpoint offers an API or scheduled export; otherwise keep the manual CSV upload
6. **Move data over from When I Work:** employees, availability, upcoming schedules
7. **History and audit trail:** who changed what (raises, roles, approvals)

### Ideas beyond When I Work (not built yet)
- Auto-suggest a schedule using report card scores and the heat map
- Labor budget targets per store with live cost while building the schedule
- Employee availability and shift-swap approvals
- Track training progress by position, so Trainees can move up to Barista

---

## Next steps

1. Your OK to update the shared link with the approvals version
2. Confirm the brand red and send a sample Touchpoint export
3. Decide on scoring weights and review/raise rules
4. Write the production plan: tech stack, data model, build phases and timeline
