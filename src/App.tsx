import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bus,
  CalendarClock,
  ClipboardCheck,
  Compass,
  FileClock,
  FileSpreadsheet,
  LogOut,
  MapPin,
  QrCode,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { I18nProvider, useI18n } from './i18n/index.tsx';
import { LoginView } from './components/LoginView.tsx';
import { ForcePasswordResetView } from './components/ForcePasswordResetView.tsx';
import { OnboardingView } from './components/OnboardingView.tsx';
import { ApprovalsPage } from './components/ApprovalsPage.tsx';
import { CsvImportPage } from './components/CsvImportPage.tsx';
import { RoutesStopsPage } from './components/RoutesStopsPage.tsx';
import { FleetQrPage } from './components/FleetQrPage.tsx';
import { SchedulesOverridesPage } from './components/SchedulesOverridesPage.tsx';
import { DriverTripPanel } from './components/DriverTripPanel.tsx';
import { NotificationsPanel } from './components/NotificationsPanel.tsx';
import { ParentPwaPortal } from './components/ParentPwaPortal.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PwaControls.tsx';
import { StudentPwaPortal } from './components/StudentPwaPortal.tsx';
import {
  AdminFleetMapPage,
  AdminSosBroadcastsPage,
} from './components/AdminFleetSosPage.tsx';
import { AdminDocumentsPage } from './components/AdminDocumentsPage.tsx';
import { AdminReportsAnalyticsPage } from './components/AdminReportsAnalyticsPage.tsx';

type NavSection =
  | 'FLEET_MAP'
  | 'SOS_BROADCASTS'
  | 'DOCUMENTS'
  | 'REPORTS'
  | 'APPROVALS'
  | 'ROUTES_STOPS'
  | 'FLEET_QR'
  | 'SCHEDULES'
  | 'CSV_IMPORT'
  | 'PORTAL_HOME'
  | 'NOTIFICATIONS'
  | 'ONBOARDING';

function getRoleTargetPath(session: NonNullable<ReturnType<typeof useAuth>['session']>): string {
  if (session.user.status === 'SUSPENDED') return '/suspended';
  const hasAdmin =
    session.roles.some((r) => r.roleCode === 'ADMIN') ||
    (session.user.role === 'ADMIN' && session.user.status === 'APPROVED');
  if (hasAdmin) return '/admin';

  if (session.user.status !== 'APPROVED' && session.roles.length === 0) {
    return '/onboarding';
  }

  const primaryRole = session.roles[0]?.roleCode || session.user.role;
  if (primaryRole === 'DRIVER') return '/driver';
  if (primaryRole === 'PARENT') return '/parent';
  return '/student';
}

function RolePortalHome({ role }: { role: 'DRIVER' | 'STUDENT' | 'PARENT' }) {
  const { session } = useAuth();
  if (!session) return null;

  if (role === 'STUDENT') {
    return <StudentPwaPortal />;
  }

  if (role === 'PARENT') {
    return <ParentPwaPortal />;
  }

  const collegeLabel = session.roles[0]
    ? `${session.roles[0].collegeCode} — ${session.roles[0].collegeName}`
    : session.colleges[0]?.name || 'UniBus Campus';

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Driver Portal</h1>
        <p className="text-sm text-slate-600 mt-1">
          Signed in as <span className="font-medium text-slate-900">{session.user.fullName}</span>
          {session.user.phoneE164 ? ` · ${session.user.phoneE164}` : ''} · {collegeLabel}
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Verified Account Details</h2>
          <span className="text-xs font-medium text-emerald-700">
            {session.user.role} · {session.user.status}
          </span>
        </div>

        <div className="divide-y divide-slate-100 text-sm">
          {session.driverProfile && (
            <>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-500">Employee Code</span>
                <span className="font-mono font-medium text-slate-900">
                  {session.driverProfile.employeeCode}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-500">Driving License</span>
                <span className="font-mono font-medium text-slate-900">
                  {session.driverProfile.licenseNumber} · Exp {session.driverProfile.licenseExpiryDate}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-500">Duty Status</span>
                <span className="font-medium text-slate-900">{session.driverProfile.status}</span>
              </div>
            </>
          )}
        </div>
      </section>

      <DriverTripPanel />
    </div>
  );
}

