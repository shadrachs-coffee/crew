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
- [x] Phase 2: Replace When I Work (schedule builder, tablet time clock, timesheets, time off, employee views, texts, payroll export, When I Work import)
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
| 1 | `feature/store-calendar` | store-calendar.md | — | Hours, holidays and alerts are used by almost everything else |
| 2 | `feature/schedule-deadlines` | schedule-deadlines.md | — | Small; enforces the company standard from day one |
| 3 | `feature/promos` | promos.md | 1 | Reuses the alert system from #1 |
| 4 | `feature/attendance` | attendance.md | time clock (done) | Uses Crew's own punches; useful right at launch |
| 5 | `feature/admin-time` | manager-admin-time.md | — | Needed for accurate manager payroll |
| 6 | `feature/touchpoint-import` | touchpoint-import.md | — | Starts Phase 4; loads sales and drink-mix history |
| 7 | `feature/report-cards` | CLAUDE.md feature 8 | 6 | Grades by position, heat map, best crew |
| 8 | `feature/shop-report` | shop-report.md | 1, 2, 4 (6 for trends) | Pulls the numbers from all of the above |
| 9 | `feature/regional-overview` | CLAUDE.md feature 9 | 6 | Sales and labor per store |
| 10 | `feature/auto-schedule` | auto-schedule.md | 1, 3, 6, 7 + Robby's OK | Needs hours, promos, sales and skill scores to work well |

Items 1, 2, 4 and 5 don't depend on each other and could be built in parallel by different people.

## Step 3: ready to switch off When I Work

These are CLAUDE.md open questions that block launch, not features:
- [ ] Break rules (AR, TN, MS)
- [ ] Employees under 18 and their hour limits
- [ ] Payroll provider and export format
- [ ] Shift limits around opening hours (the prototype used 60 minutes; see store-calendar.md)
- [ ] Position colors approved
- [ ] Real Twilio texts switched on (`AUTH_MODE = "twilio"`), and admin phone numbers updated
- [ ] Real team data imported from When I Work
- [ ] Launch date / When I Work renewal date

---

## Decisions log

| Date | Decision | By | Where |
|---|---|---|---|
| Dec 9, 2026 | Auto-schedule never schedules outside someone's availability | Dustin | auto-schedule.md |
| Dec 9, 2026 | Hand-built shifts outside availability stay a warning, not a block | Dustin | auto-schedule.md, CLAUDE.md feature 3 |
