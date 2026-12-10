import { inArray } from 'drizzle-orm'
import * as schema from '../db/schema'
import type { DB, Env } from './core'

function twilioAuth(env: Env) {
  return 'Basic ' + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)
}

function twilioReady(env: Env) {
  return env.AUTH_MODE === 'twilio' && !!env.TWILIO_ACCOUNT_SID && !!env.TWILIO_AUTH_TOKEN
}

export async function startVerification(env: Env, phone: string): Promise<void> {
  const res = await fetch(`https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SID}/Verifications`, {
    method: 'POST',
    headers: { Authorization: twilioAuth(env), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: phone, Channel: 'sms' }),
  })
  if (!res.ok) throw new Error(`Twilio Verify error ${res.status}`)
}

export async function checkVerification(env: Env, phone: string, code: string): Promise<boolean> {
  const res = await fetch(`https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SID}/VerificationCheck`, {
    method: 'POST',
    headers: { Authorization: twilioAuth(env), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: phone, Code: code }),
  })
  if (!res.ok) return false
  const data = (await res.json()) as { status?: string }
  return data.status === 'approved'
}

export type NotificationKind = 'schedule_published' | 'time_off_decision' | 'raise_request' | 'missed_punch' | 'payroll_deadline' | 'availability_decision' | 'store_calendar' | 'schedule_deadline'

/**
 * Sends a text to each person. Without Twilio configured, the message is only logged
 * (visible to admins under Settings → Text log) so flows can be tested safely.
 */
export async function notify(env: Env, db: DB, userIds: number[], kind: NotificationKind, body: string) {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return
  const people = await db.select().from(schema.users).where(inArray(schema.users.id, ids))
  const rows: (typeof schema.notifications.$inferInsert)[] = []
  for (const p of people) {
    // Regional managers are never texted (decided by Dustin, Dec 10, 2026): everything for them is in Crew.
    if (!p.active || p.access === 'regional') continue
    let status: 'sent' | 'logged' | 'failed' = 'logged'
    let error: string | null = null
    if (twilioReady(env) && env.TWILIO_FROM_NUMBER) {
      try {
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
          method: 'POST',
          headers: { Authorization: twilioAuth(env), 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ To: p.phone, From: env.TWILIO_FROM_NUMBER, Body: `Crew: ${body}` }),
        })
        status = res.ok ? 'sent' : 'failed'
        if (!res.ok) error = `HTTP ${res.status}`
      } catch (e) {
        status = 'failed'
        error = String(e)
      }
    }
    rows.push({ userId: p.id, kind, body, status, error, createdAt: Date.now() })
  }
  if (rows.length) await db.insert(schema.notifications).values(rows)
}
