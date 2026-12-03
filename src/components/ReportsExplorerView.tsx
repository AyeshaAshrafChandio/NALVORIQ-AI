import { useMemo, useState } from 'react';
import { List, Map as MapIcon, PlusCircle, Search } from 'lucide-react';
import {
  PRIORITY_LEVELS,
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  type DrainReport,
  type PriorityLevel,
  type ReportCategory,
  type ReportStatus,
} from '../shared/types';
import { LeafletMap } from './LeafletMap';
import { formatRelativeDate, PriorityText, StatusText } from './StatusMeta';

interface ReportsExplorerViewProps {
  title: string;
  subtitle: string;
  reports: DrainReport[];
  loading: boolean;
  showExactLocations?: boolean;
  currentUid?: string;
  onSelectReport: (report: DrainReport) => void;
  onCreateNew?: () => void;
}

const PAGE_SIZE = 10;

export function ReportsExplorerView({
  title,
  subtitle,
  reports,
  loading,
  showExactLocations = false,
  currentUid,
  onSelectReport,
  onCreateNew,
}: ReportsExplorerViewProps) {
  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ReportCategory>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | PriorityLevel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ReportStatus>('all');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return reports.filter((r) => {
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.id} ${r.description} ${r.addressLabel || ''} ${r.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reports, categoryFilter, priorityFilter, statusFilter, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'map'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              Map View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              List View
            </button>
          </div>

          {onCreateNew && (
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              New Report
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setPage(1);
            }}
            placeholder="Search ID, description, landmark..."
            aria-label="Search drainage reports"
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value as 'all' | ReportCategory);
            setPage(1);
          }}
          aria-label="Filter by category"
          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
        >
          <option value="all">All categories</option>
          {REPORT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => {
            setPriorityFilter(e.target.value as 'all' | PriorityLevel);
            setPage(1);
          }}
          aria-label="Filter by priority"
          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
        >
          <option value="all">All priorities</option>
          {PRIORITY_LEVELS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'all' | ReportStatus);
            setPage(1);
          }}
          aria-label="Filter by status"
          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
        >
          <option value="all">All statuses</option>
          {REPORT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading real drainage records from Firestore...
        </div>
      ) : viewMode === 'map' ? (
        <div className="space-y-4">
          <LeafletMap
            mode="explorer"
            reports={filtered}
            showExactLocations={showExactLocations}
            currentUid={currentUid}
            onSelectReport={onSelectReport}
            heightClass="h-[460px]"
            emptyMessage="Submit the first verified drainage report to plot real incidents on the map."
          />

          {filtered.length > 0 && (
            <p className="text-xs text-slate-500 tabular-nums">
              Showing {filtered.length} real database {filtered.length === 1 ? 'report' : 'reports'}.
              Click any marker to inspect photo, coordinates, and AI assessment.
            </p>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-base font-semibold text-slate-900">No matching reports found</p>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            {reports.length === 0
              ? 'No drainage reports have been submitted yet. Submit a real report with a photograph and location to start tracking.'
              : 'Adjust your category, priority, or status filters to view matching records.'}
          </p>
          {onCreateNew && reports.length === 0 && (
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <PlusCircle className="w-4 h-4" />
              Submit First Report
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {paginated.map((r) => {
              const canSeeExact =
                showExactLocations ||
                !r.hideExactLocationPublicly ||
                (Boolean(currentUid) && r.reporterId === currentUid);
              const displayLat = canSeeExact ? r.lat : (r.publicLat ?? r.lat);
              const displayLng = canSeeExact ? r.lng : (r.publicLng ?? r.lng);
              return (
              <div
                key={r.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
              >
                <div className="flex items-start gap-4 min-w-0">
                  <img
                    src={r.imageUrl}
                    alt={`${r.category} evidence`}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{r.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeDate(r.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {canSeeExact ? '' : 'Approx. '}
                        {displayLat.toFixed(4)}, {displayLng.toFixed(4)}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 truncate">{r.category}</h3>
                    <p className="text-xs text-slate-600 line-clamp-2">{r.description}</p>
                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <PriorityText priority={r.priority} />
                      <StatusText status={r.status} />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectReport(r)}
                  className="shrink-0 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  View Details
                </button>
              </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
              <span className="tabular-nums">
                Page {safePage} of {totalPages} ({filtered.length} records)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
