import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  FileText,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  PlusCircle,
  Shield,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { AdminDashboardView } from './components/AdminDashboardView';
import { AuthPanel } from './components/AuthPanel';
import { CleanupTeamView } from './components/CleanupTeamView';
import { NotificationsView } from './components/NotificationsView';
import { ProfileView } from './components/ProfileView';
import { ReportDetailModal } from './components/ReportDetailModal';
import { ReportsExplorerView } from './components/ReportsExplorerView';
import { ReportSubmissionView } from './components/ReportSubmissionView';
import { useAuth } from './context/AuthContext';
import { readApiJson } from './lib/apiClient';
import {
  subscribeActivityLogs,
  subscribeCleanupEvidence,
  subscribeCleanupTasks,
  subscribeCleanupTeams,
  subscribeNotifications,
  subscribePublicReports,
} from './lib/firestoreService';
import type {
  ActivityLog,
  CleanupEvidence,
  CleanupTask,
  CleanupTeam,
  DrainReport,
  NotificationItem,
} from './shared/types';

type NavSection =
  | 'live_map'
  | 'submit_report'
  | 'my_reports'
  | 'team_tasks'
  | 'admin_console'
  | 'notifications'
  | 'profile';

interface HealthStatus {
  status: string;
  firebaseConfigured: boolean;
  geminiConfigured: boolean;
  cloudinaryConfigured: boolean;
  warnings: string[];
  errors: string[];
}

