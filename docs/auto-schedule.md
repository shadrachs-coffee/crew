# Auto-schedule (draft week generator)

**Status:** built on `dustin-1211` (Dec 11, 2026) at Dustin's request; confirm with Robby. Code: `shared/autoSchedule.ts` (generator, rules, weights), `worker/src/routes/autoSchedule.ts` (API), `web/src/pages/AutoSchedule.tsx` (bar, Rules, Generate, Draft ready). Migration 0014 adds `auto_schedule_settings`, `auto_schedule_runs` and `shifts.source`.

**Decided by Dustin, Dec 11, 2026:** store managers can change their own store's rules (regionals and admins too). Openers start **30 minutes before opening** and closers stay **30 minutes after closing** (rule *Prep and cleanup time*, 0–60 min).

**Not built yet (needs Touchpoint sales):** report-card skill scores (everyone gets the fallback score), busy-day Floaters, picking the busier midday station (Hot Bar is used), the labor % target (shown disabled), manager float shifts on the busiest days, and leader rotation swaps. Undo removes everything the latest run made and puts back what it replaced; only the latest run for a week can be undone.
**Source:** the prototype's Schedule page (`reference/Crew Scheduler.html`: the auto-schedule bar, the **Rules** dialog, and **Generate this week**). Use it for behavior only. Don't copy its code.
**Still being tuned:** the rules and weights below are a starting point. Dustin is fine-tuning hard rules and weighted preferences next.

The generator builds a **draft** week for one store. Nothing is published automatically. The manager reviews it, edits any shift and publishes as usual.

---

## 1. Turning it on and running it

- Each store has an **Auto-schedule on/off** switch on the Schedule page. Store Managers, Regional Managers and Admins can use it. Crew members never see it.
- When it's on, the bar shows **Generate this week**, a **Rules** button and a one-line summary of the active rules (for example "no 3 days in a row in one position · no 3 Saturdays in a row · max 2 managers/AMs at once").
- **Generate this week** opens a dialog:
  - If the week already has shifts, the manager picks **Replace the N current shifts** or **Keep them and fill the gaps**.
  - If the week is already published: "Changes stay in draft until you republish."
- After generating, a **Draft ready** summary appears (section 6) with an **Undo** button that puts the previous shifts back.
- Generated shifts are marked **Auto** and carry a note explaining why they exist ("Opener", "Morning rush", "Promo: Peppermint menu launch", "Rotation", etc.).
- The hard rules and the per-store rules also **warn while a manager edits shifts by hand** (for example "This would be Jordan's 3rd day in a row on Hot Bar.").

---

## 2. Inputs

- Store hours by weekday, holidays, closures and special hours (set by regional managers)
- Promo days (`docs/promos.md`)
- Each employee's **availability**: available days, from/to times, max hours per day, requested hours per week. (The prototype has one window per day. The real app now allows up to 3 blocks per day, so a shift must fit entirely inside one block.)
- Each employee's **preferences**: Favorite / Fine / Rather not for each position, and Mornings / Evenings / No preference
- Approved and pending time off
- Touchpoint data:
  - **Sales by day and hour** → how busy each weekday is compared with the store's average
  - **Drink mix** (hot / iced / blended, etc.) plus station timing → which station (Hot Bar or Middle) has more work at a given hour
  - **Report card scores by position** → who is strongest where
- Wages (for labor %)
- Shifts already on the schedule, including earlier weeks (for streak rules)

### Drink-to-station mapping (from Dustin)
- Hot drinks → Hot Bar (built fully there, handed to Window)
- Iced → Hot Bar + Middle (Hot Bar builds it, Middle adds cup and ice, pours, lids, passes to Window)
- Blended, Shaddy Pop, Rad Shad, Lemonade, Pour over, Coffee, Cali Freeze → Middle (blended made from a prepared base)
- Baseline 1–2 minutes per drink until there's per-store data. Station timing can be adjusted and reset to defaults.

---

## 3. Always applied (hard rules, can't be turned off)

