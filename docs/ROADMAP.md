# Crew roadmap: from the prototype to the real app

**Owner of this file:** Dustin Laster. **Approver:** Robby Myers.
**Last updated:** December 10, 2026

This file answers three questions: **what's done, what's waiting on Robby, and what comes next.** Update it whenever a branch is merged or a decision is made.

---

## How we work

1. **The prototype is the idea board.** `reference/Crew Scheduler.html` is where features were tried out. It's never copied as code.
2. **Specs carry the idea into the repo.** Each prototype feature gets a spec in `docs/` describing what it should do, with its open questions.
3. **Dustin works on a dated branch cut from the latest `main`**, named `dustin-MMDD` (`dustin-1210`, then `dustin-1211`). Each branch builds its own **Preview** with demo data.
4. **When a branch is done, it becomes a pull request into `main`.** Robby reviews it, answers the open questions, and merges what he approves. Merging to `main` deploys to the live site.
5. **After a merge,** apply any new migrations to the live database, tick items off below, and start the next dated branch from the new `main`.
6. The `feature/<name>` names in Step 2 are the order of work, not branch names.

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

### Merged to `main`
- [x] `test-dustin` (Dec 9, 2026): branch previews, weather, paid time off for Store Managers and above, Headquarters (self clock-in, day notes, time off, HQ timesheets), access changes, pay periods and the payroll deadline/report, crew see who's working, availability and preferences, the specs

### Merged to `main` from `dustin-1210` (Dec 11, 2026)
Each item's decisions are in its spec and in the decisions log below, marked "confirm with Robby".
- [x] Store calendar: regular hours, holidays, special hours, alerts (`store-calendar.md`)
- [x] Touchpoint Timecard Audit Log import: store hours now come from Touchpoint (`touchpoint-import.md`, timecards part)
- [x] Automatic follow-ups (Trainees every 2 weeks, Animals through Assistant Managers every 2 months, more than 3 late clock-ins in 30 days)
- [x] Raise checks: raises are based on performance; Recommend or Wait (with a note and a date)
- [x] Manager report: time as Trainee and turnover per Store Manager
- [x] Promo days (`promos.md`)
- [x] Schedule publishing deadlines (`schedule-deadlines.md`)
- [x] Shop report for regionals and admins, with revised thresholds (`shop-report.md`)
- [x] Attendance: late and no clock-in flags, the Attendance page, the attendance record (`attendance.md`)
- [x] Manager admin time with weekly regional approval and payroll (`manager-admin-time.md`)
- [x] Regional Managers are never texted
- Migrations 0005 to 0012 are on the live database. The deploy applied them a minute after the merge, so merging no longer needs a manual `db:migrate:remote`.

### On `dustin-1211`
- [x] Schedule fits the screen: all six days without sideways scrolling on 1024 px and wider, day headers pinned while scrolling, full width with the side menu shrunk to icons, one-line deadline notices
- [x] Side menu can be collapsed or expanded on any page, remembered per device (Schedule starts collapsed). New pattern beyond the design system's fixed 17rem sidebar: **needs Robby's OK**
- [x] Shop layout (Store settings → Shop layout): each shop picks one or two drive-thru windows and hot bars (Left and Right) and which of Middle, Line Buster and Floater it uses; the schedule offers only those positions (`shop-layout.md`). Migration 0013
- [x] Auto-schedule (`auto-schedule.md`): per-store on/off and Rules on the Schedule page, **Generate this week** (fill the gaps or replace), Draft ready summary with Undo, Auto marker on shifts. Store managers can change their own store's rules. Openers start 30 min before opening and closers stay 30 min after closing (adjustable). Works from availability, time off, preferences, store hours, promos and the shop layout; skill scores, busy days and the labor target wait for Touchpoint sales. Migration 0014. Demo: on at Caraway Road

### Specs still waiting for Robby's OK on scope
| Spec | What it is | Built? |
|---|---|---|
| `docs/store-calendar.md` | Hours, holidays, special hours, alerts | Approved Dec 10 |
| `docs/schedule-deadlines.md` | Two weeks ahead, each week due Saturday 7 PM | On `dustin-1210` |
| `docs/promos.md` | Promo days | On `dustin-1210` |
| `docs/attendance.md` | Late and no clock-ins, log or disregard | On `dustin-1210` |
| `docs/manager-admin-time.md` | Managers' time away from the shop | On `dustin-1210` (4 open questions use defaults) |
| `docs/shop-report.md` | Regional scorecard | On `dustin-1210` |
| `docs/touchpoint-import.md` | Touchpoint reports | Timecards on `dustin-1210`; sales next |
| `docs/auto-schedule.md` | Draft-week generator | Built on `dustin-1211` (Dustin asked Dec 11); confirm with Robby. Sales-based parts wait for Touchpoint |

---

## Pick up here (Dec 11, 2026)

`dustin-1210` is merged and `dustin-1211` is started (see "On `dustin-1211`" above).
- [ ] Each store manager sets their shop layout once (Store settings → Shop layout). Until they do, a shop uses the default: one Window, one Hot Bar, Middle, Line Buster and Floater.
- [ ] The `dustin-1211` preview uses the same `crew-preview-db`. Reload its demo data **once**, early in the day (one reload is about 42,000 of the 100,000 free daily D1 row writes; the limit resets at midnight UTC, 6 PM Central). See README "Previews" for pointing Wrangler at `crew-preview-db`.

**Next to build on `dustin-1211`:** Touchpoint sales (#7 below: Gross Revenue, All Options, bulk import, workload). **Needs the real Touchpoint export files from Dustin**, given directly and never committed (the repo is public). It unblocks report cards (#8), the regional overview's sales (#10), the shop report's sales trend and report card scores, and auto-schedule (#11).

**Small leftovers:**
- [ ] Store Timesheets don't show a manager's admin time (only the payroll report does). Decide whether they should.
- [ ] Promos: acknowledgement stats and auto-schedule use (`promos.md`).
- [ ] Regional overview loads some numbers one store at a time; batch them if it gets slow with 15 stores.
- [ ] Fine-tune the auto-schedule hard rules and weighted preferences (`auto-schedule.md`); check its guardrails match how managers really schedule.
- [ ] Review the manager dashboard and note what it still needs.

**Waiting on Robby (answers, not code):** the open questions in each spec, the admin time defaults (`manager-admin-time.md`), every decision below marked "confirm with Robby", and the Step 3 launch questions.

## Step 2: order of work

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
| Dec 11, 2026 | Shop layout: each shop sets one or two drive-thru windows and hot bars (Left and Right, set separately) and which of Middle, Line Buster and Floater it uses; store managers, regionals and admins can change it; the schedule offers only those positions; Left and Right share their base color and preferences; existing shifts keep old positions until edited | Dustin | shop-layout.md, CLAUDE.md feature 3 |
| Dec 11, 2026 | Build auto-schedule now (moved up from Later ideas). Store managers can change their own store's auto-schedule rules (regionals and admins too); openers start 30 min before opening and closers stay 30 min after closing, adjustable per store; no texts and nothing published by it | Dustin (confirm with Robby) | auto-schedule.md, CLAUDE.md |
| Dec 11, 2026 | Store settings: store managers see only Shop layout. Time clock tablets, payroll export, import, rules and the audit log are for Regional Managers and Admins (checked on the server too); store managers keep timesheets. HQ's payroll export is unchanged (admins and the HQ approver) | Dustin | ROADMAP |
