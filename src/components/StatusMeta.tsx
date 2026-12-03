import { AlertCircle, AlertTriangle, CheckCircle2, Clock, Info, ShieldAlert } from 'lucide-react';
import type { PriorityLevel, ReportStatus, TaskStatus } from '../shared/types';

export function formatRelativeDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Unknown time';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatReportStatus(status: ReportStatus | TaskStatus): string {
  const labels: Record<string, string> = {
    submitted: 'Report submitted',
    ai_analyzed: 'AI analysis completed',
    awaiting_review: 'Awaiting admin review',
    assignment_proposed: 'Assignment proposed',
    assigned: 'Team assigned',
    accepted: 'Team accepted task',
    rejected: 'Team declined task',
    in_progress: 'Cleanup in progress',
    evidence_submitted: 'Evidence submitted',
    under_review: 'Evidence under review',
    completed: 'Completed',
    merged_duplicate: 'Merged duplicate',
  };
  return labels[status] || status;
}

export function PriorityText({ priority }: { priority: PriorityLevel }) {
  const config: Record<PriorityLevel, { textClass: string; Icon: typeof AlertTriangle }> = {
    Critical: { textClass: 'text-red-700', Icon: ShieldAlert },
    High: { textClass: 'text-orange-700', Icon: AlertTriangle },
    Medium: { textClass: 'text-amber-700', Icon: AlertCircle },
    Low: { textClass: 'text-sky-700', Icon: Info },
  };
  const { textClass, Icon } = config[priority] || config.Medium;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${textClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{priority} priority</span>
    </span>
  );
}

export function StatusText({ status }: { status: ReportStatus | TaskStatus }) {
  const isDone = status === 'completed';
  const isRejected = status === 'rejected' || status === 'merged_duplicate';
  const Icon = isDone ? CheckCircle2 : isRejected ? AlertCircle : Clock;
  const colorClass = isDone
    ? 'text-emerald-700'
    : isRejected
    ? 'text-slate-500'
    : 'text-teal-700';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{formatReportStatus(status)}</span>
    </span>
  );
}
