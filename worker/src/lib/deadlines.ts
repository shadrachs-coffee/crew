import { and, eq, gte, inArray } from 'drizzle-orm'
import * as schema from '../db/schema'
import { allStores, audit, loadSettings, type DB, type Env } from './core'
import { notify } from './sms'
import { addDays, fmtWeek, mondayOf, todayIn } from '../../../shared/dates'
import { deadlineText, noticeDue, publishDeadline, timeLeftText } from '../../../shared/deadlines'

/**
 * Hourly: remind store managers 24 hours before a week's publishing deadline, and log weeks that miss it.
 * Decided by Dustin, Dec 10, 2026: a late week is logged (audit log + schedule_notices) and reported, with no text to the regional.
 */
export async function scheduleDeadlineJob(env: Env, db: DB, now = Date.now()) {
  const settings = await loadSettings(db)
  const stores = await allStores(db)
  if (!stores.length) return
  const s = settings.scheduling
  for (const store of stores) {
    const first = mondayOf(todayIn(store.timezone, now))
    // Only the weeks whose deadline is close or just passed: this week through 3 weeks out.
    const starts = [0, 1, 2, 3].map((i) => addDays(first, i * 7))
    const [weeks, sent] = await Promise.all([
      db.select().from(schema.weeks).where(and(eq(schema.weeks.storeId, store.id), inArray(schema.weeks.weekStart, starts))),
      db.select().from(schema.scheduleNotices).where(and(eq(schema.scheduleNotices.storeId, store.id), gte(schema.scheduleNotices.weekStart, first))),
    ])
    for (const ws of starts) {
      if (weeks.some((w) => w.weekStart === ws && w.firstPublishedAt != null)) continue
      const d = publishDeadline(ws, s, store.timezone)
      const kind = noticeDue(d, now)
      if (!kind || sent.some((n) => n.weekStart === ws && n.kind === kind)) continue
      // Claim the notice first so a slow run can't send twice.
      const claimed = await db.insert(schema.scheduleNotices).values({ storeId: store.id, weekStart: ws, kind, at: now }).onConflictDoNothing().returning()
      if (!claimed.length) continue
      if (kind === 'late') {
        await audit(db, null, { action: 'late', entity: 'schedule_week', entityId: `${store.id}:${ws}`, storeId: store.id, after: { deadline: d.at } })
        continue
      }
      const managers = (await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.storeId, store.id), eq(schema.users.access, 'manager'), eq(schema.users.active, true)))).map((u) => u.id)
      await notify(env, db, managers, 'schedule_deadline', `Crew: ${store.name}'s schedule for ${fmtWeek(ws)} is due ${deadlineText(d)} (${timeLeftText(d.at - now)} left). Publish it in Crew → Schedule.`)
    }
  }
}
