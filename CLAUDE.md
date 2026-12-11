# Crew

Crew is Shadrach's Coffee's internal app for scheduling, time clock, time off, and employee growth (reviews, raises, report cards). It replaces When I Work across all 15 stores and adds features When I Work doesn't have.

This is a **fresh build**. An earlier HTML prototype existed (see `STATUS.md` for its feature list). Use `STATUS.md` and the prototype in `reference/` as descriptions of *what the product should do*, not as code to copy. Where this file and `STATUS.md` disagree, this file wins.

- **Owner / product lead:** Robby Myers (designer, also an Admin user)
- **URL:** `crew.shadrachscoffee.com`
- **Design:** follow `documents/DESIGN-SYSTEM.md` for every visual decision (colors, type, spacing, components). Don't invent styles that aren't in it; if something is missing, ask.
- **Logos:** `img/` (`CircleS-LightMode.svg`, `CircleS-DarkMode.svg`, `FuelSoul.svg`)
- **Stores:** `docs/stores.md` (seed data for all 15 locations)
- **Roadmap:** `docs/ROADMAP.md` (what's done, what's waiting on Robby, which feature branch comes next). Read it at the start of a session; update it when a branch is merged or a decision is made.
- **Feature specs (proposed, pending Robby's OK):** `docs/store-calendar.md`, `docs/schedule-deadlines.md`, `docs/promos.md`, `docs/attendance.md`, `docs/manager-admin-time.md`, `docs/touchpoint-import.md`, `docs/shop-report.md`, `docs/auto-schedule.md`, `docs/shop-layout.md`. Read the matching spec before building in that area. Where a spec and this file disagree, this file wins.
- **Prototype:** `reference/Crew Scheduler.html` is the earlier single-file prototype (sample data, saves only to the browser). Open it to see how screens and flows were meant to work: schedule builder, hybrid shifts, time-off approval, raise approvals, report cards. Use it for **behavior and layout ideas only**. Don't copy its code, data structures, or styling; the design system replaces its look, and it has no time clock.

---

## Tech stack

Everything runs on **Cloudflare**.

- **App:** one Cloudflare Worker serving the API and the frontend (Workers static assets)
- **API:** TypeScript + Hono
- **Database:** Cloudflare D1 (SQLite) with Drizzle ORM; schema changes only through migrations
- **Frontend:** React + Vite + TypeScript + Tailwind CSS 4 (as the design system assumes), mobile-first; must also work on a store tablet and a manager's laptop
- **Sign-in:** phone number + one-time text code (Twilio Verify or similar). Sessions in a secure, HTTP-only cookie.
- **Files (CSV uploads/exports):** R2 if storage is needed
- **Tests:** Vitest; test business rules (scheduling limits, punch math, permissions) thoroughly
- **Local dev:** `wrangler dev` with a local D1 database and seed data

Version 1 is a **web app**. No native app.

If a choice here turns out to be a poor fit, explain why and propose an alternative before switching.

### Conventions
- Never edit a migration that has already been applied; add a new one.
- Store all timestamps in UTC; show them in the store's time zone. All stores are currently `America/Chicago`, but keep `timezone` as a column on `stores`.
- Money is stored as integer cents. Hours are stored as minutes.
- Every change to wages, roles, punches, approvals, or permissions writes an **audit log** row (who, what, before, after, when).
- Check permissions on the server for every request. Hiding a button is not security.
- Never put secrets (Twilio keys, etc.) in the repo. Use Wrangler secrets.

---

## Who uses it

### Access levels
| Access | Who | Sees |
|---|---|---|
| **Admin** | Robby Myers, Dustin Laster, Larry Billing | Everything, all stores, including HQ timesheets |
| **Regional Manager** | Nathan Maddox (all stores, for now) | Only their assigned stores |
| **Store Manager** | The person with the Manager role at a store | Only their store |
| **Crew** | Everyone else | Their own schedule, time off, and punches |

**Headquarters** is a location (`stores.kind = 'hq'`, Jonesboro, AR), not a store: no schedule, no regional, no tablet. The admins, Nathan, Corey Smith and Caroline Hockle work there. HQ staff who aren't admins (Corey, Caroline) see only **My week** (clock in/out, notes) and **Time off** (recorded, auto-approved, paid or unpaid). Corey, the accountant, also approves HQ timesheets (`settings.hq.timesheetApproverId`).

### Employee roles (job titles)
In order of seniority:
1. **Trainee**
2. **Barista**
3. **Animal**: a barista in transition to Shift Leader, showing leadership and enthusiasm
4. **Shift Leader**
5. **Assistant Manager**
6. **Manager**

Role (job title) and access level are separate fields. For example, an Admin may not have a store role.

### Positions (what someone works during a shift)
**Window, Hot Bar, Middle, Line Buster, Floater.** Each has its own color from the design system.

**Shop layout** *(decided by Dustin, Dec 11, 2026; `docs/shop-layout.md`)*: shops differ. Some have one drive-thru lane (one Window, one Hot Bar); others have two, called **Left and Right** (Left Window, Right Hot Bar, …), and windows and hot bars are set separately. Each shop also picks which of Middle, Line Buster and Floater it uses. Store managers set it in Store settings → Shop layout (regionals and admins can too); the schedule offers only that shop's positions. Left/Right share their base position's color and preferences. Code: `shared/shopLayout.ts`, `stores.layout`.

---

## Features

### 1. Sign-in
- Phone number → text code → signed in.
- Only phone numbers already added by a manager or admin can sign in. No self-signup.

### 2. Time clock

**Where hours come from** *(decided by Dustin, Dec 9, 2026; confirm with Robby)*

| Who | In-shop hours | Work outside the shop |
|---|---|---|
| **Store crew** (Trainee through Assistant Manager) | **Touchpoint** (they keep clocking in on the POS) | n/a |
| **Store Managers** | **Touchpoint** | **Crew clock-in** (admin time, see `docs/manager-admin-time.md`) |
| **Headquarters staff** | n/a | **Crew clock-in** (always) |

- Touchpoint stays the time clock in the shops. Store hours reach Crew through the **Touchpoint Timecard Audit Log import** (`docs/touchpoint-import.md`), and that import feeds timesheets, attendance and payroll for store staff.
- Crew's own clock-in is for HQ staff and for managers' admin time only. Both use the self clock-in on their own device (the pattern already built for HQ).
- A manager's in-shop (Touchpoint) and admin (Crew) time must not overlap. Flag any overlap for review.
- **Manager admin time** (`docs/manager-admin-time.md`, built Dec 10, 2026): store managers clock in from their own device for work away from the shop (required note); entries overlapping Touchpoint in-shop time are flagged; the Regional Manager approves each Mon–Sun week; approved time is added to the manager's payroll hours. Changing an approved week sends it back. Open questions (who else logs it, overtime, rate, deadline) have defaults in `settings.adminTime`; confirm with Robby.
- **Attendance** *(decided by Dustin, Dec 10, 2026; `docs/attendance.md`)*: after each Touchpoint timecard import, published shifts are checked for **late** clock-ins (more than 5 minutes) and **no clock-ins** (only on days with timecards; never closed days or approved time off). Store managers review them on the **Attendance** page: **Log** to the employee's attendance record (kept for good, shown 90 days, plus manual notes) or **Disregard** with a reason and explanation; Undo is allowed. No texts. Crew don't see attendance in v1. A store manager's own flags go to their regional.
- **The store tablet kiosk below is already built but is not the store time clock.** Don't build more on it. Robby decides whether to remove it or keep it for something else.

The original tablet design, kept for reference:
- One shared tablet per store, running Crew in a locked "kiosk" view.
- A manager or admin registers a tablet to a store once. After that it shows only the clock-in screen for that store.
- Employees enter a **personal PIN** to: clock in, start break, end break, clock out.
- The screen confirms who punched and what action they took (e.g., "Clocked in, Jordan, 5:58 AM").
- PINs must be unique within a store. Managers can reset an employee's PIN.
- **Breaks** are tracked as punches and can be **paid or unpaid** (rules TBD, see Open questions).
- Missed punches (forgot to clock out, etc.) show up for the manager to fix. Every edit needs a reason and is audit-logged.
- Timesheets: per person, per week, with scheduled vs. actual hours.

### 3. Scheduling
- **Monday–Saturday only.** All stores are closed Sundays. Sundays don't appear anywhere.
- Build up to **13 weeks ahead**.
- Every shift has a position. **Hybrid shifts** split one shift across several positions in sequence (e.g., 3 hrs Window, then 5 hrs Hot Bar).
- Weeks are **draft** or **published**. Show "edited since publishing" after changes.
- **Publishing deadline** *(decided by Dustin, Dec 10, 2026)*: two weeks are always published ahead; each week is due **Saturday 7 PM, 9 days before it starts** (settings `scheduling.publishDaysBefore` / `publishDeadlineMinutes`). Store managers see overdue / next-due banners and get a text 24 hours before. A missed deadline is logged as late (audit log + `schedule_notices`) and shows on the regional overview; no text to the regional. Publishing is never blocked; on time is judged by the first publish. See `docs/schedule-deadlines.md`.
- Copy last week; clear a week; filter by role.
- Daily coverage count per position; flag positions with nobody on them.
- Weekly hours per person; warn over 40 hours.
- Hard rules: no overlapping shifts, no shifts on approved time off, 12-hour max per shift.
- Shifts may start up to 60 min before opening and end up to 60 min after closing (prep and cleanup); further is a warning. No shifts on closed days.
- **Store calendar** (`docs/store-calendar.md`): Regional Managers and Admins set regular hours per weekday, holidays and special hours for their stores; store managers get alerts (Got it) and a text for closures and special hours.

- **Availability** (Me → Availability): each person's weekly Mon–Sat availability (a day can be split into up to 3 blocks, e.g. 5:30a–10a and 1p–10p for students), max hours per day, and hours wanted per week. Set once directly; later changes are requests the store manager approves or denies (deny needs a note). Scheduling outside availability is a soft warning, not a block.
- **Position & shift preferences:** Favorite / Fine / Rather not per position, plus mornings / evenings / no preference. Employees or managers change them any time; shown on the schedule and team list. Not guarantees.

### 4. Time off
- Request types: **paid** and **unpaid**. Only **Store Managers and above** (Regional Managers, Admins/HQ) can take paid time off; everyone else requests unpaid. Enforced by the API.
- Employees request; the **store manager** approves or denies.
- Managers can enter a request for an employee.
- When approving a request that overlaps shifts, the manager chooses **Approve & remove shifts** or **Approve, keep shifts**.
- Show schedule conflicts on each request.

### 5. Team, reviews, raises, follow-ups
- Team list: hire date, role, wage, next review, next raise check.
- Default timing (configurable, not hard-coded):
  - Trainees: review and raise check at 90 days
  - Everyone else: review every 180 days, raise check after 365 days at the same role and wage
  - Show as "due" 14 days ahead
- Follow-ups: employee, note, due date, done (with an optional outcome note). Managers add their own any time.
- **Automatic follow-ups** *(decided by Dustin, Dec 10, 2026)*, created for the store manager with a summary of the employee (role, tenure, hours scheduled vs worked, late clock-ins, timecard problems, preferences, earlier follow-ups):
  - Trainees: every 2 weeks (the first 2 weeks after hire; the next is scheduled when one is done).
  - Animals, Shift Leaders and Assistant Managers: every 2 months (the next is scheduled when one is done).
  - More than 3 late clock-ins (over 5 min after the scheduled start, from Touchpoint timecards) in any 30 days.
  - **Raise checks** *(decided by Dustin, Dec 10, 2026)*: raises are based on performance, not time in grade. After 90 days (Trainees) or 365 days (everyone else) at the same role and wage (`users.grade_since`: hire, last raise or last promotion), a Raise check follow-up asks the manager to decide. It closes only by **recommending** a raise or promotion (regionals and admins: making the change) or by **Wait**: a required note and a date 30/60/90 days out (up to 180), which creates the next raise check showing that note. A denied recommendation creates a new raise check 60 days out with the regional's note. A store manager's own raise check goes to their Regional Manager (`follow_ups.audience = 'regional'`, hidden from the manager). A Trainee or 2-month check-in within 14 days of a raise check is folded into it. Past-due ones at launch are spread over 4 weeks. Waits are audit-logged; 3+ Waits in a row show on the shop report.
  - Timing lives in `settings.followUps` (`shared/followups.ts`).
- **Wages are visible to Store Managers (their store), Regional Managers (their stores), Admins, and the accountant (Corey, the HQ timesheet approver) in the payroll report only.**

### 6. Raise & promotion approvals
- Store Managers **cannot** change wages or roles directly. They submit a **recommendation**: new role and/or new wage, plus a required note.
- It goes to that store's Regional Manager, who can adjust, approve, or deny (denial requires a note).
- The review screen shows the change, % increase, manager's note, and the employee's report card.
- Approval updates wage, role, last-raise date and `grade_since`, and starts a new raise check period. Recommending closes the open raise check.
- Managers can't recommend themselves or another Manager. Those go to the Regional Manager.
- Changes made by a Regional Manager go to an Admin for approval (to confirm, see Open questions).

### 7. Touchpoint POS import
- Regional Managers and Admins upload a CSV (or paste rows) of sales data by hour and employee.
- Match column names loosely: Business Date, Hour, Employee / Employee ID, Net Sales, Transactions; optional Store, Station/Position, Avg Service Time.
- Show a preview before importing: column mapping, row counts, unmatched employees, skipped Sunday rows.
- Fill a missing position from the schedule. Reject rows for stores the user doesn't oversee. Re-importing the same hours replaces old data.
- The real export format is unknown; build the column mapping so it's easy to adjust.

### 8. Report cards & insights (managers and above only)
- Letter grade (A–F) per position worked, compared with that store's average for the position.
- Scoring (placeholder, make configurable): orders/hour 40%, sales/hour 30%, service time 30%; 75 = store average.
- Strengths, areas to improve with coaching suggestions, best-fit positions.
- Top 3 per position; suggested strongest crew for busy periods.
- Most and least efficient shifts (sales per labor hour by Open / Mid / Close).
- Heat map: sales per labor hour by day and hour.
- **Employees do not see report cards in v1.** This may change later; keep it a permission setting rather than a hard rule.

### 9. Regional overview
- Per store: sales, sales per labor hour, labor cost %, average ticket, service time, labor hours, open manager items.
- Store comparison and top performers across assigned stores.
- **Manager report** *(requested by Dustin, Dec 10, 2026)*: per Store Manager, for Regional Managers (their stores) and Admins only, never the store managers themselves. Shows average time as a Trainee (hire to first promotion), Trainees now and how long, Trainees who left, and turnover (people who left ÷ average team size, per year, with reasons and how many left in their first 90 days), compared with the average across the viewer's stores. Each promotion or departure counts for whoever was Store Manager that day (`store_managers`). Deactivating someone requires their last day and a reason. Moves between stores aren't counted as turnover yet. Math in `shared/managerStats.ts`.
- **Shop report** *(decided by Dustin, Dec 10, 2026)*: a scorecard per store for Regional Managers (their stores) and Admins, never store managers. Manager tasks, scheduling, timecards, trend and team checks rated On track / Watch / Behind / No data, a Needs attention list and a Copy summary (no automatic sends). Thresholds in `settings.shopReport` (revised by Dustin Dec 10: rates where store size matters, at least 3 items before rating a response time, holiday and promo weeks skipped, build time not rated, stores show New for their first 4 weeks; tune from real data). See `docs/shop-report.md`; rules in `shared/shopReport.ts`.

### 10. Notifications (text)
- Schedule published, time-off decision, missed punch for a manager.
- **Regional Managers are never texted** *(decided by Dustin, Dec 10, 2026)*. Everything for them (raise requests, late payroll, admin time to approve, late schedules) is in Crew: nav counts, the Regional page and reports. `notify()` skips anyone with Regional access.

### 11. Payroll export
- **Pay periods:** every two weeks, paid Fridays (e.g., Dec 11 and Dec 25, 2026). A payday pays the two Mon–Sun weeks ending the Sunday before (Dec 11 pays Nov 23 – Dec 6). Settings: `payroll`.
- **Deadline:** store managers approve every timesheet and fix missing clock-outs, and HQ staff close out their own time, by **Tuesday 12:00 PM** of payday week.
- Reminders go to managers (and HQ staff with open time) Monday and Tuesday at 8 AM. At the deadline, any location not finalized is **logged as late** (audit log + `pay_period_notices`) and shows on its Regional Manager's payroll report and overview (no text); Corey is texted for HQ. Late stays marked even after it's finished.
- **Payroll report:** Corey (accountant) and admins see every location's status and hours per person per week and export all locations as one CSV. Regionals see their stores; managers see a banner on their dashboard.
- Export approved hours per pay period. The payroll provider and format are TBD. Build the export so the format can be added later without reworking timesheets.

### 12. Promo days *(proposed by Dustin, confirm scope with Robby)*
- Regional Managers enter promo days for their stores (Admins: any stores). Managers are alerted, the schedule grid highlights the day, and crew members see the promo on My schedule.
- *Decided by Dustin, Dec 10, 2026:* promos can be edited; optional rush window and extra-staff fields; no texts to crew; past and removed promos are kept.
- Full spec: **`docs/promos.md`**. Read it before building anything that touches promos, store hours/holidays alerts, or the employee schedule view.

---

## Build phases

Build in this order. Each phase should be usable on its own.

**Phase 1: Foundation**
Project setup, D1 schema and migrations, seed data (stores from `docs/stores.md`, sample people), phone sign-in, access levels and permission checks, audit log, team list.

**Phase 2: Replace When I Work** *(the goal for launch)*
Scheduling, time clock tablet, timesheets and punch fixes, time off, employee mobile view (my schedule, my time off, request time off), text notifications, payroll export, When I Work data import.

**Phase 3: Growth**
Reviews, raise-eligibility tracking, follow-ups, raise & promotion approvals.

**Phase 4: Performance**
Touchpoint import, report cards, insights, regional overview.

**Auto-schedule** *(built Dec 11, 2026 at Dustin's request; confirm with Robby)*: draft-week generator on the Schedule page, spec **`docs/auto-schedule.md`**, rules in `shared/autoSchedule.ts`. Store managers, regionals and admins can run it and change their store's rules. Report-card skill scores, busy days and the labor target are wired in once Touchpoint sales exist.

**Later ideas (don't build yet):** labor budget targets with live cost while scheduling; availability and shift-swap approvals; training progress by position.

---

## Open questions

Don't guess on these. Build so they're easy to fill in, and ask Robby when one blocks you.

1. **Break rules:** lengths, paid vs. unpaid, when required. (Stores are in AR, TN, MS.)
2. **Employees under 18:** whether there are any, and the hour limits that apply.
3. **Paid time off policy:** who earns it is settled (Store Managers and above). Still open: how much, carryover, and whether payroll already tracks balances.
4. **Overtime:** confirm over 40 hours/week; whether to warn before someone reaches it.
5. **Payroll provider and export format.** Pay period and deadline are settled (see Feature 11).
6. **Regional assignments** for each store. For now Nathan Maddox oversees all of them.
7. **Admin approval:** do Regional Managers' wage/role changes need Admin approval?
8. **Assistant Manager and Shift Leader access:** can they do anything beyond Crew (e.g., fix punches when the manager is away)?
9. ~~**Shift limits around opening hours.**~~ Decided Dec 10, 2026: 60 minutes each side, beyond that a warning (`docs/store-calendar.md`).
10. **When I Work export:** what can be exported and in what format.
11. **Touchpoint export:** need a real sample file.
12. **Report card weights and review/raise timing:** placeholders above.
13. **Launch date / When I Work renewal date.**
14. **Position colors:** the design system doesn't define colors for Window, Hot Bar, Middle, Line Buster, Floater yet. Look at the prototype's position colors (`p-win`, `p-hot`, `p-mid`, `p-lb`, `p-fl` classes) as a starting point, propose a set that fits the design system, and get Robby's OK. Short labels from the prototype: WIN, HOT, MID, LB, FLT.
