// History the manager report reads: role changes and who managed each store when.
import { and, eq, inArray, isNull } from 'drizzle-orm'
import * as schema from '../db/schema'
import type { DB } from './core'
import { todayIn } from '../../../shared/dates'

export function roleChangeRow(u: { id: number; storeId: number | null }, fromRole: string | null, toRole: string | null, by: number, date = todayIn('America/Chicago')) {
  return { userId: u.id, storeId: u.storeId, fromRole, toRole, date, createdBy: by, createdAt: Date.now() }
}

/**
 * Keeps store_managers in step with who has Store Manager access at each store: closes the stint of anyone
 * who no longer is, and opens one for anyone new. Call after changing someone's access, store or active flag.
 */
export async function syncStoreManagers(db: DB, storeIds: (number | null | undefined)[]) {
  const ids = [...new Set(storeIds.filter((x): x is number => x != null))]
  if (!ids.length) return
  const today = todayIn('America/Chicago')
  const [current, open] = await Promise.all([
    db
      .select({ id: schema.users.id, storeId: schema.users.storeId })
      .from(schema.users)
      .where(and(inArray(schema.users.storeId, ids), eq(schema.users.access, 'manager'), eq(schema.users.active, true))),
    db
      .select()
      .from(schema.storeManagers)
      .where(and(inArray(schema.storeManagers.storeId, ids), isNull(schema.storeManagers.endDate))),
  ])
  const key = (s: number | null, u: number) => `${s}:${u}`
  const now = new Set(current.map((c) => key(c.storeId, c.id)))
  const was = new Set(open.map((o) => key(o.storeId, o.userId)))
  for (const o of open) if (!now.has(key(o.storeId, o.userId))) await db.update(schema.storeManagers).set({ endDate: today }).where(eq(schema.storeManagers.id, o.id))
  for (const c of current) {
    if (was.has(key(c.storeId, c.id))) continue
    // Undoing a change made today (e.g. deactivated by mistake) reopens the same stint instead of starting a new one.
    const endedToday = await db.query.storeManagers.findFirst({ where: and(eq(schema.storeManagers.storeId, c.storeId!), eq(schema.storeManagers.userId, c.id), eq(schema.storeManagers.endDate, today)) })
    if (endedToday) await db.update(schema.storeManagers).set({ endDate: null }).where(eq(schema.storeManagers.id, endedToday.id))
    else await db.insert(schema.storeManagers).values({ storeId: c.storeId!, userId: c.id, startDate: today, endDate: null })
  }
}
