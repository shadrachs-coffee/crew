# Shop layout

*Requested and decided by Dustin, Dec 11, 2026. Built on `dustin-1211`. Confirm with Robby.*

## Why
Shops aren't laid out the same. Some have a single drive-thru with one window and one hot bar. Others have two lanes, called **Left** and **Right**: Left Window, Right Window, Left Hot Bar, Right Hot Bar. Managers should only see the positions their shop actually uses when they build the schedule.

## What a manager sets
**Store settings → Shop layout** (first tab; the Schedule page links to it under the grid as "Change shop layout").

| Setting | Choices |
|---|---|
| Drive-thru windows | One window, or two (Left and Right) |
| Hot bars | One hot bar, or two (Left and Right) |
| Other positions | Middle, Line Buster, Floater (each on or off) |

Windows and hot bars are set separately, so a shop with two windows and one hot bar works.

Store managers (their store), Regional Managers (their stores) and Admins can change it. Every change is audit-logged (`action = 'layout'`, before and after). Headquarters has no layout.

**Default** (a shop that hasn't set one): one Window, one Hot Bar, Middle, Line Buster, Floater: the five positions from before.

## What it changes
- **Add/edit shift:** the position list shows only the shop's positions. The server refuses a shift at a position the shop doesn't use ("Window isn't part of this shop's layout…").
- **Coverage row and color key:** the shop's positions. A shop position with nobody on an open day shows in red. Positions the shop no longer uses still appear if a shift that week uses them, so nothing disappears.
- **Shop report:** "every open day has Window, Hot Bar and Middle covered" becomes the shop's own versions: both Left and Right for a two-lane shop, and Middle only if the shop uses it.
- **Colors:** Left and Right share their base position's color (Left Window and Right Window are both the Window color). Labels tell them apart; short labels are `L WIN`, `R WIN`, `L HOT`, `R HOT`.
- **Preferences** stay on the five base positions: liking Window covers Left and Right Window.

## Changing the layout later
Existing shifts keep their positions. Before saving, the page warns how many upcoming shifts use a position the new layout drops. Those shifts stay on the schedule; editing one asks for a new position. *Possible follow-up:* offer to move them automatically (for example Window → Left Window).

## Not covered yet
- Touchpoint sales import and report cards (not built yet) should report Left and Right separately or together; decide when they're built.
- Auto-schedule (`auto-schedule.md`) should only fill the shop's positions.

## Code
- `shared/constants.ts`: `SHIFT_POSITIONS`, `POSITION_BASE`, labels
- `shared/shopLayout.ts`: `ShopLayout`, defaults, `layoutPositions`, validation
- `stores.layout` (migration 0013)
- API: `GET/PUT /api/schedule/layout`; `GET /api/schedule` returns `positions`
- Page: `web/src/pages/ShopLayout.tsx`
- Tests: `test/shopLayout.test.ts`
