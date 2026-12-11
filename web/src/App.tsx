import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Redirect, Route, Switch, useLocation } from 'wouter'
import { ACCESS_LABEL } from '../../shared/constants'
import { api, ApiError, queryClient, useApi, type Me, type Store } from './lib/api'
import { CountBadge, cx, Icon, IconButton, Loading, Logo, Select, Toaster, useTheme } from './ui/kit'
import { LoginPage } from './pages/Login'
import { KioskPage } from './pages/Kiosk'
import { DashboardPage } from './pages/Dashboard'
import { SchedulePage } from './pages/Schedule'
import { TimeOffPage } from './pages/TimeOff'
import { TimesheetsPage } from './pages/Timesheets'
import { TeamPage } from './pages/Team'
import { ApprovalsPage, RegionalPage } from './pages/Regional'
import { SettingsPage } from './pages/Settings'
import { MyHoursPage, MySchedulePage, MyTimeOffPage } from './pages/My'
import { HqTimeOffPage, HqTimesheetsPage, HqWeekPage } from './pages/Hq'
import { PayrollReportPage } from './pages/Payroll'
import { ManagerReportPage } from './pages/ManagerReport'
import { ShopReportPage } from './pages/ShopReport'
import { AttendancePage } from './pages/Attendance'
import { AdminTimePage } from './pages/AdminTime'
import { MyAvailabilityPage } from './pages/Availability'
import { TouchpointPage } from './pages/Touchpoint'
import { StoreCalendarPage } from './pages/Calendar'

// ---------------------------------------------------------------------------
// Session + selected store
// ---------------------------------------------------------------------------

interface AppCtx {
  me: Me
  store: Store | null // the store being managed
  setStoreId: (id: number) => void
  isManager: boolean
  isOverseer: boolean // regional or admin
}
const Ctx = createContext<AppCtx | null>(null)
export function useApp() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}

const STORE_KEY = 'crew-store'

export function App() {
  const [location] = useLocation()
  if (location.startsWith('/kiosk')) return <KioskPage />
  return (
    <>
      <Authed />
      <Toaster />
    </>
  )
}

function Authed() {
  const meQ = useApi<Me>('/me', { retry: false, staleTime: 60_000 })
  const [location] = useLocation()
  const [storeId, setStoreIdState] = useState<number | null>(() => {
    try {
      return Number(localStorage.getItem(STORE_KEY)) || null
    } catch {
      return null
    }
  })
  const me = meQ.data
  const ctx = useMemo<AppCtx | null>(() => {
    if (!me) return null
    const managed = me.managedStores
    const store = managed.find((s) => s.id === storeId) ?? managed.find((s) => s.id === me.user.storeId) ?? managed[0] ?? null
    return {
      me,
      store,
      setStoreId: (id) => {
        setStoreIdState(id)
        try {
          localStorage.setItem(STORE_KEY, String(id))
        } catch {
          /* ignore */
        }
      },
      isManager: managed.length > 0,
      isOverseer: me.user.access === 'admin' || me.user.access === 'regional',
    }
  }, [me, storeId])

  if (meQ.isLoading) return <Loading />
  if (meQ.error instanceof ApiError && meQ.error.status === 401) {
    if (location !== '/login') return <Redirect to="/login" />
    return <LoginPage />
  }
  if (!ctx) return <div className="p-8 text-muted">Couldn’t load Crew. Refresh to try again.</div>
  if (location === '/login') return <Redirect to="/" />
  return (
    <Ctx.Provider value={ctx}>
      <Shell>
        <Switch>
          <Route path="/">{ctx.isOverseer ? <Redirect to="/regional" /> : ctx.isManager ? <Redirect to="/dashboard" /> : ctx.me.hq.member ? <Redirect to="/hq" /> : <Redirect to="/my" />}</Route>
          {!ctx.me.hq.member && ctx.me.user.storeId != null && <Route path="/my/availability" component={MyAvailabilityPage} />}
          {ctx.me.hq.member && <Route path="/hq" component={HqWeekPage} />}
          {ctx.me.hq.member && <Route path="/hq/time-off" component={HqTimeOffPage} />}
          {ctx.me.hq.canSeeTimesheets && <Route path="/hq/timesheets" component={HqTimesheetsPage} />}
          {(ctx.isOverseer || ctx.me.hq.approver) && <Route path="/payroll-report" component={PayrollReportPage} />}
          {ctx.isOverseer && <Route path="/manager-report" component={ManagerReportPage} />}
          {ctx.isOverseer && <Route path="/shop-report" component={ShopReportPage} />}
          {ctx.me.adminTime && <Route path="/admin-time" component={AdminTimePage} />}
          <Route path="/my" component={MySchedulePage} />
          <Route path="/my/time-off" component={MyTimeOffPage} />
          <Route path="/my/hours" component={MyHoursPage} />
          {ctx.isManager && (
            <>
              <Route path="/dashboard" component={DashboardPage} />
              <Route path="/attendance" component={AttendancePage} />
              <Route path="/schedule" component={SchedulePage} />
              <Route path="/calendar" component={StoreCalendarPage} />
              <Route path="/touchpoint" component={TouchpointPage} />
              <Route path="/time-off" component={TimeOffPage} />
              <Route path="/timesheets" component={TimesheetsPage} />
              <Route path="/team" component={TeamPage} />
              <Route path="/settings" component={SettingsPage} />
            </>
          )}
          {ctx.isOverseer && (
            <>
              <Route path="/regional" component={RegionalPage} />
              <Route path="/approvals" component={ApprovalsPage} />
            </>
          )}
          <Route>
            <div className="py-16 text-center text-muted">
              Page not found. <Link href="/" className="text-accent">Go home</Link>
            </div>
          </Route>
        </Switch>
      </Shell>
    </Ctx.Provider>
  )
}

