import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { MapPin } from 'lucide-react';
import type { DrainReport, PriorityLevel } from '../shared/types';

interface LeafletMapProps {
  mode: 'explorer' | 'picker';
  reports?: DrainReport[];
  selectedPosition?: { lat: number; lng: number } | null;
  onSelectPosition?: (lat: number, lng: number) => void;
  onSelectReport?: (report: DrainReport) => void;
  showExactLocations?: boolean;
  currentUid?: string;
  heightClass?: string;
  emptyMessage?: string;
}

function getMarkerCoords(
  report: DrainReport,
  showExactLocations: boolean,
  currentUid?: string
): { lat: number; lng: number; isApproximate: boolean } {
  const canSeeExact =
    showExactLocations ||
    !report.hideExactLocationPublicly ||
    (Boolean(currentUid) && report.reporterId === currentUid);

  if (canSeeExact) {
    return { lat: report.lat, lng: report.lng, isApproximate: false };
  }
  return {
    lat: typeof report.publicLat === 'number' ? report.publicLat : report.lat,
    lng: typeof report.publicLng === 'number' ? report.publicLng : report.lng,
    isApproximate: true,
  };
}

const PRIORITY_COLORS: Record<PriorityLevel, string> = {
  Critical: '#dc2626',
  High: '#ea580c',
  Medium: '#d97706',
  Low: '#0284c7',
};

const DEFAULT_CENTER: [number, number] = [24.8607, 67.0011]; // Karachi civic drainage baseline view

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function LeafletMap({
  mode,
  reports = [],
  selectedPosition = null,
  onSelectPosition,
  onSelectReport,
  showExactLocations = false,
  currentUid,
  heightClass = 'h-[420px]',
  emptyMessage = 'No drainage reports have been submitted yet.',
}: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const pickerMarkerRef = useRef<L.CircleMarker | null>(null);
  const onSelectPositionRef = useRef(onSelectPosition);
  const onSelectReportRef = useRef(onSelectReport);

  onSelectPositionRef.current = onSelectPosition;
  onSelectReportRef.current = onSelectReport;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const firstCoords =
      reports.length > 0
        ? getMarkerCoords(reports[0], showExactLocations, currentUid)
        : null;

    const initialCenter: [number, number] = selectedPosition
      ? [selectedPosition.lat, selectedPosition.lng]
      : firstCoords
      ? [firstCoords.lat, firstCoords.lng]
      : DEFAULT_CENTER;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: selectedPosition || reports.length > 0 ? 13 : 11,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layerGroup;

    if (mode === 'picker') {
      map.on('click', (e: L.LeafletMouseEvent) => {
        onSelectPositionRef.current?.(
          Number(e.latlng.lat.toFixed(6)),
          Number(e.latlng.lng.toFixed(6))
        );
      });
    }

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
      pickerMarkerRef.current = null;
    };
  }, [mode]);

  // Update report markers in explorer mode
  useEffect(() => {
    const map = mapRef.current;
    const layerGroup = markersLayerRef.current;
    if (!map || !layerGroup || mode !== 'explorer') return;

    layerGroup.clearLayers();
    if (reports.length === 0) return;

    const bounds = L.latLngBounds([]);

    for (const report of reports) {
      const coords = getMarkerCoords(report, showExactLocations, currentUid);
      const color = PRIORITY_COLORS[report.priority] || '#0f766e';
      const marker = L.circleMarker([coords.lat, coords.lng], {
        radius: report.priority === 'Critical' ? 10 : 8,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.92,
      });

      const popupEl = document.createElement('div');
      popupEl.className = 'text-xs space-y-1 min-w-[180px]';
      popupEl.innerHTML = `
        <div class="font-semibold text-slate-900">${escapeHtml(report.category)}</div>
        <div class="text-slate-600">${escapeHtml(report.priority)} priority · ${escapeHtml(
        report.status.replace(/_/g, ' ')
      )}${coords.isApproximate ? ' · Approx. zone' : ''}</div>
        <div class="text-slate-500 line-clamp-2">${escapeHtml(report.description)}</div>
      `;

      const inspectBtn = document.createElement('button');
      inspectBtn.type = 'button';
      inspectBtn.textContent = 'Inspect report';
      inspectBtn.className =
        'mt-1.5 inline-block text-xs font-semibold text-teal-700 underline cursor-pointer';
      inspectBtn.addEventListener('click', () => {
        onSelectReportRef.current?.(report);
      });
      popupEl.appendChild(inspectBtn);

      marker.bindPopup(popupEl);
      marker.on('click', () => {
        onSelectReportRef.current?.(report);
      });

      marker.addTo(layerGroup);
      bounds.extend([coords.lat, coords.lng]);
    }

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  }, [mode, reports, showExactLocations, currentUid]);

  // Update selected pin in picker mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || mode !== 'picker') return;

    if (pickerMarkerRef.current) {
      pickerMarkerRef.current.remove();
      pickerMarkerRef.current = null;
    }

    if (selectedPosition) {
      pickerMarkerRef.current = L.circleMarker(
        [selectedPosition.lat, selectedPosition.lng],
        {
          radius: 9,
          color: '#ffffff',
          weight: 2.5,
          fillColor: '#0f766e',
          fillOpacity: 1,
        }
      ).addTo(map);
      map.setView([selectedPosition.lat, selectedPosition.lng], Math.max(map.getZoom(), 15));
    }
  }, [mode, selectedPosition]);

  return (
    <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
      <div
        ref={containerRef}
        className={`w-full ${heightClass}`}
        data-testid={mode === 'picker' ? 'leaflet-location-picker' : 'leaflet-reports-map'}
        aria-label={
          mode === 'picker'
            ? 'Interactive map for selecting drainage report coordinates'
            : 'Interactive map displaying submitted drainage reports'
        }
      />

      {mode === 'explorer' && reports.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 bg-slate-900/10">
          <div className="pointer-events-auto max-w-sm bg-white/95 border border-slate-200 rounded-xl p-4 text-center shadow-sm">
            <MapPin className="w-5 h-5 text-teal-700 mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-900">No active map incidents</p>
            <p className="text-xs text-slate-600 mt-1">{emptyMessage}</p>
          </div>
        </div>
      )}
    </div>
  );
}
