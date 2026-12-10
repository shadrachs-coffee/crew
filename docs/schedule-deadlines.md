# Schedule publishing deadline

**Status:** proposed by Dustin Laster, December 2026. Robby still needs to confirm the scope.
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

1. Confirm **9 days before, Saturday 7 PM** as the rule for every store.
2. Should a late schedule **text the Regional Manager**, or only show up in the shop report?
3. Should publishing be **blocked** past the deadline? (Recommended: no. Always allow publishing, just mark it late.)
