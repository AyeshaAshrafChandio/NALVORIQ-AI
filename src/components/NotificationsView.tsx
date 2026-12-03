import { Bell, Check } from 'lucide-react';
import { markNotificationAsRead } from '../lib/firestoreService';
import type { DrainReport, NotificationItem } from '../shared/types';
import { formatRelativeDate } from './StatusMeta';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  reports: DrainReport[];
  onInspectReport: (report: DrainReport) => void;
}

export function NotificationsView({
  notifications,
  reports,
  onInspectReport,
}: NotificationsViewProps) {
  const reportsById = new Map(reports.map((r) => [r.id, r]));

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Notifications</h1>
        <p className="text-sm text-slate-600 mt-1">
          Database-backed alerts for report submissions, AI analysis, team assignments, and
          completion reviews.
        </p>
      </div>

      {notifications.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Bell className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">No notifications yet</p>
          <p className="text-xs text-slate-500">
            Updates from your submitted reports or team assignments will appear here once recorded
            in Firestore.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {notifications.map((n) => {
            const linked = n.reportId ? reportsById.get(n.reportId) : undefined;
            return (
              <div
                key={n.id}
                className={`p-4 flex flex-wrap items-start justify-between gap-3 ${
                  n.read ? 'bg-white' : 'bg-teal-50/40'
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                    <span>{formatRelativeDate(n.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{n.read ? 'Read' : 'Unread'}</span>
                  </div>
                  <h2 className="text-sm font-bold text-slate-900">{n.title}</h2>
                  <p className="text-xs text-slate-600">{n.message}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {linked && (
                    <button
                      type="button"
                      onClick={() => onInspectReport(linked)}
                      className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                    >
                      View Report
                    </button>
                  )}
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => markNotificationAsRead(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