export default function App() {
  const { user, profile, authReady } = useAuth();
  const [activeSection, setActiveSection] = useState<NavSection>('live_map');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedReport, setSelectedReport] = useState<DrainReport | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);

  // Real Firestore live collections
  const [reports, setReports] = useState<DrainReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [teams, setTeams] = useState<CleanupTeam[]>([]);
  const [tasks, setTasks] = useState<CleanupTask[]>([]);
  const [evidenceList, setEvidenceList] = useState<CleanupEvidence[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);

  // Check backend configuration health
  useEffect(() => {
    fetch('/api/health')
      .then((r) => readApiJson<HealthStatus>(r))
      .then((d) => setHealth(d))
      .catch(() => null);
  }, []);

  // Subscribe to public civic drainage reports
  useEffect(() => {
    setReportsLoading(true);
    const unsub = subscribePublicReports(
      (items) => {
        setReports(items);
        setReportsLoading(false);
      },
      (err) => {
        setDataError(err.message);
        setReportsLoading(false);
      }
    );
    return () => unsub();
  }, []);

  // Authenticated role-scoped subscriptions
  useEffect(() => {
    if (!authReady || !user || !profile) {
      setTeams([]);
      setTasks([]);
      setEvidenceList([]);
      setNotifications([]);
      setActivityLogs([]);
      return;
    }

    const isAdmin = profile.role === 'admin';
    const isTeamOrAdmin = isAdmin || profile.role === 'team_member';

    const unsubs = [
      subscribeNotifications(user.uid, setNotifications, (e) => setDataError(e.message)),
      subscribeCleanupEvidence(isAdmin, user.uid, profile.role, setEvidenceList, (e) =>
        setDataError(e.message)
      ),
      subscribeActivityLogs(isAdmin, user.uid, setActivityLogs, (e) => setDataError(e.message)),
    ];

    if (isTeamOrAdmin) {
      unsubs.push(
        subscribeCleanupTeams(isAdmin, user.uid, setTeams, (e) => setDataError(e.message)),
        subscribeCleanupTasks(isAdmin, user.uid, setTasks, (e) => setDataError(e.message))
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, profile]);

  const myReports = useMemo(
    () => (user ? reports.filter((r) => r.reporterId === user.uid) : []),
    [reports, user]
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const selectedTask = useMemo(() => {
    if (!selectedReport?.assignedTaskId) return undefined;
    return tasks.find((t) => t.id === selectedReport.assignedTaskId);
  }, [selectedReport, tasks]);

  const selectedEvidence = useMemo(() => {
    if (!selectedReport) return [];
    return evidenceList.filter((e) => e.reportId === selectedReport.id);
  }, [selectedReport, evidenceList]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">Initializing NALVORIQ AI...</div>
      </div>
    );
  }

  // Unauthenticated Public Civic Portal
  if (!user || !profile) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        {/* Strict 3-Zone Top Bar Contract */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
            <a
              href="#top"
              className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              NALVORIQ AI
            </a>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
              <a
                href="#live-map"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Live Map
              </a>
              <a
                href="#workflow"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Workflow
              </a>
              <a
                href="#agent"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                AI Agent
              </a>
              <a
                href="#sign-in"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </a>
            </nav>

            <div className="shrink-0">
              <a
                href="#sign-in"
                className="inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Report Drainage Issue
              </a>
            </div>
          </div>
        </header>

        <main id="top" className="flex-1">
          {health &&
            (!health.firebaseConfigured ||
              !health.geminiConfigured ||
              !health.cloudinaryConfigured) && (
              <div className="max-w-7xl mx-auto px-6 pt-4">
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    <span className="font-semibold">Configuration notice:</span>{' '}
                    {[...health.errors, ...health.warnings].join(' ')}
                  </div>
                </div>
              </div>
            )}

          {/* Hero Split */}
          <section className="max-w-7xl mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-xs font-semibold tracking-wide text-teal-700">
                Civic Flood Prevention Platform
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 leading-tight [text-wrap:balance]">
                Report Early. Respond Smartly. Prevent Urban Flooding.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                NALVORIQ AI connects neighborhood residents, municipal dispatchers, and verified
                cleanup crews through real photo evidence, geographic duplicate detection, and
                transparent AI triage.
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <a
                  href="#sign-in"
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                >
                  Sign In to Submit Report
                </a>
                <a
                  href="#live-map"
                  className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Explore Live Map
                </a>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[300px] rounded-xl overflow-hidden border border-slate-200 bg-slate-200">
                <img
                  src="/src/assets/images/civic_stormwater_hero_1796307433717.jpg"
                  alt="Urban street storm drain infrastructure after rain"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </section>

          {/* Live Public Map */}
          <section id="live-map" className="max-w-7xl mx-auto px-6 py-10 border-t border-slate-200">
            <ReportsExplorerView
              title="Live Community Drainage Map"
              subtitle="Real submitted reports stored in Firestore. Public pins respect reporter location privacy."
              reports={reports}
              loading={reportsLoading}
              showExactLocations={false}
              onSelectReport={(r) => setSelectedReport(r)}
            />
          </section>

          {/* How the Agentic Workflow Works */}
          <section id="workflow" className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200">
            <div className="max-w-2xl mb-8">
              <h2 className="text-2xl font-bold text-slate-900">
                End-to-End Verification Workflow
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Every stage is backed by database records, tool-using Gemini inspection, and human
                accountability.
              </p>
            </div>

            <div id="agent" className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                <p className="text-xs font-mono font-semibold text-teal-700">01. Resident Intake</p>
                <h3 className="text-base font-bold text-slate-900">
                  Photo, GPS & AI Pre-Check
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Residents submit real drain photos and coordinates. The AI agent inspects visible
                  conditions, checks nearby duplicates, and separates observed facts from unknowns.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                <p className="text-xs font-mono font-semibold text-teal-700">
                  02. Admin Dispatch
                </p>
                <h3 className="text-base font-bold text-slate-900">
                  Duplicate & Team Matching
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Administrators review flagged duplicates, consult AI team proximity/capability
                  recommendations, and approve verified cleanup task assignments.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                <p className="text-xs font-mono font-semibold text-teal-700">
                  03. Verified Cleanup
                </p>
                <h3 className="text-base font-bold text-slate-900">
                  Before-and-After Proof
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Cleanup teams upload before-and-after photos. Gemini vision compares both images
                  cautiously before an administrator confirms final completion.
                </p>
              </div>
            </div>
          </section>

          {/* Authentication Section */}
          <section
            id="sign-in"
            className="max-w-7xl mx-auto px-6 py-12 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start"
          >
            <div className="lg:col-span-6 space-y-4">
              <h2 className="text-2xl font-bold text-slate-900">
                Access Your Civic Workspace
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed max-w-lg">
                Sign in with Google or create an email-and-password account to submit drainage
                reports, track cleanup progress, or manage municipal operations. Role permissions
                are enforced server-side and in Firestore security rules.
              </p>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-xs text-slate-700 max-w-lg">
                <p className="font-semibold text-slate-900">Role-Based Access Levels</p>
                <p>
                  <span className="font-semibold">Resident:</span> Submit reports with photo &amp;
                  coordinates, preview AI triage, track task status.
                </p>
                <p>
                  <span className="font-semibold">Cleanup Team Member:</span> Accept tasks, update
                  field progress, upload before/after verification photos.
                </p>
                <p>
                  <span className="font-semibold">Administrator:</span> Triage reports, merge
                  duplicates, register teams, approve assignments &amp; completions.
                </p>
              </div>
            </div>

            <div className="lg:col-span-6 flex justify-start lg:justify-end">
              <AuthPanel />
            </div>
          </section>
        </main>

        <footer className="bg-white border-t border-slate-200 py-6 px-6 text-xs text-slate-500">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
            <span>NALVORIQ AI — Report Early. Respond Smartly. Prevent Urban Flooding.</span>
            <span>Built for DevFest Pakistan 2026</span>
          </div>
        </footer>

        {selectedReport && (
          <ReportDetailModal
            report={selectedReport}
            onClose={() => setSelectedReport(null)}
          />
        )}
      </div>
    );
  }

  // Authenticated Role-Aware Workspace
  const isAdmin = profile.role === 'admin';
  const isTeamOrAdmin = isAdmin || profile.role === 'team_member';

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof MapIcon;
    visible: boolean;
    badge?: number;
  }> = [
    { id: 'live_map', label: 'Live Map & Reports', icon: MapIcon, visible: true },
    { id: 'submit_report', label: 'Submit Report', icon: PlusCircle, visible: true },
    { id: 'my_reports', label: 'My Reports', icon: FileText, visible: true },
    { id: 'team_tasks', label: 'Cleanup Tasks', icon: Wrench, visible: isTeamOrAdmin },
    { id: 'admin_console', label: 'Admin Console', icon: LayoutDashboard, visible: isAdmin },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      visible: true,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    { id: 'profile', label: 'Account & Profile', icon: User, visible: true },
  ];

  const activeLabel = navItems.find((n) => n.id === activeSection)?.label || 'Live Map';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-white border-r border-slate-200 shrink-0">
        <div className="px-5 py-4 border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900">NALVORIQ AI</span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Primary Workspace Navigation">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                    active
                      ? 'bg-teal-50 text-teal-900 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="font-mono text-xs font-semibold text-teal-800 tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs">
          <p className="font-semibold text-slate-900 truncate">{profile.displayName}</p>
          <p className="text-slate-500 capitalize">
            {profile.role.replace('_', ' ')} · {profile.email}
          </p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200 z-50">
            <div className="px-4 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-lg font-bold text-slate-900">NALVORIQ AI</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems
                .filter((item) => item.visible)
                .map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg ${
                        active ? 'bg-teal-50 text-teal-900 font-semibold' : 'text-slate-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="font-mono text-xs font-semibold text-teal-800">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-600 truncate">
              <span className="text-slate-400">Workspace / </span>
              <span className="text-slate-900 font-semibold">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('notifications')}
              aria-label={`View notifications (${unreadCount} unread)`}
              className="relative p-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 px-1 text-[10px] font-mono font-bold bg-teal-700 text-white rounded">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('submit_report')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              Report Issue
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-5">
          {health &&
            (!health.firebaseConfigured ||
              !health.geminiConfigured ||
              !health.cloudinaryConfigured) && (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <span>{[...health.errors, ...health.warnings].join(' ')}</span>
              </div>
            )}

          {dataError && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              Database notice: {dataError}
            </div>
          )}

          {activeSection === 'live_map' && (
            <ReportsExplorerView
              title="Live Drainage Map & Reports"
              subtitle="All real community drainage and flood-risk submissions stored in Firestore."
              reports={reports}
              loading={reportsLoading}
              showExactLocations={isTeamOrAdmin}
              currentUid={user.uid}
              onSelectReport={(r) => setSelectedReport(r)}
              onCreateNew={() => setActiveSection('submit_report')}
            />
          )}

          {activeSection === 'submit_report' && (
            <ReportSubmissionView
              onReportSubmitted={() => {
                setActiveSection('my_reports');
              }}
            />
          )}

          {activeSection === 'my_reports' && (
            <ReportsExplorerView
              title="My Submitted Reports"
              subtitle="Track real-time status, AI assessments, and cleanup progress for your reports."
              reports={myReports}
              loading={reportsLoading}
              showExactLocations={true}
              currentUid={user.uid}
              onSelectReport={(r) => setSelectedReport(r)}
              onCreateNew={() => setActiveSection('submit_report')}
            />
          )}

          {activeSection === 'team_tasks' &&
            (isTeamOrAdmin ? (
              <CleanupTeamView
                teams={teams}
                tasks={tasks}
                reports={reports}
                evidenceList={evidenceList}
                onSelectReport={(r) => setSelectedReport(r)}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
                <Shield className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-900">Cleanup Team Role Required</p>
                <p className="text-xs text-slate-600">
                  Only verified cleanup team members or administrators can access field task
                  operations.
                </p>
              </div>
            ))}

          {activeSection === 'admin_console' &&
            (isAdmin ? (
              <AdminDashboardView
                reports={reports}
                teams={teams}
                tasks={tasks}
                evidenceList={evidenceList}
                activityLogs={activityLogs}
                onSelectReport={(r) => setSelectedReport(r)}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
                <Shield className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-900">Administrator Access Required</p>
                <p className="text-xs text-slate-600">
                  Administrator permissions are strictly enforced on the backend and Firestore
                  security rules.
                </p>
              </div>
            ))}

          {activeSection === 'notifications' && (
            <NotificationsView
              notifications={notifications}
              reports={reports}
              onInspectReport={(r) => setSelectedReport(r)}
            />
          )}

          {activeSection === 'profile' && <ProfileView />}
        </main>
      </div>

      {selectedReport && (
        <ReportDetailModal
          report={selectedReport}
          currentUid={user.uid}
          viewerRole={profile.role}
          task={selectedTask}
          evidenceList={selectedEvidence}
          onClose={() => setSelectedReport(null)}
        />
      )}
    </div>
  );
}
