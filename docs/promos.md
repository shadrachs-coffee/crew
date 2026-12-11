# Promo days

**Status:** proposed by Dustin Laster, December 2026. **Built on `dustin-1210`** (Dec 10, 2026): add, edit and remove promos (Hours & events), store manager alerts with Got it / Open week, the tinted schedule column with a PROMO badge, the store calendar list, "Coming up" on the dashboard, and the PROMO note on My schedule. Not built yet: the acknowledgement-speed numbers in the regional overview / shop report (§2) and auto-schedule (§4). Robby still needs to confirm the scope.
**Source:** how promo days work in the prototype (`reference/Crew Scheduler.html`, the **Hours & events** page). Like the rest of the prototype, use it for behavior only. Don't copy its code.

A promo day is a planned event that will change how busy a store gets: a seasonal menu launch, double rewards, a free size upgrade. Regional managers enter promos ahead of time, store managers staff for them, and crew members see them on their schedule.

---

## 1. Creating a promo

**Who:** Regional Managers, for their own assigned stores. Admins, for any store (proposed; see open questions).

**Fields:**

| Field | Rules |
|---|---|
| Name | Required. Example: "Peppermint menu launch" |
| First day | Required. Today or later. Never a Sunday (stores are closed) |
| Last day | Required. On or after the first day. Promos can run several days |
| Details | Required, at least 10 characters. What the promo is, when the rush is expected and how to staff for it. **Managers and crew both see this text** |
| Stores | One or more. Only stores the user oversees |
| Rush start / end time | **New (proposed).** Optional. The hours when the promo will be busiest |
| Extra staff | **New (proposed).** Optional. How many extra people to schedule during the rush |

**When a promo is saved:**
- Every store manager at the chosen stores gets an alert.
- The audit log records who created it and when.

**Editing and removing:**
- The regional manager can remove an upcoming promo. Every affected store manager gets a "Promo cancelled: [name] ([dates])" alert.
- Proposed: allow editing too. Changing the dates, stores or rush window should send an "updated" alert.

---

## 2. What store managers see

- **Dashboard alert** tagged *Promo day*, with the full text: "Promo day — [name] ([dates]): [details]". It has:
  - **Got it** to acknowledge it. Record who acknowledged it and when.
  - **Open week** to jump to that week in the schedule builder.
- **Schedule builder banner** when there are unread updates from the regional manager: "N new updates from your regional manager. Store hours, holidays or promo days changed."
- **Schedule grid:** the promo day's column is tinted with the brand red, and its header shows a `PROMO · [name]` badge. Hovering or tapping the badge shows the details.
- **Store calendar** (read-only): a list of upcoming promos, plus a "Coming up (next 30 days)" list that combines promos, holidays and special hours.
- **Regional overview / shop report:** shows how quickly each manager acknowledges regional updates (holiday hours, promos), so regional managers can see who is falling behind.

---

## 3. What crew members see

On **My schedule**, every promo day shows a `PROMO` badge with the promo name and the full details:
- **Whether or not they work that day,** so the whole team knows what's coming
- Alongside any holiday closings or special hours for that day

Crew members **can't** create, edit or acknowledge promos, and right now they get no alert.

Example, from Victoria Cook's view on Thursday, Dec 10:
> **Thu Dec 10** · 5:30 AM – 2:00 PM · 8.5 hrs · Hot Bar
> `PROMO` **Peppermint menu launch**: New seasonal menu launches with a social media push. Expect about…

---

## 4. Auto-schedule

When auto-schedule's **"Add extra people on promo days"** rule is on (it is by default), the generator adds coverage for each promo day. See `docs/auto-schedule.md`.

How the prototype does it:
- It tries to find a time range in the promo's name or details, such as "7–10a" or "2pm-5pm".
  - **If it finds one:** it adds a **Floater** from 1 hour before to 30 minutes after the window, and a **Line Buster** from 30 minutes before the window to its end.
  - **If it doesn't:** it adds one 6-hour **Floater** shift starting at 11:00 AM, or at opening if the store opens later.
- Shifts are kept inside store hours, rounded to 15 minutes and at least 3 hours long.
- Each extra shift is labeled "Promo: [name]" so the manager can see why it's there.
- Promo shifts are filled ahead of other optional coverage. When a labor % target is set, they still count against it.

**Change for the real build:** don't read times out of free text. Use the **rush start/end** and **extra staff** fields above. If those are blank, fall back to the single 11 AM Floater.

---

## 5. Data (suggested)

```
promos
  id, title, details,
  start_date, end_date,           -- store-local dates
  rush_start_min, rush_end_min,   -- nullable, minutes from midnight
  extra_staff,                    -- nullable integer
  created_by, created_at, updated_at, deleted_at

promo_stores
  promo_id, store_id

alerts  (shared with holiday / special-hours alerts)
  id, store_id, kind ('promo' | 'promo_removed' | 'hours' | 'closed' | 'special'),
  text, related_date, created_by, created_at,
  acknowledged_by, acknowledged_at
```

Server-side permission checks: only a Regional Manager for every store listed, or an Admin, can create or remove a promo. Audit-log every create, edit and remove.

---

## Open questions

*Decided by Dustin Laster, Dec 10, 2026 (confirm with Robby):*

1. ~~**Can Admins** create promos for all stores at once?~~ **Yes.** Admins can pick any stores, with "Select all". Regional managers pick from their own stores.
2. ~~**Should crew get a text?**~~ **No.** Crew see promos on My schedule only. Store managers get the dashboard alert (no text either, unlike closures).
3. ~~**Editing?**~~ **Yes.** Name, dates, details, rush and stores can be changed while the promo is current or upcoming. Managers at stores that keep it get "Promo updated (what changed)…"; stores added get the normal alert; stores dropped get "Promo cancelled". A promo that has already started keeps its first day.
4. ~~**Rush fields?**~~ **Added**, both optional: rush start/end (15-minute steps) and extra staff (1–10).
5. ~~**Past promos?**~~ **Kept.** Removing a promo marks it removed instead of deleting it, and promos that are over can't be edited or removed.

Other limits in the build: a promo can't start on a Sunday, can run at most 31 days, and can be added at most a year ahead. Details need at least 10 characters.