function WorkspaceShell() {
  const { session, loading, signOut } = useAuth();
  const { t } = useI18n();

  const [pathname, setPathname] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  const navigate = useCallback((nextPath: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
      setPathname(nextPath);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const adminRoles = session?.roles.filter((r) => r.roleCode === 'ADMIN') ?? [];
  const isAdmin =
    adminRoles.length > 0 || (session?.user.role === 'ADMIN' && session?.user.status === 'APPROVED');

  const [section, setSection] = useState<NavSection>('ONBOARDING');
  const [selectedCollegeId, setSelectedCollegeId] = useState('');

  useEffect(() => {
    if (loading) return;
    if (!session) {
      if (pathname !== '/login') {
        navigate('/login');
      }
      return;
    }

    const targetPath = getRoleTargetPath(session);
    const allowedPaths = isAdmin
      ? ['/admin', '/onboarding', '/notifications']
      : [targetPath, '/onboarding', '/board', '/notifications'];

    if (pathname === '/board' && !isAdmin && targetPath === '/student') {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/student${search}`);
        setPathname('/student');
      }
      return;
    }

    if (pathname === '/' || pathname === '/login' || !allowedPaths.includes(pathname)) {
      navigate(targetPath);
    }
  }, [loading, session, pathname, isAdmin, navigate]);

  useEffect(() => {
    if (!session) return;
    if (pathname === '/notifications') {
      setSection('NOTIFICATIONS');
      if (isAdmin && !selectedCollegeId) {
        const defaultCol = adminRoles[0]?.collegeId || session.colleges[0]?.id || '';
        if (defaultCol) setSelectedCollegeId(defaultCol);
      }
      return;
    }
    if (pathname === '/onboarding') {
      setSection('ONBOARDING');
      return;
    }
    if (isAdmin) {
      setSection((prev) =>
        prev === 'ONBOARDING' || prev === 'PORTAL_HOME' || prev === 'NOTIFICATIONS' ? 'APPROVALS' : prev
      );
      if (!selectedCollegeId) {
        const defaultCol = adminRoles[0]?.collegeId || session.colleges[0]?.id || '';
        if (defaultCol) setSelectedCollegeId(defaultCol);
      }
    } else if (session.user.status === 'APPROVED' || session.roles.length > 0) {
      setSection('PORTAL_HOME');
    } else {
      setSection('ONBOARDING');
    }
  }, [session, isAdmin, adminRoles, selectedCollegeId, pathname]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <OfflineIndicator />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-sm text-slate-600">{t('common.loading')}</div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <OfflineIndicator />
        <div className="flex-1">
          <LoginView />
        </div>
      </div>
    );
  }

  if (session.user.status === 'SUSPENDED') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <OfflineIndicator />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-red-700">
              <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h1 className="text-lg font-semibold text-slate-900">Account Suspended</h1>
            </div>
            <p className="text-sm text-slate-600">
              Your UniBus account ({session.user.phoneE164 || session.user.email}) is currently suspended. Contact your college Transport Admin for review.
            </p>
            <button
              type="button"
              onClick={signOut}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-xl"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>{t('common.signOut')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (session.user.mustResetPassword) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <OfflineIndicator />
        <div className="flex-1">
          <ForcePasswordResetView />
        </div>
      </div>
    );
  }

  const activeCollegeId =
    selectedCollegeId || adminRoles[0]?.collegeId || session.colleges[0]?.id || '';

  const nonAdminRole: 'DRIVER' | 'STUDENT' | 'PARENT' =
    (session.roles[0]?.roleCode as 'DRIVER' | 'STUDENT' | 'PARENT' | undefined) ||
    (session.user.role === 'DRIVER' || session.user.role === 'PARENT'
      ? session.user.role
      : 'STUDENT');

  const isApprovedPortalUser =
    !isAdmin && (session.user.status === 'APPROVED' || session.roles.length > 0);

  const breadcrumbLabel =
    section === 'FLEET_MAP'
      ? 'Admin / Live Fleet Map'
      : section === 'SOS_BROADCASTS'
        ? 'Admin / SOS Inbox & Broadcasts'
        : section === 'DOCUMENTS'
          ? 'Admin / Document Expiry Reminders'
          : section === 'REPORTS'
            ? 'Admin / Reports & Analytics'
            : section === 'APPROVALS'
              ? 'Admin / Onboarding Approvals'
              : section === 'ROUTES_STOPS'
                ? 'Admin / Routes & Stops'
                : section === 'FLEET_QR'
                  ? 'Admin / Buses & QR Stickers'
                  : section === 'SCHEDULES'
                    ? 'Admin / Schedules & Overrides'
                    : section === 'CSV_IMPORT'
                      ? 'Admin / Bulk CSV Import'
                      : section === 'PORTAL_HOME'
                        ? `${nonAdminRole} Portal`
                        : section === 'NOTIFICATIONS'
                          ? 'Alerts & Push Notifications'
                          : 'Onboarding & Access';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between shrink-0 print:hidden">
        <div className="p-5 space-y-6">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <Bus className="w-5 h-5 text-teal-700 shrink-0" aria-hidden="true" />
            <span className="text-base font-bold tracking-tight text-slate-900">
              {t('common.appName')}
            </span>
          </div>

          <nav className="flex md:flex-col gap-1 overflow-x-auto" aria-label="Primary navigation">
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('FLEET_MAP');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'FLEET_MAP'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.fleetMap')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('SOS_BROADCASTS');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'SOS_BROADCASTS'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.sosBroadcasts')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('DOCUMENTS');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'DOCUMENTS'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <FileClock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.docReminders')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('REPORTS');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'REPORTS'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.reports')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('APPROVALS');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'APPROVALS'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.approvals')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('ROUTES_STOPS');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'ROUTES_STOPS'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.routesStops')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('FLEET_QR');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'FLEET_QR'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.busesQr')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('SCHEDULES');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'SCHEDULES'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.schedulesTrips')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/admin');
                    setSection('CSV_IMPORT');
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    section === 'CSV_IMPORT'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('nav.csvImport')}</span>
                </button>
              </>
            )}

            {isApprovedPortalUser && (
              <button
                type="button"
                onClick={() => {
                  navigate(getRoleTargetPath(session));
                  setSection('PORTAL_HOME');
                }}
                className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  section === 'PORTAL_HOME'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Bus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('nav.myPortal')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                navigate('/notifications');
                setSection('NOTIFICATIONS');
              }}
              className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                section === 'NOTIFICATIONS'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('nav.alertsPush')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                navigate('/onboarding');
                setSection('ONBOARDING');
              }}
              className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                section === 'ONBOARDING'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('nav.myOnboarding')}</span>
            </button>
          </nav>
        </div>

        <div className="hidden md:block p-5 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-slate-900 truncate">{session.user.fullName}</div>
            <div className="text-slate-500 truncate">
              {session.roles.length > 0
                ? session.roles.map((r) => r.roleCode).join(' · ')
                : `${session.user.role} (${session.user.status})`}
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('common.signOut')}</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <OfflineIndicator />
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 print:hidden">
          <div className="text-xs text-slate-500 truncate">
            {t('common.appName')} / <span className="font-medium text-slate-900">{breadcrumbLabel}</span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            {isAdmin && adminRoles.length > 1 && (
              <select
                aria-label="Active College"
                value={activeCollegeId}
                onChange={(e) => setSelectedCollegeId(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
              >
                {adminRoles.map((r) => (
                  <option key={r.collegeId} value={r.collegeId}>
                    {r.collegeCode}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={signOut}
              className="md:hidden min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('common.signOut')}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {section === 'FLEET_MAP' && isAdmin ? (
            <AdminFleetMapPage
              collegeId={activeCollegeId}
              onOpenSosInbox={() => {
                navigate('/admin');
                setSection('SOS_BROADCASTS');
              }}
            />
          ) : section === 'SOS_BROADCASTS' && isAdmin ? (
            <AdminSosBroadcastsPage collegeId={activeCollegeId} />
          ) : section === 'DOCUMENTS' && isAdmin ? (
            <AdminDocumentsPage collegeId={activeCollegeId} />
          ) : section === 'REPORTS' && isAdmin ? (
            <AdminReportsAnalyticsPage collegeId={activeCollegeId} />
          ) : section === 'APPROVALS' && isAdmin ? (
            <ApprovalsPage collegeId={activeCollegeId} />
          ) : section === 'ROUTES_STOPS' && isAdmin ? (
            <RoutesStopsPage collegeId={activeCollegeId} />
          ) : section === 'FLEET_QR' && isAdmin ? (
            <FleetQrPage collegeId={activeCollegeId} />
          ) : section === 'SCHEDULES' && isAdmin ? (
            <SchedulesOverridesPage collegeId={activeCollegeId} />
          ) : section === 'CSV_IMPORT' && isAdmin ? (
            <CsvImportPage collegeId={activeCollegeId} />
          ) : section === 'PORTAL_HOME' && isApprovedPortalUser ? (
            <RolePortalHome role={nonAdminRole} />
          ) : section === 'NOTIFICATIONS' ? (
            <NotificationsPanel
              collegeId={activeCollegeId || undefined}
              canDispatch={isAdmin || (isApprovedPortalUser && nonAdminRole === 'DRIVER')}
              isAdmin={isAdmin}
            />
          ) : (
            <OnboardingView />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <WorkspaceShell />
      </AuthProvider>
    </I18nProvider>
  );
}