// ---------------------------------------------------------------------------
// Shell: sidebar on desktop, tab bar on mobile (design system §11 Navigation)
// ---------------------------------------------------------------------------

interface NavItem {
  href: string
  label: string
  icon: string
  count?: number
  mobile?: boolean
}

function useNav(): { sections: { title?: string; items: NavItem[] }[] } {
  const { me, isManager, isOverseer, store } = useApp()
  const raises = useApi<{ status: string; canDecide?: boolean }[]>(isOverseer ? '/raises?status=' : null)
  const adminTime = useApi<{ toApprove: number }>(isOverseer ? '/admin-time/review' : null)
  const dash = useApi<{ timeOff: unknown[]; missed: unknown[]; attendanceOpen?: number }>(isManager && store ? `/dashboard?storeId=${store.id}` : null)
  const sections: { title?: string; items: NavItem[] }[] = []
  if (isOverseer) {
    sections.push({
      title: me.user.access === 'admin' ? 'All stores' : 'My stores',
      items: [
        { href: '/regional', label: 'Overview', icon: 'chart', mobile: true, count: adminTime.data?.toApprove },
        { href: '/approvals', label: 'Raise approvals', icon: 'trending', count: raises.data?.filter((r) => r.canDecide).length },
        { href: '/payroll-report', label: 'Payroll report', icon: 'download' },
        { href: '/shop-report', label: 'Shop report', icon: 'check' },
        { href: '/manager-report', label: 'Manager report', icon: 'users' },
      ],
    })
  }
  if (isManager) {
    sections.push({
      title: isOverseer ? store?.name : 'Store',
      items: [
        { href: '/dashboard', label: 'Dashboard', icon: 'home', mobile: !isOverseer },
        { href: '/schedule', label: 'Schedule', icon: 'calendar', mobile: true },
        { href: '/time-off', label: 'Time off', icon: 'plane', count: dash.data?.timeOff.length, mobile: true },
        { href: '/timesheets', label: 'Timesheets', icon: 'clock', count: dash.data?.missed.length, mobile: true },
        { href: '/attendance', label: 'Attendance', icon: 'alert', count: dash.data?.attendanceOpen },
        { href: '/team', label: 'Team', icon: 'users', mobile: true },
        { href: '/calendar', label: isOverseer ? 'Hours & events' : 'Store calendar', icon: 'calendar' },
        ...(isOverseer ? [{ href: '/touchpoint', label: 'Touchpoint import', icon: 'upload' }] : []),
      ],
    })
  }
  if (me.hq.member || me.hq.canSeeTimesheets) {
    sections.push({
      title: 'Headquarters',
      items: [
        ...(me.hq.member ? [{ href: '/hq', label: 'My week', icon: 'clock', mobile: true }, { href: '/hq/time-off', label: 'Time off', icon: 'plane', mobile: true }] : []),
        ...(me.hq.canSeeTimesheets ? [{ href: '/hq/timesheets', label: 'HQ timesheets', icon: 'file' }] : []),
        ...(me.hq.approver && !isOverseer ? [{ href: '/payroll-report', label: 'Payroll report', icon: 'download' }] : []),
      ],
    })
  }
  if (me.user.storeId != null && !me.hq.member) {
    sections.push({
      title: isManager ? 'Me' : undefined,
      items: [
        { href: '/my', label: 'My schedule', icon: 'calendar', mobile: !isManager },
        { href: '/my/time-off', label: 'My time off', icon: 'plane', mobile: !isManager },
        ...(me.adminTime ? [{ href: '/admin-time', label: 'Admin time', icon: 'clock' }] : []),
        { href: '/my/availability', label: 'Availability', icon: 'clock' },
        { href: '/my/hours', label: 'My hours', icon: 'clock', mobile: !isManager },
      ],
    })
  }
  if (isManager) sections.push({ items: [{ href: '/settings', label: me.user.access === 'admin' ? 'Settings' : 'Store settings', icon: 'settings' }] })
  return { sections }
}

