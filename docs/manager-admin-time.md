# Manager admin time

**Status:** proposed by Dustin Laster, December 2026. Robby still needs to confirm the scope.
**Source:** the prototype's **Admin time** page (store managers) and the "Manager admin time" panel on the Regional page in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.

**Why:** store managers do paid work away from the shop (ordering, interviews, bank runs, meetings, training). Today that time isn't recorded anywhere a regional manager can check. In-shop time still comes from **Touchpoint**, where managers clock in like everyone else. Admin time is clocked in **Crew** *(decided by Dustin, Dec 9, 2026; see CLAUDE.md feature 2)*.

**Related code in the repo:** HQ staff already clock in and out from their own devices with day notes (`worker/src/routes/hq.ts`). Admin time uses the same self clock-in from the manager's own phone or computer, not the store tablet.

---

## 1. Store manager: Admin time page

- Only the person with the **Manager** role at a store sees it.
- **Clock in for admin work:** a required "What are you working on?" note, then **Clock in**.
- While clocked in: "**On the clock since 9:15 AM**." The note can still be edited, and there's a **Clock out** button.
  - If they're still clocked in from an earlier day: "You're still clocked in from Tue, Dec 8. Set the time you actually finished," with a button to fix the clock-out time.
- **Weekly table, Monday through Sunday** (admin time can happen on Sunday even though stores are closed):
  - For each day: entries with in, out, total hours and notes, plus a daily total
  - **+ Add** for past days to add time they forgot to clock
  - Tap an entry to edit or delete it
  - Tags: "**Overlaps in-store time**" when an entry overlaps an imported Touchpoint shift by more than 5 minutes, and "**Added Dec 10**" when it was entered more than a day later
- **Weekly totals:** admin hours, days with admin time, in-shop hours (from the Touchpoint import) and the combined total. If that week's Touchpoint timecards aren't imported yet, say so instead of showing 0.
- Week navigation: previous, next (not past this week) and "This week".

**Rules when saving:**
- A clock-in time is required. Clock-out must be after clock-in.
- No future days. Today's times can't be later than now.
- Clock-out can be left empty only for today (still working).
- Only one open entry at a time. Entries on the same day can't overlap.
- A note is required.

## 2. Weekly approval by the Regional Manager

- Each manager's week has a status: **No admin time / Still clocked in / This week · approve after it ends / Waiting for regional manager / Approved by [name] on [date]**.
- The Regional page shows a **Manager admin time** panel with "**N to approve**". Each row shows the manager, store, week and admin hours, with **Review & approve** or **View**.
- The review screen shows the same weekly table and totals, read-only, and an **Approve week** button.
- **Changing or deleting time in an approved week sends it back for approval.** The manager is told: "The week goes back to your regional manager for approval."

## 3. Payroll

- Approved admin time is added to the manager's hours for the pay period and appears in the payroll report and export (CLAUDE.md feature 11).
- Proposed: unapproved admin time at the payroll deadline is treated like an unapproved timesheet. It's flagged, and the regional manager is reminded.

---

## Data (suggested)

```
admin_time          id, user_id, store_id, business_date, in_at, out_at (nullable),
                    note, created_at, updated_at, deleted_at

admin_time_weeks    user_id, week_start, approved_by, approved_at
```

Every create, edit, delete and approval is audit-logged (punch-like data).

## Open questions

1. Should **Assistant Managers** (or Shift Leaders) also be able to log admin time?
2. Does admin time count toward the **40-hour overtime warning**?
3. Is admin time paid at the **same rate** as in-store time?
4. Approval deadline: by the payroll deadline (Tuesday noon of payday week)?