- **Never outside someone's availability** *(decided by Dustin, Dec 9, 2026)*. Each generated shift must fit entirely inside one of that person's availability blocks for the day and within their **max hours** for that day. If nobody is available, the slot is left unfilled and listed in the summary; the generator never stretches someone's hours to fill it. This is stricter than manual scheduling, where going outside availability is only a warning (Feature 3 in CLAUDE.md).
- Not on **approved time off**
- Inside **store hours**, and not on closed days or Sundays
- **One shift per person per day**, and no overlaps
- **40-hour weekly cap**
- **12-hour max per shift.** Generated shifts are usually 3–9 hours (morning-rush shifts can be as short as the rush window, at least 1 hour). A slot over 8 hours that nobody can fill is retried as 8 hours.
- **A Shift Leader or above** (Shift Leader, Assistant Manager or Manager) leads every opening and closing crew
- **Window is always covered:** if an opening or closing crew's Window slot goes unfilled, someone on the same crew is moved from Floater, then Line Buster, Middle or Hot Bar, to Window
- Only days from today forward are scheduled

---

## 4. Per-store rules (Rules dialog)

| Rule | Default | What it does |
|---|---|---|
| Don't allow **N** or more days in a row in the same position | On, N = 3 | Skips anyone who would hit N straight working days in one position |
| Don't allow anyone to work 3 Saturdays in a row | On | Skips someone who worked the last two Saturdays |
| No more than **N** managers / assistant managers on at the same time | On, N = 2 | Caps overlapping Manager/AM shifts |
| Managers & assistant managers work every position at least once a week | On | Strongly prefers leaders for positions they haven't worked yet this week. Afterward, swaps part of a leader's shift with a crew member on the same shift so the leader covers missing positions. The shift becomes a hybrid shift labeled "Rotation". Swaps must be 2+ hours, never leave a piece under 1 hour, never put a Trainee on Window and never break the same-position streak rule |
| Give managers & assistant managers first pick of Floater shifts | On | Adds Manager float shifts (10 AM, 6 hrs) on the busiest days that have no Floater, up to one per leader, and fills Floater slots with leaders first |
| Keep labor at or below **N%** of projected sales | Off, 20% | See section 5 |
| Take each person's favorite positions and morning / evening preference into account | On | Favorite position +16, Rather not −22; preferred time of day +16, opposite time −22 |
| Every day, schedule **N** openers and **N** closers | Off (3 openers; 3 closers, or 2 on slower days) | Sets the opening and closing crew size |
| Have at least **N** people on the floor for the morning rush, from **time** to **time** | Off (6 people, 6:30–9:30 AM) | Adds rush shifts until N people overlap the whole window. Extra positions in order: Line Buster, Floater, the busier station, the other station, Floater, Line Buster |
| Trainees can't open or close | Off | |
| Leave trainees off the schedule | Off | |
| Schedule leaders only (Managers, AMs, Shift Leaders) | Off | Shifts leaders can't cover are left open for the manager to fill |
| Add extra people on promo days | On | See `docs/promos.md` |
| Aim for each person's requested weekly hours | On | Favors people below their requested weekly hours (default 32 if not set). Strong boost for anyone under half of it |

---

## 5. How a week is built

### Step 1: build the slots (shifts that need someone) for each open day
- **Openers:** opening time to ~8–9 hours later. Positions in order: Window, Hot Bar, Middle, then Line Buster, Floater, Hot Bar, Middle, Floater. The first slot must be a Shift Leader or above (any position).
- **Closers:** 8 hours before close to close, same position order, same leader requirement.
- If the store is open 8 hours or less, there's only an opening crew.
- **Morning rush** (when the rush rule is off): Line Buster from 30 minutes after opening for 6 hours, and Floater from 1 hour after opening for 6 hours.
- **Midday:** a 6-hour shift starting 4 hours after opening, at whichever station (Hot Bar or Middle) has more work in that window according to Touchpoint, defaulting to Hot Bar.
- **Busy day:** if the weekday averages 8%+ above the store's average sales, add a 5-hour Floater from 10 AM.
- **Promos and manager floats:** see section 4 and `docs/promos.md`.
- On holiday or special-hours days, slots follow that day's hours.

