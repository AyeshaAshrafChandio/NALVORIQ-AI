import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Edit3,
  History,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { readApiJson } from '../lib/apiClient';
import {
  fetchReportAnalysis,
  updateReportDetailsByResident,
} from '../lib/firestoreService';
import type {
  CleanupEvidence,
  CleanupTask,
  DrainReport,
  ReportAnalysis,
} from '../shared/types';
import { formatRelativeDate, PriorityText, StatusText } from './StatusMeta';

interface ReportDetailModalProps {
  report: DrainReport;
  currentUid?: string;
  viewerRole?: 'resident' | 'team_member' | 'admin';
  task?: CleanupTask;
  evidenceList?: CleanupEvidence[];
  onClose: () => void;
}

export function ReportDetailModal({
  report,
  currentUid,
  viewerRole,
  task,
  evidenceList = [],
  onClose,
}: ReportDetailModalProps) {
  const { idToken } = useAuth();
  const [analysis, setAnalysis] = useState<ReportAnalysis | null>(null);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [traceExpanded, setTraceExpanded] = useState(false);

  const [historyAudit, setHistoryAudit] = useState<{
    summary: string;
    currentStatus: string;
    eventCount: number;
    highlights: string[];
  } | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [draftDescription, setDraftDescription] = useState(report.description);
  const [draftAddress, setDraftAddress] = useState(report.addressLabel || '');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const canSeeExactLocation =
    !report.hideExactLocationPublicly ||
    viewerRole === 'admin' ||
    viewerRole === 'team_member' ||
    (Boolean(currentUid) && report.reporterId === currentUid);

  const displayLat = canSeeExactLocation ? report.lat : (report.publicLat ?? report.lat);
  const displayLng = canSeeExactLocation ? report.lng : (report.publicLng ?? report.lng);

  useEffect(() => {
    setDraftDescription(report.description);
    setDraftAddress(report.addressLabel || '');
    setEditing(false);
    setAnalysisError(null);
    setHistoryAudit(null);
    setHistoryError(null);
    if (!report.aiAnalysisId) {
      setAnalysis(null);
      return;
    }
    setLoadingAnalysis(true);
    fetchReportAnalysis(report.aiAnalysisId)
      .then((res) => setAnalysis(res))
      .catch(() => setAnalysis(null))
      .finally(() => setLoadingAnalysis(false));
  }, [report]);

  const canRunAnalysis =
    Boolean(idToken) &&
    !analysis &&
    !loadingAnalysis &&
    ['submitted', 'ai_analyzed'].includes(report.status) &&
    (viewerRole === 'admin' || (Boolean(currentUid) && report.reporterId === currentUid));

  const canAuditHistory =
    Boolean(idToken) &&
    (viewerRole === 'admin' ||
      viewerRole === 'team_member' ||
      (Boolean(currentUid) && report.reporterId === currentUid));

  const handleRunAnalysis = async () => {
    if (!idToken) return;
    setRunningAnalysis(true);
    setAnalysisError(null);
    try {
      const resp = await fetch('/api/agent/analyze-report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reportId: report.id,
          category: report.category,
          description: report.description,
          lat: report.lat,
          lng: report.lng,
          addressLabel: report.addressLabel || undefined,
          locationSource: report.locationSource,
          imageUrl: report.imageUrl,
          persist: true,
        }),
      });
      const data = await readApiJson<{ analysis?: ReportAnalysis; error?: string }>(resp);
      if (!data.analysis) {
        throw new Error(data.error || 'Failed to run AI agent analysis.');
      }
      setAnalysis(data.analysis);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setRunningAnalysis(false);
    }
  };

  const handleRunHistoryAudit = async () => {
    if (!idToken) return;
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const resp = await fetch('/api/agent/audit-history', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reportId: report.id }),
      });
      const data = await readApiJson<{
        audit?: {
          summary: string;
          currentStatus: string;
          eventCount: number;
          highlights: string[];
        };
        error?: string;
      }>(resp);
      if (!data.audit) {
        throw new Error(data.error || 'Timeline inspection failed.');
      }
      setHistoryAudit(data.audit);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Timeline inspection failed.');
    } finally {
      setLoadingHistory(false);
    }
  };

  const canEdit =
    currentUid &&
    report.reporterId === currentUid &&
    ['submitted', 'ai_analyzed', 'awaiting_review'].includes(report.status);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (draftDescription.trim().length < 5) {
      setEditError('Description must be at least 5 characters.');
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      await updateReportDetailsByResident(report.id, draftDescription, draftAddress);
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update report.');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-detail-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-4 flex items-start justify-between gap-4 z-10">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
              <span>{report.id}</span>
              <span aria-hidden="true">·</span>
              <span>{formatRelativeDate(report.createdAt)}</span>
              <span aria-hidden="true">·</span>
              <span>Reported by {report.reporterName}</span>
            </div>
            <h2 id="report-detail-title" className="text-lg font-bold text-slate-900 mt-1">
              {report.category}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report details"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Status & Priority */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-5">
              <PriorityText priority={report.priority} />
              <StatusText status={report.status} />
            </div>
            <div className="text-xs text-slate-600 font-mono tabular-nums inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
              <span>
                {canSeeExactLocation ? '' : 'Approx. zone (~150m): '}
                {displayLat.toFixed(5)}, {displayLng.toFixed(5)} (
                {report.locationSource === 'gps' ? 'Device GPS' : 'Map Pin'})
              </span>
            </div>
          </div>

          {/* Photo & Description */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-100 min-h-[200px] flex items-center justify-center">
              <img
                src={report.imageUrl}
                alt={`Drainage issue photo for ${report.id}`}
                referrerPolicy="no-referrer"
                className="w-full h-64 object-cover"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Resident Description</h3>
                {canEdit && !editing && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit details
                  </button>
                )}
              </div>

              {editing ? (
                <form onSubmit={handleSaveEdit} className="space-y-3">
                  <textarea
                    rows={4}
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                    className="w-full p-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <input
                    type="text"
                    value={draftAddress}
                    onChange={(e) => setDraftAddress(e.target.value)}
                    placeholder="Street or landmark label"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  {editError && <p className="text-xs text-red-700">{editError}</p>}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      {savingEdit ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {report.description}
                  </p>
                  {report.addressLabel && canSeeExactLocation && (
                    <p className="text-xs text-slate-500">
                      Location note: {report.addressLabel}
                    </p>
                  )}
                  {report.addressLabel && !canSeeExactLocation && (
                    <p className="text-xs text-slate-500">
                      Exact street note hidden publicly for reporter privacy.
                    </p>
                  )}
                  {report.priorityReason && (
                    <p className="text-xs text-slate-600 pt-2 border-t border-slate-100">
                      Priority rationale: {report.priorityReason}
                    </p>
                  )}
                  {report.rejectionReason && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                      Review decision note: {report.rejectionReason}
                    </p>
                  )}
                </>
              )}

              {report.voiceNoteUrl && (
                <div className="pt-2">
                  <p className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 mb-1">
                    <Volume2 className="w-3.5 h-3.5 text-teal-700" />
                    Attached Voice Note
                  </p>
                  <audio controls src={report.voiceNoteUrl} className="w-full h-9" />
                </div>
              )}
            </div>
          </div>

          {/* AI Agent Analysis Section */}
          <div className="pt-5 border-t border-slate-200 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                <Cpu className="w-4 h-4 text-teal-700" />
                NALVORIQ AI Agent Inspection
              </h3>
              {analysis && (
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  Confidence: {Math.round(analysis.confidenceScore * 100)}%
                </span>
              )}
            </div>

            {loadingAnalysis ? (
              <p className="text-xs text-slate-500">Loading structured AI analysis...</p>
            ) : !analysis ? (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-500">
                  No AI analysis document attached to this report yet.
                </p>
                {analysisError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                    {analysisError}
                  </p>
                )}
                {canRunAnalysis && (
                  <button
                    type="button"
                    disabled={runningAnalysis}
                    onClick={handleRunAnalysis}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
                  >
                    {runningAnalysis ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {runningAnalysis ? 'Running AI Agent Analysis...' : 'Run AI Agent Analysis'}
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{analysis.estimateDisclaimer}</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <h4 className="font-semibold text-slate-900 mb-1.5">
                      Observed Directly from Image
                    </h4>
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      {analysis.observedFromImage.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <h4 className="font-semibold text-slate-900 mb-1.5">Reported by Resident</h4>
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      {analysis.reportedByUser.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <h4 className="font-semibold text-slate-900 mb-1.5">Inferred Assessment</h4>
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      {analysis.inferredDetails.length > 0 ? (
                        analysis.inferredDetails.map((item, idx) => <li key={idx}>{item}</li>)
                      ) : (
                        <li>No extra inferences required beyond direct observation.</li>
                      )}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <h4 className="font-semibold text-slate-900 mb-1.5">
                      Unknown / Missing Information
                    </h4>
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      {analysis.unknownOrMissing.length > 0 ? (
                        analysis.unknownOrMissing.map((item, idx) => <li key={idx}>{item}</li>)
                      ) : (
                        <li>Key location and visual indicators provided.</li>
                      )}
                    </ul>
                  </div>
                </div>

                <div className="text-xs text-slate-700 space-y-2">
                  <p>
                    <span className="font-semibold text-slate-900">Recommended Next Action:</span>{' '}
                    {analysis.recommendedAction}
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setTraceExpanded((v) => !v)}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      {traceExpanded
                        ? `Hide AI Agent Execution Trace (${analysis.toolCallsExecuted.length} tool calls)`
                        : `Inspect AI Agent Execution Trace (${analysis.toolCallsExecuted.length} tool calls)`}
                    </button>

                    {traceExpanded && (
                      <div className="mt-2 space-y-2 border border-slate-200 rounded-lg p-3 bg-slate-50">
                        {analysis.toolCallsExecuted.map((call, idx) => (
                          <div
                            key={`${call.toolName}_${idx}`}
                            className="p-2.5 rounded bg-white border border-slate-200 space-y-1 font-mono text-[11px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {idx + 1}. {call.toolName}
                              </span>
                              <span
                                className={
                                  call.status === 'success' ? 'text-emerald-700' : 'text-red-700'
                                }
                              >
                                {call.status}
                                {typeof call.durationMs === 'number' ? ` · ${call.durationMs}ms` : ''}
                              </span>
                            </div>
                            <p className="text-slate-600 font-sans">{call.summary}</p>
                            {call.argsSummary && (
                              <p className="text-slate-500 break-all">Args: {call.argsSummary}</p>
                            )}
                            {call.resultSummary && (
                              <p className="text-slate-500 break-all">Result: {call.resultSummary}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {canAuditHistory && (
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={loadingHistory}
                    onClick={handleRunHistoryAudit}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg disabled:opacity-50"
                  >
                    {loadingHistory ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <History className="w-3.5 h-3.5 text-teal-700" />
                    )}
                    {loadingHistory ? 'Auditing Timeline...' : 'AI Timeline Audit'}
                  </button>
                </div>
                {historyError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                    {historyError}
                  </p>
                )}
                {historyAudit && (
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        Verified Operational Timeline Summary
                      </span>
                      <span className="font-mono text-slate-500">
                        {historyAudit.eventCount} events · {historyAudit.currentStatus}
                      </span>
                    </div>
                    <p className="text-slate-700">{historyAudit.summary}</p>
                    {historyAudit.highlights.length > 0 && (
                      <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                        {historyAudit.highlights.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Cleanup Task & Before/After Evidence */}
          {task && (
            <div className="pt-5 border-t border-slate-200 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                <Wrench className="w-4 h-4 text-teal-700" />
                Assigned Cleanup Task ({task.teamName})
              </h3>
              <div className="text-xs text-slate-700 flex flex-wrap gap-4">
                <StatusText status={task.status} />
                {task.progressNotes && <span>Notes: {task.progressNotes}</span>}
              </div>

              {evidenceList.map((ev) => (
                <div
                  key={ev.id}
                  className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-teal-700" />
                      Before & After Verification ({ev.aiVerificationStatus})
                    </span>
                    <span className="text-slate-600">Admin decision: {ev.adminDecision}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <p className="text-xs text-slate-500 mb-1">Before Cleanup</p>
                      <img
                        src={ev.beforeImageUrl}
                        alt="Before cleanup"
                        referrerPolicy="no-referrer"
                        className="w-full h-40 object-cover rounded-lg border border-slate-200"
                      />
                    </div>
                    <div>
                      <p className="text-xs text-slate-500 mb-1">After Cleanup</p>
                      <img
                        src={ev.afterImageUrl}
                        alt="After cleanup"
                        referrerPolicy="no-referrer"
                        className="w-full h-40 object-cover rounded-lg border border-slate-200"
                      />
                    </div>
                  </div>
                  {ev.aiVerificationSummary && (
                    <p className="text-xs text-slate-700">{ev.aiVerificationSummary}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
