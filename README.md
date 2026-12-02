# Crew

Shadrach's Coffee's internal app for scheduling, the time clock, time off, and team growth. See `CLAUDE.md` for the product spec.

**Live (demo data):** https://crew.robby-184.workers.dev
**Store tablet:** https://crew.robby-184.workers.dev/kiosk

## What's built

| Phase | Status |
|---|---|
| 1. Foundation: D1 schema + migrations, seed data (15 stores), phone sign-in, access levels, server-side permission checks, audit log, team list | Done |
| 2. Replace When I Work: schedule builder (hybrid shifts, coverage, 40h warning, copy/clear/publish, 13 weeks), time clock tablet (PIN), timesheets + punch fixes, time off, employee views, text notifications, payroll export, When I Work team import | Done (see open questions) |
| 3. Growth: reviews, raise eligibility, follow-ups, raise & promotion approvals | Done (report card shows a placeholder until Phase 4 data exists) |
| 4. Performance: Touchpoint import, report cards, insights, regional sales overview | Not started. The regional overview shows open items and scheduled labor for now. |

## Demo mode

`AUTH_MODE` is `"demo"` in `wrangler.jsonc`: no texts are sent, the sign-in code is shown on screen, and texts that would go out are logged under **Settings → Text log**. The sign-in page lists demo accounts for each access level.

All people except the six admins are **sample data** (including the three regional managers and their store assignments). Admin phone numbers are placeholders (`(555) 010-01xx`); update them under **Team → Admins & regionals** before switching on real texts.

Demo PINs at every store: `1001` (manager) through `1012` (newest trainee).

## Switching on real texts (Twilio)

```bash
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put TWILIO_VERIFY_SID
npx wrangler secret put TWILIO_FROM_NUMBER
```

Then set `"AUTH_MODE": "twilio"` in `wrangler.jsonc` and deploy. This also turns off the demo-accounts list.

## Local development

```bash
npm install
npm run db:migrate:local
npm run seed:build && npm run db:seed:local
npm run dev            # http://localhost:5173 (Vite + the Worker in workerd, local D1)
npm test               # business-rule tests
npm run typecheck
```

`.dev.vars` holds the local `PIN_PEPPER`. It's not committed.

## Deploy

Crew runs in the Shadrach's Cloudflare account (robby@shadrachscoffee.com). Cloudflare Workers Builds deploys automatically on every push to `main`, with these build settings (Workers & Pages → crew → Settings → Build):

- Build command: `npm run build`
- Deploy command: `npx wrangler d1 migrations apply crew-db --remote && npx wrangler deploy`

To deploy by hand instead:

```bash
npm run db:migrate:remote
npm run deploy
```

Re-seeding production (`seed:build` + `db:seed:remote`) **replaces all data**. The seed's PIN hashes must use the production `PIN_PEPPER` secret (`PIN_PEPPER=... npm run seed:build`). If that value is lost, set a new secret and reset PINs from the Team page.

## Layout

```
shared/        rules used by both API and UI (permissions, scheduling, punch math, review timing) — tested in test/
worker/src/    Hono API on Cloudflare Workers; db/schema.ts is the Drizzle schema
migrations/    D1 migrations (generate with `npm run db:generate`; never edit an applied one)
web/src/       React frontend (pages/, ui/kit.tsx = design-system components)
seed/          seed generator (stores come from docs/stores.md)
```

## Notes and decisions

- **Times:** punches and shifts are stored as UTC epoch ms; the store's `timezone` column drives display. Business dates are `YYYY-MM-DD` in store time.
- **PINs** are HMAC-hashed with a server secret so they can be unique per store without being stored in plain text. Tablets are registered with a long-lived device cookie; a manager can revoke them.
- **Audit log:** wage/role/access changes, PIN resets, punch adds/edits/deletes (each needs a reason), time-off decisions, raise decisions, timesheet approvals, schedule publishes, settings changes, device registrations, payroll exports. Kiosk punches themselves are not audit rows; the punch record carries its source and tablet.
- **Rules are settings, not code:** review/raise timing, 12-hour max, 13 weeks ahead, overtime threshold, before-open/after-close limits, paid breaks default, missed-punch threshold, admin approval for regionals' changes, report-card visibility. Admins edit them under Settings → Rules.
- **Payroll formats** are pluggable (`PAYROLL_FORMATS` in `worker/src/routes/timeclock.ts`). Only approved timesheet weeks export.
- **When I Work import** maps columns loosely (`TEAM_COLUMNS` in `worker/src/routes/misc.ts`). Edit the lists once a real export is available.
- **Missed punches:** an hourly cron texts the store manager when a clock-in passes the missed-punch threshold without a clock-out.
- **Auto-schedule** (`shared/autoschedule.ts`, tested in `test/autoschedule.test.ts`) is plain code, not AI: the same rules and team always give the same week. It fills opening and closing crews first (a Shift Leader or above on each), then morning-rush and uncovered-position shifts while under the hours limit, then trades part of a shift so managers/AMs work every position. Rules are saved per store (`schedule_rules` table); the same checker shows rule warnings after hand edits. Labor %, availability, favorite positions and requested hours need data Crew doesn't have yet.
- **Position colors** (`--pos-*` in `web/src/styles.css`) are a proposal based on the prototype, pending approval (open question 14).
