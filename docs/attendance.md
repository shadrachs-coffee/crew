# Attendance: late clock-ins and no-shows

**Status:** proposed by Dustin Laster, December 2026. Robby still needs to confirm the scope.
**Source:** the prototype's **Attendance** page in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.

**Important difference from the prototype:** the prototype read clock-ins from Touchpoint, because it had no time clock. The repo has its own time clock (store tablet + PIN), so **Crew's own punches are the source.** Touchpoint timecards only matter for history before launch (`docs/touchpoint-import.md`).

---

## 1. What gets flagged

Each **published** shift is checked against the employee's punches that day:

- **Late:** the clock-in is more than the **grace period** (default **5 minutes**) after the scheduled start. "Clocked in 12 min late on Sat, Nov 28 (scheduled 5:30a, clocked in 5:42a)."
- **No clock-in:** there's no clock-in within 2 hours before to 4 hours after the scheduled start, and the shift has started more than the grace period ago.
  - The prototype only flagged a no clock-in on days when the store had punches, so a missing data import didn't flag everyone. With Crew's own clock this guard isn't needed, but skip days when the store was closed.
- **Not flagged:** days with approved time off, and anyone clocked in on time.
- Each person, day and shift start is flagged **once**. Re-checking doesn't create duplicates.

When to check: proposed every 15 minutes during store hours, plus once after close.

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

## 4. Timecard problems (already partly in the repo)

The prototype also listed **timecard flags**: missed clock-outs (fix before payroll), shifts entered after the fact and shifts edited later. The repo already handles missed punches and audit-logs punch edits. Keep showing those on the Attendance page so managers have one place for time problems.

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

1. **Grace period:** 5 minutes?
2. Should a **no clock-in** text the manager right away?
3. Should employees see their own attendance log?
4. How long are records kept? (The view shows 90 days; the data could be kept for good.)
5. Should a late flag also be created when someone **clocks out early** or **comes back late from a break**?