### Step 2: fill in priority order
Required slots before optional ones, leader slots first, then promo → manager float → morning rush → midday → busy day, by date and start time.

For each slot, every eligible employee gets a score. The highest score wins:
- **Report card score** for that position (store average = 75). With under 3 hours of data: 68, or 55 for Trainees
- **Requested hours target** (±40, +30 if under half)
- **Preferences** (section 4)
- **Leader rotation and float boosts** (section 4)
- −35 if they've requested that day off (pending)
- −12 for a Trainee on Window or in a leader slot
- −6 for Managers (save them for management work)
- With a labor target: cheaper wages favored (−4 per $1/hr above the store average)
- A small random factor so identical weeks don't come out the same

Opening and closing crews are filled as a group, so the leader can be placed in whichever position suits them and the others shift around.

### Step 3: labor target (if on)
- **Labor %** = scheduled hours × each person's wage ÷ projected sales.
- **Projected sales** for each weekday come from the store's recent Touchpoint averages, scaled down on short holiday or special-hours days.
- Required opening and closing crews are always scheduled. Optional extra coverage is added only while the week stays at or under the target. Anything cut is listed in the summary.

### Step 4: rotation swaps and the Window check (section 3 and 4)

---

## 6. "Draft ready" summary

- Shifts created, total hours and the number left unfilled
- **Couldn't fill:** each open slot with day, time and position (or "Shift Leader or above"). With leaders-only on: "Left open for crew."
- **Labor:** cost ÷ projected sales = %, compared with the target. Warns when the minimum crews alone are over target
- **Left off to stay under target:** slots cut because of the labor %
- **Managers & assistant managers:** for each leader, positions still missing, number of Floater shifts and swaps made
- **Rules that changed who was picked:** for example "2 people kept off a position they'd already worked 2 days in a row; 1 person kept off a 3rd straight Saturday"
- **Preferences:** how many shifts landed in a favorite position or a Rather-not position, and how many landed at the preferred time of day
- **Below requested hours:** anyone more than 8 hours under their request
- **Undo** and **Review the schedule**

---

## 7. Data (suggested)

```
auto_schedule_settings   (one row per store; every rule above as a column, with defaults)
  store_id, enabled,
  same_pos_limit_on, same_pos_limit_days,
  no_three_saturdays,
  leader_cap_on, leader_cap,
  leaders_rotate_all, leaders_float_first,
  labor_target_on, labor_target_pct,
  use_preferences,
  crew_size_on, openers, closers,
  rush_on, rush_people, rush_start_min, rush_end_min,
  trainees_no_open_close, trainees_off, leaders_only,
  promo_extra, aim_requested_hours,
  updated_by, updated_at

employee_preferences
  employee_id, position, level ('like' | 'ok' | 'avoid')
  employee_id, time_of_day ('am' | 'pm' | 'any')

station_timing            (per store; minutes per drink type and station, with defaults)

shifts.source             ('manual' | 'auto'), shifts.note
```

Scoring weights (+16, −22, −35, etc.) should live in one config object, not scattered through the code, so they can be tuned. Changing settings is a permission-checked, audit-logged action. Generating a week is audit-logged with the settings used.

---

## Open questions

1. **Timing:** move auto-schedule into a build phase, or keep it under "Later ideas"? (Robby)
2. **Hard rules and weights:** Dustin is tuning these next. The weights above are prototype placeholders.
3. **Shift limits around opening hours** (CLAUDE.md open question 9): the generator currently keeps every shift inside store hours.
4. **Under-18 limits and break rules** (open questions 1 and 2) will become extra hard rules once answered.
5. **Report card data:** until Phase 4 (Touchpoint import) exists, every score uses the fallback (68, or 55 for Trainees), so placement ignores skill.
6. **Who can change the rules:** Store Managers for their own store, or Regional Managers and Admins only?
