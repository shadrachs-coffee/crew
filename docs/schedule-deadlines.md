# Schedule publishing deadline

**Status:** proposed by Dustin Laster, December 2026. **Built on `dustin-1210`** (Dec 10, 2026): overdue and next-due banners (Dashboard and Schedule), first publish / publish count / edit count / active build time per week, the 24-hour reminder text, late logging, a Late mark on the dashboard's week strip, and overdue counts plus "published on time, last 8 weeks" on the regional overview. The rest of §4 waits for `docs/shop-report.md`. Robby still needs to confirm the scope.
**Source:** the deadline banners and shop report in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.

## The company standard

- **Two weeks of schedules are always published ahead.**
- **Each new week must be published by Saturday at 7:00 PM, 9 days before that week starts.** Example: the week of Mon, Dec 21 is due Sat, Dec 12 at 7 PM.
- Times are store-local (America/Chicago).

Make both numbers settings, not hard-coded values (suggested: `scheduling.publishDaysBefore = 9`, `scheduling.publishDeadlineMinutes = 19 * 60`).

---

## 1. Store manager: deadline banner

At the top of the Dashboard and the Schedule page:

- **Overdue** (red): "**Schedule overdue.** Week of Dec 21 was due Sat, Dec 12 at 7pm. Standard: two weeks published ahead, each new week by Saturday at 7pm." with an **Open week** button. If several weeks are overdue, list them all.
- **Next due:** "**Next schedule due: week of Dec 28.** Publish by Sat, Dec 19 at 7pm · 3 days 4 hr left." with a **Build it** button.
  - Within 48 hours of the deadline, the banner turns into the strong (red-bordered) style.

## 2. On time vs late

- A week counts as **on time** if it was first published at or before its deadline.
- Re-publishing after edits doesn't change the original publish time, but the number of publishes is recorded.
- Record for each store and week: first published at, published by, number of publishes, number of edits, and **active build time** (minutes spent editing that week; gaps over 10 minutes don't count).

## 3. Notifications (proposed)

- Text the store manager **24 hours before** the deadline if the week isn't published.
- At the deadline, if it still isn't published: log it as late (audit log) and text the store's Regional Manager. This matches how payroll lateness already works in the repo (`pay_period_notices`).

## 4. Regional view

Covered in `docs/shop-report.md`: weeks past the deadline, % published on time, average days published before the week starts, next deadline, and build time.

---

## Data (suggested)

Add to the existing `weeks` table: `first_published_at`, `first_published_by`, `publish_count`, `edit_count`, `build_minutes`. Add a `schedule_notices` table (or reuse `pay_period_notices`) so each reminder and late notice is sent only once.

## Open questions

*Decided by Dustin Laster, Dec 10, 2026 (confirm with Robby):*

1. ~~Confirm the rule?~~ **Yes:** Saturday 7 PM, 9 days before the week starts, for every store. Both numbers are admin settings.
2. ~~Text the Regional Manager when late?~~ **No, report only.** A late week is logged (audit log `late` on `schedule_week`, plus `schedule_notices`) and shows on the regional overview (and later the shop report). The store manager still gets the reminder text 24 hours before.
3. ~~Block publishing past the deadline?~~ **No.** Publishing always works; a late week stays marked late because on time is judged by the first publish.

Build notes: a week that has never been published counts as overdue from the current week on. Late notices are only logged for deadlines that passed within the last 7 days, so turning the feature on doesn't log old weeks. The on-time rate only counts weeks that exist in Crew (weeks from before a store used Crew are skipped). Migration 0009 backfills the first publish from the audit log.
