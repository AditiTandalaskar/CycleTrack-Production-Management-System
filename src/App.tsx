import { APP_FULL_NAME, APP_NAME } from './branding';
import { useEffect, useState } from 'react';
import {
  BarChart3,
  CheckSquare,
  AlertTriangle,
  ClipboardList,
  Clock,
  Cpu,
  FilePlus2,
  FileText,
  History,
  Layers,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  Split,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, setAuthToken } from './api/client.ts';
import type { AuthUser, MetaPayload } from './types.ts';
import { LoginView } from './components/LoginView.tsx';
import { ChangePasswordView } from './components/ChangePasswordView.tsx';
import { OperatorWorkspace, type OperatorTab } from './components/OperatorWorkspace.tsx';
import { ManagementDashboard, type ManagementTab } from './components/ManagementDashboard.tsx';
import { SupervisorConsole } from './components/SupervisorConsole.tsx';
import { EntriesToCheckView } from './components/EntriesToCheckView.tsx';
import { AdminConsole, type OwnerTab } from './components/AdminConsole.tsx';
import { ReportsInsightsView } from './components/ReportsInsightsView.tsx';
import { PasswordResetRequestsView } from './components/PasswordResetRequestsView.tsx';

type NavKey =
  | `op:${OperatorTab}`
  | `mgmt:${ManagementTab}`
  | 'reports:insights'
  | 'sup:corrections'
  | 'sup:allocations'
  | 'sup:password-resets'
  | 'review:entries'
  | 'owner:password-requests'
  | `owner:${OwnerTab}`;

interface NavItem {
  key: NavKey;
  label: string;
  icon: typeof BarChart3;
  /** Red count shown next to the label, e.g. requests waiting. */
  badge?: number;
}