function Shell({ children }: { children: ReactNode }) {
  const { me, store, setStoreId, isManager } = useApp()
  const { sections } = useNav()
  const [location] = useLocation()
  const { theme, toggle } = useTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [location])
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' })
    queryClient.clear()
    window.location.href = '/login'
  }
  const mobileItems = sections.flatMap((s) => s.items).filter((i) => i.mobile).slice(0, 4)
  const active = (href: string) => (href === '/my' || href === '/hq' ? location === href : location === href || location.startsWith(href + '/'))
  // The schedule builder needs the whole screen: full width, and the side menu starts collapsed there.
  const wide = location === '/schedule'
  // Anyone can collapse or expand the side menu. Remembered on this device, separately for the
  // Schedule page (collapsed unless expanded) and every other page (expanded unless collapsed).
  const navKey = wide ? 'crew.nav.schedule' : 'crew.nav'
  const [navPrefs, setNavPrefs] = useState<Record<string, string | null>>(() => ({
    'crew.nav': localStorage.getItem('crew.nav'),
    'crew.nav.schedule': localStorage.getItem('crew.nav.schedule'),
  }))
  const collapsed = (navPrefs[navKey] ?? (wide ? 'collapsed' : 'expanded')) === 'collapsed'
  const setCollapsed = (c: boolean) => {
    const v = c ? 'collapsed' : 'expanded'
    localStorage.setItem(navKey, v)
    setNavPrefs((p) => ({ ...p, [navKey]: v }))
  }

  const sidebar = (
    <nav className="flex h-full flex-col gap-4 overflow-y-auto px-3 py-4">
      <div className="flex items-center gap-2.5 px-2">
        <Logo className="h-8 w-8" />
        <div className="min-w-0 flex-1">
          <div className="text-[17px] font-semibold leading-tight tracking-[-0.03em]">Crew</div>
          <div className="text-[11px] text-faint">Shadrach's Coffee</div>
        </div>
        {!menuOpen && <IconButton icon="chevronLeft" label="Collapse menu" onClick={() => setCollapsed(true)} />}
      </div>
      {isManager && me.managedStores.length > 1 && (
        <div className="px-1">
          <Select aria-label="Store" value={store?.id ?? ''} onChange={(e) => setStoreId(Number(e.target.value))} className="h-8 text-[13px]">
            {me.managedStores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      {sections.map((sec, i) => (
        <div key={i} className="flex flex-col gap-0.5">
          {sec.title && <div className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-faint">{sec.title}</div>}
          {sec.items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              className={cx(
                'relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-[13.5px] transition-[background-color,color] duration-150',
                active(it.href) ? 'bg-hover font-medium text-ink' : 'text-muted hover:bg-hover hover:text-ink',
              )}
            >
              {active(it.href) && <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-accent" />}
              <span className={active(it.href) ? 'text-accent' : ''}>
                <Icon name={it.icon} className="h-[18px] w-[18px]" />
              </span>
              {it.label}
              <CountBadge n={it.count ?? 0} />
            </Link>
          ))}
        </div>
      ))}
      <div className="mt-auto flex items-center gap-2 border-t border-line px-2 pt-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">
            {me.user.firstName} {me.user.lastName}
          </div>
          <div className="truncate text-[12px] text-faint">{ACCESS_LABEL[me.user.access]}</div>
        </div>
        <IconButton icon={theme === 'dark' ? 'sun' : 'moon'} label="Switch theme" onClick={toggle} />
        <IconButton icon="logout" label="Sign out" onClick={logout} />
      </div>
    </nav>
  )

  const rail = (
    <nav className="flex h-full flex-col items-center gap-1 overflow-y-auto py-3">
      <button type="button" onClick={() => setCollapsed(false)} aria-label="Expand menu" title="Expand menu" className="mb-1 flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg transition-[background-color] duration-150 hover:bg-hover">
        <Logo className="h-7 w-7" />
      </button>
      {sections.map((sec, i) => (
        <div key={i} className="flex flex-col items-center gap-0.5 border-t border-line pt-1.5">
          {sec.items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              title={it.label}
              aria-label={it.count ? `${it.label} (${it.count})` : it.label}
              className={cx(
                'relative flex h-9 w-10 items-center justify-center rounded-lg transition-[background-color,color] duration-150',
                active(it.href) ? 'bg-hover text-accent' : 'text-muted hover:bg-hover hover:text-ink',
              )}
            >
              {active(it.href) && <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-accent" />}
              <Icon name={it.icon} className="h-[18px] w-[18px]" />
              {!!it.count && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />}
            </Link>
          ))}
        </div>
      ))}
      <div className="mt-auto border-t border-line pt-2">
        <IconButton icon="chevronRight" label="Expand menu" onClick={() => setCollapsed(false)} />
      </div>
    </nav>
  )

  return (
    <div className={cx('min-h-dvh', collapsed ? 'md:pl-16' : 'md:pl-[17rem]')}>
      <aside className={cx('fixed inset-y-0 left-0 z-30 hidden border-r border-line bg-surface md:block', collapsed ? 'w-16' : 'w-[17rem]')}>{collapsed ? rail : sidebar}</aside>
      {/* Mobile header */}
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-surface/95 px-4 backdrop-blur md:hidden">
        <Logo className="h-6 w-6" />
        <span className="text-[15px] font-semibold tracking-[-0.02em]">Crew</span>
        {isManager && store && <span className="truncate text-[12.5px] text-muted">· {store.name}</span>}
        <IconButton icon="menu" label="Menu" className="ml-auto" onClick={() => setMenuOpen(true)} />
      </header>
      {menuOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] md:hidden" onClick={() => setMenuOpen(false)}>
          <div className="animate-scale-in absolute inset-y-0 left-0 w-[17rem] border-r border-line bg-surface shadow-lg" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </div>
        </div>
      )}
      <main className={cx('mx-auto px-4 pb-24 pt-5 md:pb-10', wide ? 'md:px-5 md:pt-5' : 'max-w-[1400px] md:px-8 md:pt-8')}>{children}</main>
      {/* Mobile tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {mobileItems.map((it) => (
          <Link key={it.href} href={it.href} className={cx('relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]', active(it.href) ? 'font-medium text-accent' : 'text-muted')}>
            <Icon name={it.icon} className="h-[18px] w-[18px]" />
            {it.label.replace('My ', '')}
            {!!it.count && <span className="absolute right-[calc(50%-18px)] top-1 h-2 w-2 rounded-full bg-accent" />}
          </Link>
        ))}
      </nav>
    </div>
  )
}
