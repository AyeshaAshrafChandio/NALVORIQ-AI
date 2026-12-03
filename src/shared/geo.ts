import type { CleanupTeam, DrainReport, DuplicateCandidate, ReportCategory } from './types.ts';

const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'near',
  'from',
  'that',
  'this',
  'have',
  'there',
  'here',
  'into',
  'onto',
  'very',
  'area',
  'street',
  'road',
]);

export function tokenizeDescription(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(tokens);
}

export function jaccardTextSimilarity(a: string, b: string): number {
  const setA = tokenizeDescription(a);
  const setB = tokenizeDescription(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DuplicateSearchTarget {
  id?: string;
  category: ReportCategory;
  description: string;
  lat: number;
  lng: number;
  createdAt?: string;
}

export interface DuplicateSearchOptions {
  radiusKm?: number;
  windowHours?: number;
  minScore?: number;
}

export function findCandidateDuplicates(
  target: DuplicateSearchTarget,
  existingReports: DrainReport[],
  options: DuplicateSearchOptions = {}
): DuplicateCandidate[] {
  const radiusKm = options.radiusKm ?? 0.5;
  const windowHours = options.windowHours ?? 72;
  const minScore = options.minScore ?? 0.35;
  const targetTimeMs = target.createdAt ? Date.parse(target.createdAt) : Date.now();

  const candidates: DuplicateCandidate[] = [];

  for (const report of existingReports) {
    if (target.id && report.id === target.id) continue;
    if (report.status === 'merged_duplicate') continue;

    const distanceKm = haversineDistanceKm(target.lat, target.lng, report.lat, report.lng);
    if (distanceKm > radiusKm) continue;

    const reportTimeMs = Date.parse(report.createdAt);
    const hoursApart = Number.isNaN(reportTimeMs)
      ? 0
      : Math.abs(targetTimeMs - reportTimeMs) / (1000 * 60 * 60);
    if (hoursApart > windowHours) continue;

    const distanceScore = Math.max(0, 1 - distanceKm / radiusKm);
    const categoryMatch = report.category === target.category;
    const categoryScore = categoryMatch ? 1 : 0.25;
    const textSim = jaccardTextSimilarity(target.description, report.description);
    const timeScore = Math.max(0, 1 - hoursApart / windowHours);

    const similarityScore = Number(
      (distanceScore * 0.45 + categoryScore * 0.25 + textSim * 0.2 + timeScore * 0.1).toFixed(2)
    );

    if (similarityScore < minScore) continue;

    const reasons: string[] = [];
    reasons.push(`${Math.round(distanceKm * 1000)}m apart`);
    if (categoryMatch) {
      reasons.push(`Matching category (${report.category})`);
    }
    if (textSim >= 0.15) {
      reasons.push(`Description keyword overlap (${Math.round(textSim * 100)}%)`);
    }
    reasons.push(`Submitted ${hoursApart < 1 ? '<1h' : `${Math.round(hoursApart)}h`} apart`);

    candidates.push({
      reportId: report.id,
      category: report.category,
      distanceMeters: Math.round(distanceKm * 1000),
      hoursApart: Number(hoursApart.toFixed(1)),
      similarityScore,
      reasons,
      status: report.status,
      addressLabel: report.addressLabel,
    });
  }

  return candidates.sort((a, b) => b.similarityScore - a.similarityScore);
}

export interface TeamMatchScore {
  team: CleanupTeam;
  distanceKm: number;
  withinServiceRadius: boolean;
  capabilityMatches: string[];
  score: number;
  reasons: string[];
}

export function scoreTeamMatch(
  report: Pick<DrainReport, 'lat' | 'lng' | 'category' | 'priority'>,
  team: CleanupTeam
): TeamMatchScore {
  const distanceKm = Number(
    haversineDistanceKm(report.lat, report.lng, team.serviceLat, team.serviceLng).toFixed(2)
  );
  const withinServiceRadius = distanceKm <= team.serviceRadiusKm;

  const normalizedCategory = report.category.toLowerCase();
  const capabilityMatches = team.capabilities.filter((cap) => {
    const c = cap.toLowerCase();
    return (
      normalizedCategory.includes(c) ||
      c.includes('drain') ||
      c.includes('flood') ||
      c.includes('gutter') ||
      c.includes('pump') ||
      c.includes('desilt') ||
      c.includes('emergency')
    );
  });

  let score = 0;
  const reasons: string[] = [];

  if (team.verified) {
    score += 25;
    reasons.push('Verified team');
  } else {
    reasons.push('Unverified registration');
  }

  if (team.availability === 'available') {
    score += 30;
    reasons.push('Currently available');
  } else if (team.availability === 'busy') {
    score += 10;
    reasons.push('Currently busy on other tasks');
  } else {
    reasons.push('Currently offline');
  }

  if (withinServiceRadius) {
    const proximityBonus = Math.round(
      Math.max(5, 30 * (1 - distanceKm / Math.max(1, team.serviceRadiusKm)))
    );
    score += proximityBonus;
    reasons.push(`${distanceKm} km from report (within ${team.serviceRadiusKm} km service radius)`);
  } else {
    reasons.push(`${distanceKm} km away (outside ${team.serviceRadiusKm} km service radius)`);
  }

  if (capabilityMatches.length > 0) {
    score += 15;
    reasons.push(`Capabilities: ${capabilityMatches.slice(0, 3).join(', ')}`);
  }

  return {
    team,
    distanceKm,
    withinServiceRadius,
    capabilityMatches,
    score,
    reasons,
  };
}
