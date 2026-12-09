import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { and, desc, eq, gt, inArray, ne, type SQL } from 'drizzle-orm'
import * as schema from '../db/schema'
import { body, fail, loadSettings, randomToken, sha256, type AppEnv, type CurrentUser, type Ctx, type DB } from '../lib/core'
import { checkVerification, startVerification } from '../lib/sms'
import { normalizePhone } from '../../../shared/dates'

export const SESSION_COOKIE = 'crew_session'
const SESSION_DAYS = 30

export async function loadUserFromSession(c: Ctx): Promise<CurrentUser | null> {
  const token = getCookie(c, SESSION_COOKIE)
  if (!token) return null
  const db = c.get('db')
  const id = await sha256(token)
  const row = await db
    .select({ user: schema.users, expiresAt: schema.sessions.expiresAt })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, id), gt(schema.sessions.expiresAt, Date.now())))
    .get()
  if (!row || !row.user.active) return null
  return toCurrentUser(db, row.user)
}

export async function toCurrentUser(db: DB, u: typeof schema.users.$inferSelect): Promise<CurrentUser> {
  const regional =
    u.access === 'regional'
      ? (await db.select().from(schema.regionalStores).where(eq(schema.regionalStores.userId, u.id))).map((r) => r.storeId)
      : []
  return { id: u.id, access: u.access, storeId: u.storeId, regionalStoreIds: regional, firstName: u.firstName, lastName: u.lastName }
}

export const authRoutes = new Hono<AppEnv>()

authRoutes.post('/start', async (c) => {
  const { phone: raw } = await body<{ phone: string }>(c)
  const phone = normalizePhone(String(raw ?? ''))
  if (!phone) fail(400, 'Enter a 10-digit phone number.')
  const db = c.get('db')
  const user = await db.query.users.findFirst({ where: eq(schema.users.phone, phone) })
  // Same response either way, so the form can't be used to discover who works here.
  if (!user || !user.active) return c.json({ ok: true, phone })

  if (c.env.AUTH_MODE === 'twilio') {
    await startVerification(c.env, phone)
    return c.json({ ok: true, phone })
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
  await db
    .insert(schema.loginCodes)
    .values({ phone, codeHash: await sha256(code), attempts: 0, expiresAt: Date.now() + 10 * 60_000 })
    .onConflictDoUpdate({ target: schema.loginCodes.phone, set: { codeHash: await sha256(code), attempts: 0, expiresAt: Date.now() + 10 * 60_000 } })
  // Demo mode: no texts are sent, so the code is returned for the sign-in screen to show.
  return c.json({ ok: true, phone, demoCode: code })
})

authRoutes.post('/verify', async (c) => {
  const { phone: raw, code } = await body<{ phone: string; code: string }>(c)
  const phone = normalizePhone(String(raw ?? ''))
  if (!phone || !/^\d{4,8}$/.test(String(code ?? ''))) fail(400, 'Enter the code from your text.')
  const db = c.get('db')
  const user = await db.query.users.findFirst({ where: eq(schema.users.phone, phone) })

  let ok = false
  if (c.env.AUTH_MODE === 'twilio') {
    ok = !!user && (await checkVerification(c.env, phone, code))
  } else {
    const row = await db.query.loginCodes.findFirst({ where: eq(schema.loginCodes.phone, phone) })
    if (row && row.expiresAt > Date.now() && row.attempts < 5) {
      ok = row.codeHash === (await sha256(code))
      if (ok) await db.delete(schema.loginCodes).where(eq(schema.loginCodes.phone, phone))
      else await db.update(schema.loginCodes).set({ attempts: row.attempts + 1 }).where(eq(schema.loginCodes.phone, phone))
    }
  }
  if (!ok || !user || !user.active) fail(401, "That code didn't work. Check it or send a new one.")

  const token = randomToken()
  await db.insert(schema.sessions).values({
    id: await sha256(token),
    userId: user.id,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_DAYS * 86_400_000,
  })
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  })
  return c.json({ ok: true })
})

authRoutes.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await c.get('db').delete(schema.sessions).where(eq(schema.sessions.id, await sha256(token)))
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return c.json({ ok: true })
})

authRoutes.get('/mode', (c) => c.json({ mode: c.env.AUTH_MODE }))

/** Demo mode only: a few sample accounts to try each access level. Disabled once AUTH_MODE=twilio. */
authRoutes.get('/demo-accounts', async (c) => {
  if (c.env.AUTH_MODE !== 'demo') return c.json([])
  const db = c.get('db')
  const approverId = (await loadSettings(db)).hq.timesheetApproverId
  const atHq = inArray(schema.users.storeId, db.select({ id: schema.stores.id }).from(schema.stores).where(eq(schema.stores.kind, 'hq')))
  const pick = async (where: SQL | undefined, newest = false) => db.query.users.findFirst({ where: and(where, eq(schema.users.active, true)), orderBy: newest ? desc(schema.users.id) : schema.users.id })
  const rows = [
    ['Admin', await pick(eq(schema.users.access, 'admin'))],
    ['Regional Manager', await pick(eq(schema.users.access, 'regional'))],
    ['Store Manager', await pick(eq(schema.users.access, 'manager'))],
    ['Crew', await pick(eq(schema.users.role, 'barista'))],
    ['Headquarters', await pick(and(eq(schema.users.access, 'crew'), atHq, approverId ? ne(schema.users.id, approverId) : undefined), true)],
    ['Accountant', approverId ? await pick(eq(schema.users.id, approverId)) : undefined],
  ] as const
  return c.json(rows.filter(([, u]) => u).map(([label, u]) => ({ label, name: `${u!.firstName} ${u!.lastName}`, phone: u!.phone })))
})
