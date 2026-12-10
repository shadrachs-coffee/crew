# Crew roadmap: from the prototype to the real app

**Owner of this file:** Dustin Laster. **Approver:** Robby Myers.
**Last updated:** December 9, 2026

This file answers three questions: **what's done, what's waiting on Robby, and what comes next.** Update it whenever a branch is merged or a decision is made.

---

## How we work

1. **The prototype is the idea board.** `reference/Crew Scheduler.html` is where features were tried out. It's never copied as code.
2. **Specs carry the idea into the repo.** Each prototype feature gets a spec in `docs/` describing what it should do, with its open questions.
3. **`test-dustin` is Dustin's working branch.** It holds the specs plus the features Dustin has built so far. It builds its own **Preview** with demo data.
4. **Robby reviews `test-dustin`** (a pull request into `main`), answers the open questions, and merges what he approves.
5. **After that, one feature = one branch** from `main`, named `feature/<name>`. Build it, check the preview, open a pull request, and Robby merges it. Pushing to `main` deploys to the live site.
6. **When a branch is merged,** tick it off below and move on to the next one.

**Rules**
- Never commit real employee data, wages or Touchpoint exports. **The repo is public.**
- Decisions go in the spec (marked *decided by … on …*) so the next session doesn't ask again.
- If a spec and CLAUDE.md disagree, CLAUDE.md wins until Robby updates it.

---

## Where things stand

### On `main` (live)
- [x] Phase 1: Foundation (schema, sign-in, access levels, audit log, team)
- [x] Phase 2: Replace When I Work (schedule builder, tablet time clock *(no longer the store clock; see the Dec 9 decision below)*, timesheets, time off, employee views, texts, payroll export, When I Work import)
- [x] Phase 3: Growth (reviews, raises, follow-ups, raise & promotion approvals)
- [x] Moved to the Shadrach's Cloudflare account

### On `test-dustin` (built, waiting for Robby's review)
- [x] Branch previews with their own demo database
- [x] Weather forecast on the schedule
- [x] Paid time off limited to Store Managers and above
- [x] Headquarters location: self clock-in, day notes, recorded time off, HQ timesheets approved by the accountant
- [x] Access changes: three admins, Nathan as regional manager, HQ staff see only My week and Time off
- [x] Pay periods, the Tuesday-noon payroll deadline and the all-locations payroll report with wages
- [x] Crew can see everyone working this week
- [x] Availability (up to 3 blocks a day) and position & shift preferences
- [x] Prototype reference updated to the latest version (`reference/Crew Scheduler.html`)

### Specs written on `test-dustin` (waiting for Robby's OK on scope)
| Spec | What it is | Prototype status |
|---|---|---|
| `docs/store-calendar.md` | Per-weekday hours, holidays, special hours, regional alerts with "Got it" | Built |
| `docs/schedule-deadlines.md` | Two weeks ahead, each week due Saturday 7 PM; overdue banners | Built |
| `docs/promos.md` | Promo days: alerts, schedule badges, crew view | Built |
| `docs/attendance.md` | Late clock-ins and no-shows, log or disregard, 90-day record | Built (from Touchpoint) |
| `docs/manager-admin-time.md` | Managers clock time worked outside the shop; regional approves weekly | Built |
| `docs/touchpoint-import.md` | Real Touchpoint reports, bulk import, station workload, measured pace | Built and tested on real #101 data |
| `docs/shop-report.md` | Regional scorecard of each manager and store | Built |
| `docs/auto-schedule.md` | Draft-week generator with rules | Built; rules still being tuned |

---

## Step 1: finish `test-dustin` and hand it to Robby

- [ ] Fine-tune the auto-schedule hard rules and weighted preferences (update `docs/auto-schedule.md`)
- [ ] Check the guardrails in the spec match how managers really schedule
- [ ] Review the manager dashboard and note what it still needs (add to the right spec, or start a new one)
- [ ] Read through every spec once and answer any open questions you already know
- [ ] Open a pull request from `test-dustin` into `main` and ask Robby to review it
- [ ] Robby: approve or adjust each spec, answer the open questions, merge

## Step 2: build, one branch at a time (after Robby merges)

Suggested order. Each one says what it needs first.

| # | Branch | Spec | Needs first | Why this order |
|---|---|---|---|---|
| 1 | `feature/touchpoint-timecards` **(timecard import built on `dustin-1210`)** | touchpoint-import.md (Timecard Audit Log part) | — | **Store hours come from Touchpoint**, so timesheets and payroll for store staff depend on this import |
| 2 | `feature/store-calendar` | store-calendar.md | — | Hours, holidays and alerts are used by almost everything else |
| 3 | `feature/admin-time` **(built on `dustin-1210`; open questions use defaults)** | manager-admin-time.md | 1 | Managers' Crew clock-in for admin work; checks for overlap with Touchpoint hours |
| 4 | `feature/schedule-deadlines` **(built on `dustin-1210`; full regional numbers wait for the shop report)** | schedule-deadlines.md | — | Small; enforces the company standard from day one |
| 5 | `feature/promos` **(built on `dustin-1210`; acknowledgement stats and auto-schedule use still to build)** | promos.md | 2 | Reuses the alert system from #2 |
| 6 | `feature/attendance` **(built on `dustin-1210`)** | attendance.md | 1 | Checks Touchpoint clock-ins against the published schedule |
| 7 | `feature/touchpoint-sales` | touchpoint-import.md (Gross Revenue, All Options, bulk import, workload) | 1 | Starts Phase 4: sales and drink-mix history |
| 8 | `feature/report-cards` | CLAUDE.md feature 8 | 7 | Grades by position, heat map, best crew |
| 9 | `feature/shop-report` **(built on `dustin-1210`; sales trend and report card scores show "No data" until their sources exist)** | shop-report.md | 1, 2, 4, 6 (7 for trends) | Pulls the numbers from all of the above |
| 10 | `feature/regional-overview` | CLAUDE.md feature 9 | 7 | Sales and labor per store |
| 11 | `feature/auto-schedule` | auto-schedule.md | 2, 5, 7, 8 + Robby's OK | Needs hours, promos, sales and skill scores to work well |