const ROLE_LABELS: Record<AuthUser['role'], string> = {
  operator: 'Operator',
  supervisor: 'Supervisor',
  manager: 'Manager',
  plant_head: 'Plant Head',
  owner: 'Owner',
};

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [meta, setMeta] = useState<MetaPayload | null>(null);
  const [activeNav, setActiveNav] = useState<NavKey>('op:overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [metaError, setMetaError] = useState('');
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [pendingResets, setPendingResets] = useState(0);
  const [entriesToCheck, setEntriesToCheck] = useState(0);

  async function loadPendingResets() {
    try {
      const res = await apiRequest<{ pending: unknown[] }>('/api/password-resets');
      setPendingResets(res.pending.length);
    } catch {
      // The badge is a convenience; ignore failures.
    }
  }

  const canHandleResets = Boolean(
    user && !user.must_change_password && (user.role === 'supervisor' || user.role === 'owner')
  );

  async function loadEntriesToCheck() {
    try {
      const res = await apiRequest<{ pending: unknown[] }>('/api/review-queue');
      setEntriesToCheck(res.pending.length);
    } catch {
      // The badge is a convenience; ignore failures.
    }
  }

  useEffect(() => {
    if (!canHandleResets) {
      setPendingResets(0);
      setEntriesToCheck(0);
      return;
    }
    const refreshBadges = () => {
      loadPendingResets();
      loadEntriesToCheck();
    };
    refreshBadges();
    const timer = window.setInterval(refreshBadges, 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canHandleResets, user?.id]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  async function loadMeta() {
    setMetaError('');
    try {
      const res = await apiRequest<MetaPayload>('/api/meta');
      setMeta(res);
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : 'Failed to load configuration.');
    }
  }

  function handleLoginSuccess(loggedInUser: AuthUser) {
    setUser(loggedInUser);
    if (loggedInUser.role === 'operator') {
      setActiveNav('op:overview');
    } else if (loggedInUser.role === 'supervisor') {
      setActiveNav('sup:corrections');
    } else {
      setActiveNav('mgmt:overview');
    }
    if (!loggedInUser.must_change_password) {
      loadMeta();
    }
  }

  function handlePasswordChanged(updatedUser: AuthUser) {
    const wasRequired = Boolean(user?.must_change_password);
    setUser(updatedUser);
    setShowPasswordDialog(false);
    if (wasRequired) {
      loadMeta();
    }
  }

  function handleSignOut() {
    setAuthToken(null);
    setUser(null);
    setMeta(null);
    setMobileMenuOpen(false);
    setShowPasswordDialog(false);
  }

  if (user && user.must_change_password) {
    return (
      <ChangePasswordView
        user={user}
        mode="required"
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        onDone={handlePasswordChanged}
        onSignOut={handleSignOut}
      />
    );
  }

  if (!user) {
    return (
      <LoginView
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  const navItems: NavItem[] =
    user.role === 'operator'
      ? [
          { key: 'op:overview', label: 'My Overview', icon: BarChart3 },
          { key: 'op:entry', label: 'Log Shift Production', icon: FilePlus2 },
          { key: 'op:records', label: 'My Records', icon: ClipboardList },
          { key: 'op:corrections', label: 'Correction Requests', icon: CheckSquare },
        ]
      : user.role === 'supervisor'
        ? [
            { key: 'sup:corrections', label: 'Review Corrections', icon: CheckSquare },
            { key: 'review:entries', label: 'Entries to Check', icon: AlertTriangle, badge: entriesToCheck },
            { key: 'sup:allocations', label: 'Split-Shift Hours', icon: Split },
            { key: 'sup:password-resets', label: 'Password Requests', icon: KeyRound, badge: pendingResets },
            { key: 'reports:insights', label: 'Reports & AI Insights', icon: FileText },
            { key: 'mgmt:overview', label: 'Production Overview', icon: BarChart3 },
            { key: 'mgmt:machines', label: 'Machine Performance', icon: Cpu },
            { key: 'mgmt:jobs', label: 'Job & Operations', icon: Layers },
            { key: 'mgmt:downtime', label: 'Downtime Analysis', icon: Clock },
            { key: 'mgmt:people', label: 'Operators & Shifts', icon: Users },
            { key: 'mgmt:records', label: 'All Records', icon: ClipboardList },
          ]
        : user.role === 'manager' || user.role === 'plant_head'
          ? [
              { key: 'mgmt:overview', label: 'Production Overview', icon: BarChart3 },
              { key: 'reports:insights', label: 'Reports & AI Insights', icon: FileText },
              { key: 'mgmt:machines', label: 'Machine Performance', icon: Cpu },
              { key: 'mgmt:jobs', label: 'Job & Operations', icon: Layers },
              { key: 'mgmt:downtime', label: 'Downtime Analysis', icon: Clock },
            { key: 'mgmt:people', label: 'Operators & Shifts', icon: Users },
              { key: 'mgmt:records', label: 'All Records & CSV', icon: ClipboardList },
            ]
          : [
              { key: 'mgmt:overview', label: 'Production Overview', icon: BarChart3 },
              { key: 'reports:insights', label: 'Reports & AI Insights', icon: FileText },
              { key: 'owner:permissions', label: 'Supervisor Permissions', icon: ShieldCheck },
              { key: 'owner:audit', label: 'Activity & Audit Trail', icon: History },
              { key: 'owner:password-requests', label: 'Password Requests', icon: KeyRound, badge: pendingResets },
              { key: 'review:entries', label: 'Entries to Check', icon: AlertTriangle, badge: entriesToCheck },
              { key: 'mgmt:machines', label: 'Machine Performance', icon: Cpu },
              { key: 'mgmt:jobs', label: 'Job & Operations', icon: Layers },
              { key: 'mgmt:downtime', label: 'Downtime Analysis', icon: Clock },
            { key: 'mgmt:people', label: 'Operators & Shifts', icon: Users },
              { key: 'mgmt:records', label: 'All Records & CSV', icon: ClipboardList },
              { key: 'sup:allocations', label: 'Split-Shift Hours', icon: Split },
              { key: 'owner:master', label: 'Master Data & Settings', icon: Settings },
              { key: 'owner:users', label: 'User Accounts', icon: Users },
            ];

  const currentNavLabel = navItems.find((n) => n.key === activeNav)?.label ?? 'Workspace';

  return (
    <div className="min-h-screen bg-[#F4F8FC] dark:bg-[#071222] text-[#0B1F3A] dark:text-[#F1F6FC] flex">
      {/* Sidebar Navigation (Desktop) */}
      <aside className="hidden lg:flex lg:w-[260px] lg:flex-col lg:shrink-0 bg-white dark:bg-[#0D1E36] border-r border-[#DCE7F3] dark:border-[#1A3152]">
        <div className="px-5 py-5 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <div className="text-base font-bold leading-snug text-[#0B1F3A] dark:text-white">
            {APP_NAME}
          </div>
          <div className="mt-1 text-xs text-[#556F8C] dark:text-[#9FB8D6]">
            Production Management System
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveNav(item.key)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#0284C7] dark:bg-[#0EA5E9] text-white'
                    : 'text-[#3E5673] dark:text-[#B4C8E0] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B] hover:text-[#0B1F3A] dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.badge ? (
                  <span
                    className="ml-auto min-w-[1.25rem] px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[11px] font-bold text-center"
                    aria-label={`${item.badge} waiting`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#DCE7F3] dark:border-[#1A3152] space-y-2 text-xs">
          <div className="font-semibold text-[#0B1F3A] dark:text-white truncate">
            {user.full_name}
          </div>
          <div className="text-[#556F8C] dark:text-[#9FB8D6] font-mono">
            {ROLE_LABELS[user.role]} · {user.employee_code}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-full bg-white dark:bg-[#0D1E36] border-r border-[#DCE7F3] dark:border-[#1A3152] flex flex-col">
            <div className="px-5 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#0B1F3A] dark:text-white">
                {APP_FULL_NAME}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeNav === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.key);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap ${
                      isActive
                        ? 'bg-[#0284C7] text-white'
                        : 'text-[#3E5673] dark:text-[#B4C8E0] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white dark:bg-[#0D1E36] border-b border-[#DCE7F3] dark:border-[#1A3152] px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#DCE7F3] dark:border-[#1A3152]"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-xs text-[#556F8C] dark:text-[#9FB8D6] truncate lg:hidden">
                {APP_FULL_NAME}
              </div>
              <h1 className="text-base sm:text-lg font-bold text-[#0B1F3A] dark:text-white truncate">
                {currentNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] bg-[#F4F8FC] dark:bg-[#13294B] text-[#0B1F3A] dark:text-[#E2E8F0] hover:bg-[#E7F0FA] dark:hover:bg-[#1A365D] whitespace-nowrap shrink-0"
              aria-label="Toggle light or dark theme"
            >
              {darkMode ? (
                <Sun className="w-3.5 h-3.5 text-[#38BDF8]" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-[#0284C7]" />
              )}
              <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPasswordDialog(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B] whitespace-nowrap shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Change Password</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B] whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        {showPasswordDialog && (
          <ChangePasswordView
            user={user}
            mode="voluntary"
            darkMode={darkMode}
            onDone={handlePasswordChanged}
            onCancel={() => setShowPasswordDialog(false)}
          />
        )}

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {metaError && (
            <div
              role="alert"
              className="mb-4 p-4 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200"
            >
              {metaError}
            </div>
          )}

          {!meta ? (
            <div className="py-12 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
              Loading production configuration...
            </div>
          ) : (
            <>
              {user.role === 'operator' && activeNav.startsWith('op:') && (
                <OperatorWorkspace
                  user={user}
                  meta={meta}
                  activeTab={activeNav.slice(3) as OperatorTab}
                  onChangeTab={(tab) => setActiveNav(`op:${tab}`)}
                />
              )}

              {user.role !== 'operator' && activeNav.startsWith('mgmt:') && (
                <ManagementDashboard
                  user={user}
                  meta={meta}
                  activeTab={activeNav.slice(5) as ManagementTab}
                  onOpenReports={() => setActiveNav('reports:insights')}
                />
              )}

              {user.role !== 'operator' && activeNav === 'reports:insights' && (
                <ReportsInsightsView user={user} />
              )}

              {(user.role === 'supervisor' || user.role === 'owner') &&
                activeNav === 'sup:allocations' && (
                  <SupervisorConsole meta={meta} mode="allocations" />
                )}

              {user.role === 'supervisor' && activeNav === 'sup:corrections' && (
                <SupervisorConsole meta={meta} mode="corrections" />
              )}

              {user.role === 'supervisor' && activeNav === 'sup:password-resets' && (
                <PasswordResetRequestsView viewer="supervisor" onChanged={loadPendingResets} />
              )}

              {(user.role === 'supervisor' || user.role === 'owner') && activeNav === 'review:entries' && (
                <EntriesToCheckView onChanged={loadEntriesToCheck} />
              )}

              {user.role === 'owner' && activeNav === 'owner:password-requests' && (
                <PasswordResetRequestsView viewer="owner" onChanged={loadPendingResets} />
              )}

              {user.role === 'owner' && activeNav.startsWith('owner:') && activeNav !== 'owner:password-requests' && (
                <AdminConsole
                  activeTab={activeNav.slice(6) as OwnerTab}
                  onMetaUpdated={loadMeta}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
