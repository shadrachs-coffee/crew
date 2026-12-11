import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { makeDb, type AppEnv, type Env } from './lib/core'
import { authRoutes, loadUserFromSession } from './routes/auth'
import { followUpRoutes, raiseRoutes, teamRoutes } from './routes/team'
import { scheduleRoutes } from './routes/schedule'
import { timeOffRoutes } from './routes/timeoff'
import { deviceRoutes, kioskRoutes, missedPunchJob, payrollRoutes, timesheetRoutes } from './routes/timeclock'
import { adminRoutes, dashboardRoutes, importRoutes, meRoutes } from './routes/misc'
import { weatherRoutes } from './routes/weather'
import { hqRoutes } from './routes/hq'
import { payPeriodJob, payPeriodRoutes } from './routes/payperiods'
import { availabilityRoutes } from './routes/availability'
import { calendarRoutes } from './routes/calendar'
import { promoRoutes } from './routes/promos'
import { scheduleDeadlineJob } from './lib/deadlines'
import { touchpointRoutes } from './routes/touchpoint'
import { attendanceRoutes } from './routes/attendance'
import { autoScheduleRoutes } from './routes/autoSchedule'
import { adminTimeRoutes } from './routes/adminTime'
import { reportRoutes } from './routes/reports'
import { followUpJob } from './lib/followups'

const app = new Hono<AppEnv>().basePath('/api')

app.use('*', secureHeaders())
app.use('*', async (c, next) => {
  c.set('db', makeDb(c.env))
  // CSRF: state-changing requests must come from our own pages (JSON + same origin).
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('Origin')
    if (origin && new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: 'Bad origin.' }, 403)
  }
  await next()
})

// Public
app.route('/auth', authRoutes)
app.route('/kiosk', kioskRoutes) // authenticated by the tablet's device cookie

// Everything below needs a signed-in person.
app.use('*', async (c, next) => {
  const user = await loadUserFromSession(c)
  if (!user) return c.json({ error: 'Please sign in.' }, 401)
  c.set('user', user)
  await next()
})

app.route('/me', meRoutes)
app.route('/dashboard', dashboardRoutes)
app.route('/team', teamRoutes)
app.route('/follow-ups', followUpRoutes)
app.route('/raises', raiseRoutes)
app.route('/schedule', scheduleRoutes)
app.route('/time-off', timeOffRoutes)
app.route('/devices', deviceRoutes)
app.route('/timesheets', timesheetRoutes)
app.route('/payroll', payrollRoutes)
app.route('/admin', adminRoutes)
app.route('/import', importRoutes)
app.route('/weather', weatherRoutes)
app.route('/hq', hqRoutes)
app.route('/pay-periods', payPeriodRoutes)
app.route('/availability', availabilityRoutes)
app.route('/calendar', calendarRoutes)
app.route('/promos', promoRoutes)
app.route('/touchpoint', touchpointRoutes)
app.route('/reports', reportRoutes)
app.route('/attendance', attendanceRoutes)
app.route('/admin-time', adminTimeRoutes)
app.route('/auto-schedule', autoScheduleRoutes)

app.notFound((c) => c.json({ error: 'Not found.' }, 404))
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Something went wrong. Try again.' }, 500)
})

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const db = makeDb(env)
    ctx.waitUntil(Promise.all([missedPunchJob(env, db), payPeriodJob(env, db), followUpJob(db), scheduleDeadlineJob(env, db)]))
  },
} satisfies ExportedHandler<Env>
