import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Loader2,
  Play,
  Upload,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { readApiJson } from '../lib/apiClient';
import { uploadMediaFile, type UploadedMediaResult } from '../lib/firebase';
import {
  updateCleanupTaskProgress,
  updateTeamByAdminOrMember,
} from '../lib/firestoreService';
import type {
  CleanupEvidence,
  CleanupTask,
  CleanupTeam,
  DrainReport,
  TeamAvailability,
} from '../shared/types';
import { formatRelativeDate, PriorityText, StatusText } from './StatusMeta';

interface CleanupTeamViewProps {
  teams: CleanupTeam[];
  tasks: CleanupTask[];
  reports: DrainReport[];
  evidenceList: CleanupEvidence[];
  onSelectReport: (report: DrainReport) => void;
}

export function CleanupTeamView({
  teams,
  tasks,
  reports,
  evidenceList,
  onSelectReport,
}: CleanupTeamViewProps) {
  const { user, profile, idToken } = useAuth();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Per-task forms
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  const [progressNotes, setProgressNotes] = useState<Record<string, string>>({});
  const [beforeFiles, setBeforeFiles] = useState<Record<string, File | null>>({});
  const [afterFiles, setAfterFiles] = useState<Record<string, File | null>>({});
  const [uploadedBeforeMap, setUploadedBeforeMap] = useState<
    Record<string, { file: File; result: UploadedMediaResult }>
  >({});
  const [uploadedAfterMap, setUploadedAfterMap] = useState<
    Record<string, { file: File; result: UploadedMediaResult }>
  >({});
  const [completionNotes, setCompletionNotes] = useState<Record<string, string>>({});

  const reportsById = new Map(reports.map((r) => [r.id, r]));
  const evidenceByTask = new Map(evidenceList.map((e) => [e.taskId, e]));

  const handleAvailabilityChange = async (team: CleanupTeam, availability: TeamAvailability) => {
    setErrorMsg(null);
    setBusyId(team.id);
    try {
      await updateTeamByAdminOrMember(team.id, { availability });
      setSuccessMsg(`Team "${team.name}" availability updated to ${availability}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update availability.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTaskAction = async (
    task: CleanupTask,
    newStatus: 'accepted' | 'rejected' | 'in_progress'
  ) => {
    if (!user || !profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (newStatus === 'rejected' && !(rejectReason[task.id] || '').trim()) {
      setErrorMsg('Provide a clear reason before declining an assigned task.');
      return;
    }

    const linkedReport = reportsById.get(task.reportId);
    if (!linkedReport) {
      setErrorMsg('Linked report not found.');
      return;
    }

    setBusyId(task.id);
    try {
      await updateCleanupTaskProgress({
        task,
        reportReporterId: linkedReport.reporterId,
        newStatus,
        rejectionReason: newStatus === 'rejected' ? rejectReason[task.id] : undefined,
        progressNotes: progressNotes[task.id],
        actor: { uid: user.uid, name: profile.displayName, role: profile.role },
      });
      setSuccessMsg(`Task ${task.id} updated to ${newStatus.replace('_', ' ')}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update task.');
    } finally {
      setBusyId(null);
    }
  };

  const handleEvidenceSubmit = async (e: React.FormEvent, task: CleanupTask) => {
    e.preventDefault();
    if (!idToken) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const beforeFile = beforeFiles[task.id];
    const afterFile = afterFiles[task.id];
    const notes = (completionNotes[task.id] || '').trim();

    if (!beforeFile || !afterFile) {
      setErrorMsg('Upload both BEFORE and AFTER cleanup photographs.');
      return;
    }
    if (notes.length < 3) {
      setErrorMsg('Enter completion notes (at least 3 characters).');
      return;
    }

    setBusyId(task.id);
    try {
      const cachedBefore =
        uploadedBeforeMap[task.id]?.file === beforeFile ? uploadedBeforeMap[task.id].result : null;
      const cachedAfter =
        uploadedAfterMap[task.id]?.file === afterFile ? uploadedAfterMap[task.id].result : null;

      const [beforeUpload, afterUpload] = await Promise.all([
        cachedBefore
          ? Promise.resolve(cachedBefore)
          : uploadMediaFile(beforeFile, 'image', idToken, 'evidence_before').then((res) => {
              setUploadedBeforeMap((p) => ({ ...p, [task.id]: { file: beforeFile, result: res } }));
              return res;
            }),
        cachedAfter
          ? Promise.resolve(cachedAfter)
          : uploadMediaFile(afterFile, 'image', idToken, 'evidence_after').then((res) => {
              setUploadedAfterMap((p) => ({ ...p, [task.id]: { file: afterFile, result: res } }));
              return res;
            }),
      ]);

      const resp = await fetch('/api/agent/verify-evidence', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          taskId: task.id,
          beforeImageUrl: beforeUpload.url,
          beforeImagePublicId: beforeUpload.publicId,
          afterImageUrl: afterUpload.url,
          afterImagePublicId: afterUpload.publicId,
          completionNotes: notes,
        }),
      });
      const data = await readApiJson<{
        evidence?: CleanupEvidence;
        error?: string;
      }>(resp);
      if (!data.evidence) {
        throw new Error(data.error || 'AI evidence verification failed.');
      }

      setBeforeFiles((p) => ({ ...p, [task.id]: null }));
      setAfterFiles((p) => ({ ...p, [task.id]: null }));
      setUploadedBeforeMap((p) => {
        const next = { ...p };
        delete next[task.id];
        return next;
      });
      setUploadedAfterMap((p) => {
        const next = { ...p };
        delete next[task.id];
        return next;
      });
      setCompletionNotes((p) => ({ ...p, [task.id]: '' }));

      setSuccessMsg(
        `Evidence submitted & verified (${data.evidence.aiVerificationStatus}). Sent to Administrator for final completion review.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit evidence.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Cleanup Team Operations</h1>
        <p className="text-sm text-slate-600 mt-1">
          Accept assigned drainage tasks, log field progress, and submit before-and-after evidence
          for AI verification.
        </p>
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

      {/* Team Availability Controls */}
      {teams.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Your Registered Team Availability</h2>
          <div className="divide-y divide-slate-100">
            {teams.map((team) => (
              <div
                key={team.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">{team.name}</p>
                  <p className="text-xs text-slate-500">
                    {team.serviceArea} · {team.verified ? 'Verified team' : 'Pending verification'}
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(['available', 'busy', 'offline'] as TeamAvailability[]).map((av) => (
                    <button
                      key={av}
                      type="button"
                      disabled={busyId === team.id}
                      onClick={() => handleAvailabilityChange(team, av)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md capitalize transition-colors ${
                        team.availability === av
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {av}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Assigned Tasks */}
      {tasks.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Wrench className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-base font-semibold text-slate-900">No cleanup tasks assigned yet</p>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            When an administrator approves and dispatches a cleanup task to your team, it will
            appear here with location details and photo evidence controls.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {tasks.map((task) => {
            const report = reportsById.get(task.reportId);
            const ev = evidenceByTask.get(task.id);
            const isBusy = busyId === task.id;

            return (
              <div
                key={task.id}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{task.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>Report {task.reportId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeDate(task.createdAt)}</span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900">
                      {report ? report.category : 'Cleanup Task'} — {task.teamName}
                    </h3>
                    {report && <p className="text-xs text-slate-600">{report.description}</p>}
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <PriorityText priority={task.priority} />
                    <StatusText status={task.status} />
                    {report && (
                      <button
                        type="button"
                        onClick={() => onSelectReport(report)}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Inspect full report
                      </button>
                    )}
                  </div>
                </div>

                {task.aiRecommendationReason && (
                  <p className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Dispatch Rationale:</span>{' '}
                    {task.aiRecommendationReason}
                  </p>
                )}

                {/* Step 1: Accept or Reject if assigned */}
                {task.status === 'assigned' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleTaskAction(task, 'accepted')}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Accept Task Assignment
                    </button>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={rejectReason[task.id] || ''}
                        onChange={(e) =>
                          setRejectReason((p) => ({ ...p, [task.id]: e.target.value }))
                        }
                        placeholder="Reason for declining..."
                        aria-label="Rejection reason"
                        className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTaskAction(task, 'rejected')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Decline
                      </button>
                    </div>
                  </div>
                )}

                {/* Step 2: Start cleanup if accepted */}
                {task.status === 'accepted' && (
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <input
                      type="text"
                      value={progressNotes[task.id] || ''}
                      onChange={(e) =>
                        setProgressNotes((p) => ({ ...p, [task.id]: e.target.value }))
                      }
                      placeholder="Initial mobilization notes (optional)..."
                      aria-label="Initial mobilization notes"
                      className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleTaskAction(task, 'in_progress')}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Start Cleanup (In Progress)
                    </button>
                  </div>
                )}

                {/* Step 3: Submit before/after evidence */}
                {(task.status === 'accepted' || task.status === 'in_progress') && (
                  <form
                    onSubmit={(e) => handleEvidenceSubmit(e, task)}
                    className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3"
                  >
                    <h4 className="text-xs font-bold text-slate-900">
                      Submit Before & After Completion Evidence
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Before Cleanup Photo
                        </label>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          required
                          onChange={(e) =>
                            setBeforeFiles((p) => ({
                              ...p,
                              [task.id]: e.target.files?.[0] || null,
                            }))
                          }
                          className="block w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-slate-200 file:text-slate-800"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          After Cleanup Photo
                        </label>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          required
                          onChange={(e) =>
                            setAfterFiles((p) => ({
                              ...p,
                              [task.id]: e.target.files?.[0] || null,
                            }))
                          }
                          className="block w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-slate-200 file:text-slate-800"
                        />
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      required
                      minLength={3}
                      value={completionNotes[task.id] || ''}
                      onChange={(e) =>
                        setCompletionNotes((p) => ({ ...p, [task.id]: e.target.value }))
                      }
                      placeholder="Describe work completed, debris removed, and water flow status..."
                      className="w-full p-2.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />

                    <button
                      type="submit"
                      disabled={isBusy}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {isBusy
                        ? 'Uploading & Running AI Evidence Verification...'
                        : 'Submit Evidence for AI & Admin Review'}
                    </button>
                  </form>
                )}

                {ev && (
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-teal-700" />
                        AI Evidence Verification: {ev.aiVerificationStatus}
                      </span>
                      <span className="font-medium text-slate-700">
                        Admin decision: {ev.adminDecision}
                      </span>
                    </div>
                    {ev.aiVerificationSummary && (
                      <p className="text-slate-600">{ev.aiVerificationSummary}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
