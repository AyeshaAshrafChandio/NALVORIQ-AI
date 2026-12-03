import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  GitMerge,
  Loader2,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  assignUserRoleByAdmin,
  createCleanupTeamRecord,
  decideCleanupEvidenceByAdmin,
  listAllUsersForAdmin,
  mergeDuplicateReportByAdmin,
  updateTeamByAdminOrMember,
} from '../lib/firestoreService';
import type {
  ActivityLog,
  CleanupEvidence,
  CleanupTask,
  CleanupTeam,
  DrainReport,
  TeamAvailability,
  UserProfile,
  UserRole,
} from '../shared/types';
import { computeDashboardStats, validateCleanupTeamInput } from '../shared/validation';
import { LeafletMap } from './LeafletMap';
import { formatRelativeDate, PriorityText, StatusText } from './StatusMeta';

interface AdminDashboardViewProps {
  reports: DrainReport[];
  teams: CleanupTeam[];
  tasks: CleanupTask[];
  evidenceList: CleanupEvidence[];
  activityLogs: ActivityLog[];
  onSelectReport: (report: DrainReport) => void;
}

interface TeamRecommendationResponse {
  recommendedTeamId: string | null;
  recommendedTeamName: string | null;
  reasoning: string;
  rankedOptions?: Array<{
    teamId: string;
    teamName: string;
    distanceKm: number;
    score: number;
    reasons: string[];
  }>;
}

