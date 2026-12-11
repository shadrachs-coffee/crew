# Store calendar: hours, holidays, special hours and regional alerts

**Status:** approved (merged Dec 10, 2026). Built on `dustin-1210`.
**Source:** the prototype's **Hours & events** page (regional managers) and **Store calendar** page (store managers) in `reference/Crew Scheduler.html`. Use it for behavior only. Don't copy its code.
**Needed by:** `docs/promos.md` (promo alerts use the same alert system), `docs/auto-schedule.md` (builds around these hours) and `docs/schedule-deadlines.md`.

What the repo has today: `stores` has one weekday open/close and one Saturday open/close. There are no per-weekday hours, holidays, closures, special hours or alerts.

---

## 1. Regular hours (per store, per weekday)

- Regional Managers (for their stores) and Admins set **open / opens / closes for Monday through Saturday**. Sunday always shows "Closed every Sunday" and can't be changed.
- Times are in 15-minute steps. Closing must be after opening.
- Unchecking "Open" for a day marks that weekday as a regular closed day (label: "Regular day closed").
- **Apply to all my stores** copies the same hours to every store the regional manager oversees.
- Saving creates an alert for the store manager **only if something changed**, listing each change: "Regular store hours changed: Mon 5:30 AM–10:00 PM → 6:00 AM–10:00 PM; Sat …"
- Default for new stores: Mon–Sat 5:30 AM–10:00 PM.

## 2. Holidays, days off and special hours

Regional Managers (and Admins) add these ahead of time:

| Field | Rules |
|---|---|
| Name | Required, e.g. "Christmas Day" |
| Type | **Closed all day** or **Special hours** |
| First day / last day | Required. Today or later, at most one year ahead. Last day ≥ first day |
| Opens / closes | Required for special hours. Closing after opening |
| Note for managers | Optional, e.g. "Close at 2p. Last drinks at 1:45p." |
| Stores | One or more of the user's stores |

- Saving alerts every manager at the chosen stores, e.g. "Christmas Eve (Thu, Dec 24): special hours 5:30a–2p. Close at 2p. Last drinks at 1:45p."
- **Remove** alerts them too: "Removed: [name] ([dates]). The store keeps its regular hours those days."
- If several entries cover the same day, the most recent one wins.

**How a day's hours are worked out:** Sunday → closed. Otherwise use the regular weekday hours, then apply a holiday/special-hours entry if there is one (closed, or the special open/close times).

## 3. Shift limits around store hours

- Shifts can start up to **60 minutes before opening** and end up to **60 minutes after closing** for prep and cleanup. *(The prototype's answer to CLAUDE.md open question 9. The repo has `minutesBeforeOpen` / `minutesAfterClose` set to null; set both to 60 if Robby agrees.)*
- A hand-built shift that goes further outside store hours gets a warning: "The store is open 5:30 AM–2:00 PM that day (Christmas Eve), and this shift goes more than 60 min outside that."
- **Shifts on a closed day can't be added.** The schedule cell shows "Store closed".
- If hours change after shifts were built, the manager's calendar panel shows: "**N scheduled shifts fall on a closed day or outside store hours.** Fix them before publishing," with a button for each affected week.

## 4. Where hours show up

- **Schedule grid header** for each day: that day's hours, or "Closed · Christmas Day" in red. Special-hours days show the name. Promo days show a PROMO badge (see `docs/promos.md`).
- **Shift editor:** "Store hours Thu: 5:30 AM–2:00 PM · Christmas Eve".
- **Employee My schedule:** "Store closed · Christmas Day", or "**Christmas Eve:** store open 5:30 AM–2:00 PM".
- **Auto-schedule** builds that day's opening and closing crews from these hours (`docs/auto-schedule.md`).
- **Store managers** see a read-only **Store calendar**: regular hours, upcoming holidays and special hours, upcoming promos, and the note "Set by your regional manager."

## 5. Regional alerts (shared by hours, holidays, special hours and promos)

- An alert has: store, kind (Store hours / Closed / Special hours / Promo day / Removed), text, related date, who sent it, when.
- Store managers see unread alerts at the top of their **Dashboard** in a "Store calendar" panel with "**N new from your regional manager**":
  - **Got it** acknowledges it (record who and when)
  - **Open week** jumps to the week the alert is about
- The panel also lists everything **coming up in the next 30 days**: CLOSED, SPECIAL HOURS and PROMO.
- The schedule builder shows a banner while any alerts are unread: "N new updates from your regional manager. Store hours, holidays or promo days changed."
- The shop report tracks how fast managers acknowledge alerts (`docs/shop-report.md`).
- Proposed: also send a text to the store manager for closures and special hours (CLAUDE.md feature 10).

---

## 6. Data (suggested)

```
store_hours          store_id, weekday (1–6), is_open, open_min, close_min
                     (replaces stores.weekday_open/close and saturday_open/close through a new migration)

store_exceptions     id, name, type ('closed' | 'special'), start_date, end_date,
                     open_min, close_min (special only), note,
                     created_by, created_at, deleted_at
store_exception_stores  exception_id, store_id

alerts               id, store_id, kind, text, related_date, created_by, created_at,
                     acknowledged_by, acknowledged_at
```

Permissions are checked on the server (Regional Managers for their stores only, and Admins). Every change is audit-logged.

## Decisions

*Decided by Dustin Laster on Dec 10, 2026.*

1. **Shift limits:** 60 minutes before opening and 60 after closing (`settings.scheduling`). Going further is a warning the manager can override; closed days are a hard block.
2. **Texts:** closures, special hours and their removal also text the **store managers** of the chosen stores. Regular-hours changes are an in-app alert only. Crew are not texted; they see the hours on My schedule.
3. **All stores at once:** yes. The store picker has "Select all" for every store the user oversees (all 15 for admins and Nathan).
4. **Shifts already on a closed day:** kept and flagged ("N scheduled shifts fall on a closed day or outside store hours"), never removed automatically.