Items 1, 2 and 4 don't depend on each other and could be built in parallel by different people.

## Step 3: ready to switch off When I Work

These are CLAUDE.md open questions that block launch, not features:
- [ ] Break rules (AR, TN, MS)
- [ ] Employees under 18 and their hour limits
- [ ] Payroll provider and export format
- [x] Shift limits around opening hours: 60 minutes each side (decided Dec 10)
- [ ] Position colors approved
- [ ] Real Twilio texts switched on (`AUTH_MODE = "twilio"`), and admin phone numbers updated
- [ ] Real team data imported from When I Work
- [ ] Touchpoint timecard import running on a regular schedule (who imports, how often) so payroll has every day
- [ ] Robby decides what to do with the store tablet kiosk (remove it or reuse it)
- [ ] Launch date / When I Work renewal date

---

## Decisions log

| Date | Decision | By | Where |
|---|---|---|---|
| Dec 9, 2026 | Auto-schedule never schedules outside someone's availability | Dustin | auto-schedule.md |
| Dec 9, 2026 | Hand-built shifts outside availability stay a warning, not a block | Dustin | auto-schedule.md, CLAUDE.md feature 3 |
| Dec 9, 2026 | Store crew and managers clock in on **Touchpoint** in the shop; HQ always uses **Crew's** clock-in; managers use Crew's clock-in for admin work outside the shop. The store tablet kiosk is not the store time clock | Dustin (confirm with Robby) | CLAUDE.md feature 2, attendance.md, touchpoint-import.md, manager-admin-time.md, shop-report.md |
| Dec 10, 2026 | Store calendar: 60-min shift limits around store hours (warning past that); closures and special hours text store managers; holidays can be set for all stores at once; shifts on closed days are flagged, not removed | Dustin | store-calendar.md, CLAUDE.md feature 3 |
| Dec 10, 2026 | Automatic follow-ups: new hires at 2 weeks and 1 month; Animals, Shift Leaders and Assistant Managers every 2 months; anyone with more than 3 late clock-ins (over 5 min) in 30 days, counted from the Touchpoint timecard import | Dustin | CLAUDE.md feature 5, attendance.md |
| Dec 10, 2026 | Trainees get a follow-up every 2 weeks while they're a Trainee (replaces the new-hire 2-week and 1-month ones for Trainees) | Dustin | CLAUDE.md feature 5 |
| Dec 10, 2026 | Manager report for regionals and admins: time as Trainee and turnover per Store Manager; deactivating someone now asks for their last day and why they left | Dustin | CLAUDE.md feature 9 |
| Dec 10, 2026 | Removed the 2-week and 1-month new-hire follow-ups; the Trainee 2-week check-in covers new people | Dustin | CLAUDE.md feature 5 |
| Dec 10, 2026 | Shop report: Regional Managers and Admins only (store managers don't see their own); Copy summary, no automatic weekly send; its own page under My stores; thresholds in `settings.shopReport` | Dustin | shop-report.md, CLAUDE.md feature 9 |
| Dec 10, 2026 | Shop report thresholds revised: rates per team member or punch, response times rated from 3 items, raises overdue only 30 days after eligible with no decision, holiday/closure/promo weeks skipped, sales vs the 4-week average, build time shown but not rated, stores New for their first 4 weeks | Dustin | shop-report.md |
| Dec 10, 2026 | Raises are based on performance, not time: "raise-eligible" replaced by Raise check follow-ups (recommend, or Wait with a note and a date that creates the next one; denial creates one 60 days out; store managers' go to the regional; nearby check-ins folded in; 3+ Waits in a row on the shop report). Migration 0010 | Dustin | CLAUDE.md feature 5, shop-report.md |
| Dec 10, 2026 | Regional Managers never get texts. Everything for them is in Crew (nav counts, Regional page, reports). Removed: late-payroll text, new raise request text, admin-time reminder | Dustin | CLAUDE.md features 10, 11 |
| Dec 10, 2026 | Attendance: 5-minute grace, no text for a no clock-in, crew don't see their record in v1, records kept for good (90 days shown), early clock-outs and break returns not flagged yet. Attendance page built; migration 0011 | Dustin | attendance.md, CLAUDE.md feature 2 |
| Dec 10, 2026 | Schedule deadlines: every store publishes each week by Saturday 7 PM, 9 days before it starts; a late week is logged and reported, with no text to the regional (the store manager still gets a reminder 24 hours before); publishing is never blocked | Dustin | schedule-deadlines.md, CLAUDE.md feature 3 |
| Dec 10, 2026 | Promo days: admins can pick any stores; promos can be edited (managers get an "updated" alert); optional rush window and extra-staff fields; no texts to crew; past and removed promos are kept | Dustin | promos.md, CLAUDE.md feature 12 |
