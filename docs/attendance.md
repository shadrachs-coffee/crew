# Attendance: late clock-ins and no-shows

**Status:** proposed by Dustin Laster, December 2026. Robby still needs to confirm the scope. **Built on `dustin-1210`** (Dec 10, 2026): late and no clock-in flags after each Touchpoint timecard import, the **Attendance** page (To review / Logged / Disregarded / Record / Timecard problems), log and disregard with Undo, the attendance record with manual notes, and the shop report's review times. Rules in `shared/attendance.ts`; checks in `worker/src/lib/attendance.ts`; API in `worker/src/routes/attendance.ts`.
**Source:** the prototype's **Attendance** page in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.

**Source of clock-ins** *(decided by Dustin, Dec 9, 2026)*: store employees and managers clock in on **Touchpoint** in the shop, so attendance is checked against the **Touchpoint Timecard Audit Log import** (`docs/touchpoint-import.md`), the same way the prototype does it. Crew's own clock-ins (HQ staff and managers' admin time) aren't scheduled shifts and aren't checked for lateness.

Because the data arrives by import rather than live, flags appear **after each import**, not in real time. Import at least weekly (Touchpoint allows 7 days per pull). Daily imports would make it close to live.

---

## 1. What gets flagged

Each **published** shift is checked against the employee's punches that day:

- **Late:** the clock-in is more than the **grace period** (default **5 minutes**) after the scheduled start. "Clocked in 12 min late on Sat, Nov 28 (scheduled 5:30a, clocked in 5:42a)."
- **No clock-in:** there's no clock-in within 2 hours before to 4 hours after the scheduled start, and the shift has started more than the grace period ago.
  - Only flag a no clock-in on days that have Touchpoint timecards imported for that store, so a missing import doesn't flag everyone. Skip days when the store was closed.
- **Not flagged:** days with approved time off, and anyone clocked in on time.
- Each person, day and shift start is flagged **once**. Re-checking doesn't create duplicates.

When to check: right after each Timecard Audit Log import, for the dates it covers. Re-importing the same dates re-checks them without duplicating flags.

## 2. Manager review: Attendance page

Tabs: **To review / Logged / Disregarded**, with counts.

Each flag shows: name, **Late** or **No clock-in** tag, date, scheduled time, clock-in time and minutes late. Two actions:

**Log to record**
- Shows scheduled time, clock-in time, minutes late, and how many entries the person has in the **last 90 days**.
- The **log entry** is written automatically and can be edited before saving. It can't be empty.
- Optional **manager comment**, e.g. "Second late arrival this month, discussed with employee."
- It's added to the employee's attendance record, and the flag moves to **Logged**.

**Disregard**
- Reason (required): Manager approved a later start / Shift swap or change not in schedule / Clock problem / Forgot to clock in, verified on time / Other.
- **Explanation** (required, at least 5 characters), kept with the flag.
- Nothing is added to the employee's record, and the flag moves to **Disregarded** with who disregarded it and why.

## 3. Attendance record

- **Attendance log, last 90 days:** everyone with entries, sorted by count, showing their last entry date and an **Open log** button.
- The log shows each entry's date, type (Late / No clock-in / Note), text, comment, who logged it and when.
- Managers can **add a note manually** with a date and text, e.g. "Left 30 min early without approval."
- Managers and above only. Crew members don't see attendance records in v1 (make this a permission setting, like report cards).
- Proposed: show the 90-day count on the report card and the raise/promotion review screen.

## 4. Timecard problems

The Timecard Audit Log import also produces **timecard flags**: missed clock-outs (fix before payroll), shifts entered after the fact, and shifts edited later (`docs/touchpoint-import.md`). Show them on the Attendance page so managers have one place for time problems. Missed clock-outs have to be fixed in Touchpoint (the source of truth for in-shop hours) and then re-imported, or corrected in Crew with a reason (see the open question in `docs/touchpoint-import.md`).

## 5. Shop report

Feeds `docs/shop-report.md`: late clock-ins reviewed within N days, flags waiting 2+ days, logged vs disregarded counts, and late clock-ins per week.

---

## Data (suggested)

```
attendance_flags   id, store_id, user_id, shift_id, business_date,
                   scheduled_start_min, scheduled_end_min, clock_in_at (nullable),
                   minutes_late, type ('late' | 'no_show'),
                   status ('open' | 'logged' | 'dismissed'),
                   dismiss_reason, dismiss_note, decided_by, decided_at, found_at
                   unique (user_id, business_date, scheduled_start_min)

attendance_log     id, user_id, store_id, business_date,
                   type ('late' | 'no_show' | 'manual'), text, comment,
                   source_flag_id, created_by, created_at
```

Store `attendance.graceMinutes` (default 5) in settings. Audit-log every log and disregard.

## Open questions

*Decided by Dustin Laster, Dec 10, 2026 (confirm with Robby):*

1. ~~Grace period~~ **5 minutes**, in `settings.followUps.lateGraceMinutes` (one setting for flags and the late follow-up).
2. ~~Text for a no clock-in?~~ **No text.** Flags only appear after an import, often days later. They show on the dashboard ("Attendance to review"), the nav count and the Attendance page.
3. ~~Employees see their own log?~~ **Not in v1.** Managers and above only. Add a permission setting when a crew view is built.
4. ~~How long are records kept?~~ **For good.** The page shows 90 days, with "Show older entries" on each person's record.
5. ~~Early clock-outs and late returns from break?~~ **Not yet.** Late clock-ins and no clock-ins only; managers can add a note for leaving early.

Build notes:
- A re-import re-checks its days without losing anything: flags that still apply are kept (so "found" dates and review times stay true), a corrected clock-in updates an open flag, open flags that no longer apply are removed, and reviewed flags are never changed.
- **Undo** moves a logged or disregarded flag back to To review and takes its entry off the record (audit-logged).
- A store manager's own flags and record aren't shown to them; their regional manager reviews them (like raise checks).
- No clock-ins don't count toward the "more than 3 late clock-ins" follow-up; disregarded flags don't count anywhere.
- The shop report rates review time (found → logged or disregarded, still-waiting counted up to now, from 3 flags in 90 days) and flags waiting 2+ days.
- Data as built: `attendance_flags` (kind late / no_show, nullable clock-in, disregard reason and note, decided by/at) and `attendance_log` (late / no_show / note), migration 0011.