export function AdminDashboardView({
  reports,
  teams,
  tasks,
  evidenceList,
  activityLogs,
  onSelectReport,
}: AdminDashboardViewProps) {
  const { user, profile, idToken } = useAuth();
  const [tab, setTab] = useState<'overview' | 'triage' | 'duplicates' | 'teams' | 'evidence' | 'users'>(
    'overview'
  );
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Team recommendation state keyed by reportId
  const [recommendations, setRecommendations] = useState<
    Record<string, TeamRecommendationResponse>
  >({});
  const [selectedTeamByReport, setSelectedTeamByReport] = useState<Record<string, string>>({});
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});

  // Register new cleanup team form
  const [teamName, setTeamName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [serviceArea, setServiceArea] = useState('');
  const [serviceCoords, setServiceCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [serviceRadiusKm, setServiceRadiusKm] = useState('5');
  const [capabilitiesInput, setCapabilitiesInput] = useState('Blocked drain, Suction pump, Desilting');
  const [availability, setAvailability] = useState<TeamAvailability>('available');
  const [verified, setVerified] = useState(true);
  const [memberEmailToLink, setMemberEmailToLink] = useState('');

  // Evidence decision notes
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  const stats = useMemo(
    () => computeDashboardStats({ reports, teams, tasks }),
    [reports, teams, tasks]
  );

  const reportsById = useMemo(() => new Map(reports.map((r) => [r.id, r])), [reports]);

  useEffect(() => {
    listAllUsersForAdmin()
      .then((list) => setUsers(list))
      .catch(() => setUsers([]));
  }, []);

  const awaitingReviewReports = useMemo(
    () =>
      reports.filter((r) =>
        ['submitted', 'ai_analyzed', 'awaiting_review', 'assignment_proposed'].includes(r.status)
      ),
    [reports]
  );

  const duplicateQueue = useMemo(
    () =>
      reports.filter(
        (r) =>
          r.status !== 'merged_duplicate' &&
          Array.isArray(r.possibleDuplicateIds) &&
          r.possibleDuplicateIds.length > 0
      ),
    [reports]
  );

  const pendingEvidence = useMemo(
    () => evidenceList.filter((e) => e.adminDecision === 'pending'),
    [evidenceList]
  );

  const handleRecommendTeam = async (reportId: string) => {
    if (!idToken) return;
    setErrorMsg(null);
    setBusyKey(`rec_${reportId}`);
    try {
      const resp = await fetch('/api/agent/recommend-team', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reportId }),
      });
      const data = (await resp.json()) as {
        recommendation?: TeamRecommendationResponse;
        error?: string;
      };
      if (!resp.ok || !data.recommendation) {
        throw new Error(data.error || 'Failed to recommend team.');
      }
      setRecommendations((p) => ({ ...p, [reportId]: data.recommendation! }));
      if (data.recommendation.recommendedTeamId) {
        setSelectedTeamByReport((p) => ({
          ...p,
          [reportId]: data.recommendation!.recommendedTeamId!,
        }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Team recommendation failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleApproveAssignment = async (report: DrainReport) => {
    if (!idToken) return;
    const teamId = selectedTeamByReport[report.id];
    if (!teamId) {
      setErrorMsg('Select a verified cleanup team before approving assignment.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyKey(`assign_${report.id}`);
    try {
      const recReason =
        recommendations[report.id]?.reasoning ||
        `Administrator approved assignment for ${report.category} report.`;
      const resp = await fetch('/api/agent/approve-assignment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reportId: report.id,
          teamId,
          priority: report.priority,
          aiRecommendationReason: recReason.slice(0, 600),
        }),
      });
      const data = (await resp.json()) as { taskId?: string; teamName?: string; error?: string };
      if (!resp.ok || !data.taskId) {
        throw new Error(data.error || 'Assignment failed.');
      }
      setSuccessMsg(`Approved assignment: Created task ${data.taskId} for ${data.teamName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to assign team.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectDecision = async (
    report: DrainReport,
    action: 'reject_recommendation' | 'reject_report'
  ) => {
    if (!idToken) return;
    const reason = (rejectionReasons[report.id] || '').trim();
    if (reason.length < 3) {
      setErrorMsg('Enter a brief reason (at least 3 characters) before rejecting.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyKey(`rej_${report.id}`);
    try {
      const resp = await fetch('/api/agent/reject-recommendation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reportId: report.id,
          action,
          reason,
        }),
      });
      const data = (await resp.json()) as { status?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to record rejection.');
      }
      setSuccessMsg(
        action === 'reject_report'
          ? `Report ${report.id} marked rejected.`
          : `Rejected AI team proposal for ${report.id}; returned to review queue.`
      );
      setRejectionReasons((p) => ({ ...p, [report.id]: '' }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegisterTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const caps = capabilitiesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const validation = validateCleanupTeamInput({
      name: teamName,
      contactName,
      contactPhone,
      contactEmail: contactEmail || undefined,
      serviceArea,
      serviceLat: serviceCoords?.lat,
      serviceLng: serviceCoords?.lng,
      serviceRadiusKm: Number(serviceRadiusKm),
      capabilities: caps,
      availability,
    });

    if (!validation.valid) {
      setErrorMsg(validation.errors[0]);
      return;
    }

    const matchedUser = memberEmailToLink.trim()
      ? users.find((u) => u.email.toLowerCase() === memberEmailToLink.trim().toLowerCase())
      : undefined;

    setBusyKey('register_team');
    try {
      const teamId = await createCleanupTeamRecord(
        {
          name: teamName,
          contactName,
          contactPhone,
          contactEmail: contactEmail || undefined,
          serviceArea,
          serviceLat: serviceCoords!.lat,
          serviceLng: serviceCoords!.lng,
          serviceRadiusKm: Number(serviceRadiusKm),
          capabilities: caps,
          availability,
          verified,
          memberUids: matchedUser ? [matchedUser.uid] : [user.uid],
        },
        { uid: user.uid, name: profile.displayName }
      );

      if (matchedUser) {
        await assignUserRoleByAdmin({
          targetUser: matchedUser,
          newRole: 'team_member',
          teamId,
          admin: { uid: user.uid, name: profile.displayName },
        });
      }

      setSuccessMsg(`Cleanup team "${teamName}" registered (${teamId}).`);
      setTeamName('');
      setContactName('');
      setContactPhone('');
      setContactEmail('');
      setServiceArea('');
      setMemberEmailToLink('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to register team.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleMergeDuplicate = async (duplicateReport: DrainReport, canonicalId: string) => {
    if (!user || !profile) return;
    setErrorMsg(null);
    setBusyKey(`dup_${duplicateReport.id}`);
    try {
      await mergeDuplicateReportByAdmin({
        duplicateReportId: duplicateReport.id,
        canonicalReportId: canonicalId,
        duplicateReporterId: duplicateReport.reporterId,
        adminUid: user.uid,
        adminName: profile.displayName,
      });
      setSuccessMsg(`Marked ${duplicateReport.id} as duplicate of ${canonicalId}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to merge duplicate.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleEvidenceDecision = async (
    ev: CleanupEvidence,
    decision: 'approved' | 'rejected'
  ) => {
    if (!user || !profile) return;
    setErrorMsg(null);
    setBusyKey(`ev_${ev.id}`);
    try {
      await decideCleanupEvidenceByAdmin({
        evidence: ev,
        decision,
        notes:
          decisionNotes[ev.id] ||
          (decision === 'approved'
            ? 'Verified before/after evidence. Drainage clearance approved.'
            : 'Please upload clearer after-cleanup proof.'),
        admin: { uid: user.uid, name: profile.displayName },
      });
      setSuccessMsg(`Evidence ${ev.id} marked ${decision}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record decision.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateRole = async (target: UserProfile, newRole: UserRole, teamId?: string) => {
    if (!user || !profile) return;
    setErrorMsg(null);
    setBusyKey(`user_${target.uid}`);
    try {
      await assignUserRoleByAdmin({
        targetUser: target,
        newRole,
        teamId,
        admin: { uid: user.uid, name: profile.displayName },
      });
      const updated = await listAllUsersForAdmin();
      setUsers(updated);
      setSuccessMsg(`Updated ${target.email} to ${newRole}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update user role.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Administrator Operations Console</h1>
          <p className="text-sm text-slate-600 mt-1">
            Live metrics, triage dispatch, duplicate confirmation, cleanup team registry, and
            evidence audit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
          {(
            [
              ['overview', 'Overview'],
              ['triage', `Triage (${awaitingReviewReports.length})`],
              ['duplicates', `Duplicates (${duplicateQueue.length})`],
              ['teams', `Teams (${teams.length})`],
              ['evidence', `Evidence (${pendingEvidence.length})`],
              ['users', 'Users & Roles'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Real Computed KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Reports', val: stats.totalReports },
          { label: 'Pending Reports', val: stats.pendingReports },
          { label: 'Critical / High', val: stats.criticalAndHighReports },
          { label: 'Active Tasks', val: stats.activeTasks },
          { label: 'Registered Teams', val: stats.registeredTeams },
          { label: 'Completed Tasks', val: stats.completedTasks },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-slate-200 rounded-xl p-4"
          >
            <p className="text-xs text-slate-500">{kpi.label}</p>
            <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpi.val}</p>
          </div>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Reports by Status</h2>
            <div className="divide-y divide-slate-100 text-xs">
              {Object.entries(stats.byStatus).map(([statusKey, count]) => (
                <div key={statusKey} className="py-2 flex items-center justify-between">
                  <span className="text-slate-700 capitalize">{statusKey.replace(/_/g, ' ')}</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {count}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Recent Activity Log</h2>
            {activityLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No operational activity recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs max-h-[340px] overflow-y-auto">
                {activityLogs.slice(0, 20).map((log) => (
                  <div key={log.id} className="py-2.5 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{log.action}</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {formatRelativeDate(log.createdAt)}
                      </span>
                    </div>
                    <p className="text-slate-600">{log.details}</p>
                    <p className="text-slate-400">
                      Actor: {log.actorName} ({log.actorRole}) · Entity {log.entityId}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'triage' && (
        <div className="space-y-4">
          {awaitingReviewReports.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No reports currently awaiting triage or team assignment.
            </div>
          ) : (
            awaitingReviewReports.map((r) => {
              const rec = recommendations[r.id];
              const verifiedTeams = teams.filter((t) => t.verified);

              return (
                <div
                  key={r.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                        <span>{r.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(r.createdAt)}</span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900">{r.category}</h3>
                      <p className="text-xs text-slate-600 max-w-2xl">{r.description}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <PriorityText priority={r.priority} />
                      <StatusText status={r.status} />
                      <button
                        type="button"
                        onClick={() => onSelectReport(r)}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Inspect photo & AI analysis
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={busyKey === `rec_${r.id}`}
                      onClick={() => handleRecommendTeam(r.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg"
                    >
                      {busyKey === `rec_${r.id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Cpu className="w-3.5 h-3.5 text-teal-700" />
                      )}
                      Ask AI Agent for Team Recommendation
                    </button>

                    <select
                      value={selectedTeamByReport[r.id] || ''}
                      onChange={(e) =>
                        setSelectedTeamByReport((p) => ({ ...p, [r.id]: e.target.value }))
                      }
                      aria-label={`Select cleanup team for ${r.id}`}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">
                        {verifiedTeams.length === 0
                          ? 'No verified teams registered'
                          : 'Select verified team...'}
                      </option>
                      {verifiedTeams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.availability} · {t.serviceArea})
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={busyKey === `assign_${r.id}` || !selectedTeamByReport[r.id]}
                      onClick={() => handleApproveAssignment(r)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Approve & Assign Task
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                    <input
                      type="text"
                      value={rejectionReasons[r.id] || ''}
                      onChange={(e) =>
                        setRejectionReasons((p) => ({ ...p, [r.id]: e.target.value }))
                      }
                      placeholder="Reason to reject AI recommendation or dismiss invalid report..."
                      aria-label={`Rejection reason for ${r.id}`}
                      className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    {(rec || r.status === 'assignment_proposed') && (
                      <button
                        type="button"
                        disabled={busyKey === `rej_${r.id}`}
                        onClick={() => handleRejectDecision(r, 'reject_recommendation')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
                      >
                        Reject AI Proposal
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyKey === `rej_${r.id}`}
                      onClick={() => handleRejectDecision(r, 'reject_report')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject Report
                    </button>
                  </div>

                  {(rec || r.proposedTeamReason) && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <p className="font-semibold text-slate-900">
                        AI Dispatch Recommendation:{' '}
                        {rec?.recommendedTeamName || r.proposedTeamId || 'Proposal recorded'}
                      </p>
                      <p className="text-slate-700">{rec?.reasoning || r.proposedTeamReason}</p>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'duplicates' && (
        <div className="space-y-4">
          {duplicateQueue.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No potential duplicate report clusters flagged.
            </div>
          ) : (
            duplicateQueue.map((r) => (
              <div
                key={r.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Report <span className="font-mono">{r.id}</span> ({r.category})
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">{r.description}</p>
                  </div>
                  <PriorityText priority={r.priority} />
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <p className="text-xs font-semibold text-slate-700">
                    Flagged Possible Duplicates (Confirm before merging):
                  </p>
                  {(r.possibleDuplicateIds || []).map((candId) => {
                    const cand = reportsById.get(candId);
                    return (
                      <div
                        key={candId}
                        className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <span className="font-mono font-semibold text-slate-900">{candId}</span>
                          {cand ? (
                            <span className="text-slate-600">
                              {' '}
                              · {cand.category} · {cand.description.slice(0, 90)}
                            </span>
                          ) : (
                            <span className="text-slate-500"> (Stored record)</span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busyKey === `dup_${r.id}`}
                          onClick={() => handleMergeDuplicate(r, candId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                        >
                          <GitMerge className="w-3.5 h-3.5" />
                          Confirm {r.id} as Duplicate of {candId}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'teams' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleRegisterTeam}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900">Register Cleanup Team</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Team Name</label>
                <input
                  type="text"
                  required
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="South Zone Rapid Drainage Unit"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Lead Contact</label>
                <input
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Kamran Siddiqui"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Contact Phone</label>
                <input
                  type="text"
                  required
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+92 300 1234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Contact Email (optional)
                </label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="unit@municipality.gov"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Service Area</label>
                <input
                  type="text"
                  required
                  value={serviceArea}
                  onChange={(e) => setServiceArea(e.target.value)}
                  placeholder="Saddar & Clifton"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Radius (km)</label>
                <input
                  type="number"
                  min={0.5}
                  max={500}
                  step="0.5"
                  required
                  value={serviceRadiusKm}
                  onChange={(e) => setServiceRadiusKm(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Click Map to Set Team Base Coordinates
              </label>
              <LeafletMap
                mode="picker"
                selectedPosition={serviceCoords}
                onSelectPosition={(lat, lng) => setServiceCoords({ lat, lng })}
                heightClass="h-[200px]"
              />
              <p className="text-xs font-mono text-slate-500 tabular-nums">
                {serviceCoords
                  ? `Base: ${serviceCoords.lat.toFixed(5)}, ${serviceCoords.lng.toFixed(5)}`
                  : 'Click map to select team dispatch coordinates'}
              </p>
            </div>

            <div className="text-xs space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Capabilities (comma-separated)
                </label>
                <input
                  type="text"
                  required
                  value={capabilitiesInput}
                  onChange={(e) => setCapabilitiesInput(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Link Registered User Email as Team Member (optional)
                </label>
                <input
                  type="email"
                  value={memberEmailToLink}
                  onChange={(e) => setMemberEmailToLink(e.target.value)}
                  placeholder="Existing user email to assign team_member role"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={availability}
                  onChange={(e) => setAvailability(e.target.value as TeamAvailability)}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="available">Available</option>
                  <option value="busy">Busy</option>
                  <option value="offline">Offline</option>
                </select>

                <label className="inline-flex items-center gap-2 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={verified}
                    onChange={(e) => setVerified(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Mark registration as verified
                </label>
              </div>
            </div>

            <button
              type="submit"
              disabled={busyKey === 'register_team'}
              className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              {busyKey === 'register_team' ? 'Registering Team...' : 'Register Cleanup Team'}
            </button>
          </form>

          <div className="lg:col-span-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Registered Teams</h2>
            {teams.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                No cleanup teams registered yet. Use the form to register your first real response
                team.
              </div>
            ) : (
              teams.map((t) => (
                <div
                  key={t.id}
                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{t.name}</h3>
                      <p className="text-slate-600">
                        {t.contactName} · {t.contactPhone} · {t.serviceArea} ({t.serviceRadiusKm} km)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateTeamByAdminOrMember(t.id, { verified: !t.verified })}
                      className={`px-2.5 py-1 font-semibold rounded-md border ${
                        t.verified
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-amber-800 bg-amber-50 border-amber-200'
                      }`}
                    >
                      {t.verified ? 'Verified' : 'Verify Team'}
                    </button>
                  </div>
                  <p className="text-slate-500">
                    Capabilities: {t.capabilities.join(', ')} · Availability: {t.availability} ·
                    Members: {t.memberUids.length}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'evidence' && (
        <div className="space-y-4">
          {evidenceList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No cleanup evidence submissions yet.
            </div>
          ) : (
            evidenceList.map((ev) => (
              <div
                key={ev.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-slate-900">{ev.id}</span>
                    <span className="text-slate-500">
                      {' '}
                      · Report {ev.reportId} · Task {ev.taskId}
                    </span>
                  </div>
                  <span className="font-semibold text-slate-800">
                    AI Assessment: {ev.aiVerificationStatus} · Decision: {ev.adminDecision}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-1">Before Cleanup</p>
                    <img
                      src={ev.beforeImageUrl}
                      alt="Before cleanup"
                      referrerPolicy="no-referrer"
                      className="w-full h-48 object-cover rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-1">After Cleanup</p>
                    <img
                      src={ev.afterImageUrl}
                      alt="After cleanup"
                      referrerPolicy="no-referrer"
                      className="w-full h-48 object-cover rounded-lg border border-slate-200"
                    />
                  </div>
                </div>

                <div className="text-xs text-slate-700 space-y-1">
                  <p>
                    <span className="font-semibold text-slate-900">Team Notes:</span>{' '}
                    {ev.completionNotes}
                  </p>
                  {ev.aiVerificationSummary && (
                    <p>
                      <span className="font-semibold text-slate-900">AI Verification:</span>{' '}
                      {ev.aiVerificationSummary}
                    </p>
                  )}
                </div>

                {ev.adminDecision === 'pending' && (
                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
                    <input
                      type="text"
                      value={decisionNotes[ev.id] || ''}
                      onChange={(e) =>
                        setDecisionNotes((p) => ({ ...p, [ev.id]: e.target.value }))
                      }
                      placeholder="Review decision notes..."
                      aria-label="Review decision notes"
                      className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busyKey === `ev_${ev.id}`}
                      onClick={() => handleEvidenceDecision(ev, 'approved')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve Completion
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `ev_${ev.id}`}
                      onClick={() => handleEvidenceDecision(ev, 'rejected')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Return for Re-work
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">Registered Users & Role Assignments</h2>
          </div>
          {users.length === 0 ? (
            <p className="text-xs text-slate-500">No user profiles loaded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {users.map((u) => (
                <div
                  key={u.uid}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{u.displayName}</p>
                    <p className="text-slate-500 font-mono">
                      {u.email} · {u.role}
                      {u.teamId ? ` · Team ${u.teamId}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === `user_${u.uid}` || u.role === 'resident'}
                      onClick={() => handleUpdateRole(u, 'resident')}
                      className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40"
                    >
                      Resident
                    </button>
                    {teams.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        disabled={busyKey === `user_${u.uid}`}
                        onClick={() => handleUpdateRole(u, 'team_member', t.id)}
                        className="px-2.5 py-1 border border-teal-200 bg-teal-50 text-teal-800 rounded-md hover:bg-teal-100 disabled:opacity-40"
                      >
                        Assign to {t.name}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={busyKey === `user_${u.uid}` || u.role === 'admin'}
                      onClick={() => handleUpdateRole(u, 'admin')}
                      className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40"
                    >
                      Make Admin
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
