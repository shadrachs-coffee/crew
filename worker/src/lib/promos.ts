import { and, eq, gte, isNull, lte } from 'drizzle-orm'
import * as schema from '../db/schema'
import type { DB } from './core'
import type { Promo } from '../../../shared/promos'

export const promoOut = (p: typeof schema.promos.$inferSelect): Promo => ({
  id: p.id,
  name: p.name,
  details: p.details,
  startDate: p.startDate,
  endDate: p.endDate,
  rushStartMin: p.rushStartMin,
  rushEndMin: p.rushEndMin,
  extraStaff: p.extraStaff,
})

/** Active (not removed) promos for a store that overlap from..to, earliest first. */
export async function promosFor(db: DB, storeId: number, from: string, to: string): Promise<Promo[]> {
  const rows = await db
    .select({ p: schema.promos })
    .from(schema.promos)
    .innerJoin(schema.promoStores, eq(schema.promoStores.promoId, schema.promos.id))
    .where(and(eq(schema.promoStores.storeId, storeId), isNull(schema.promos.deletedAt), lte(schema.promos.startDate, to), gte(schema.promos.endDate, from)))
  return rows.map(({ p }) => promoOut(p)).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name))
}
