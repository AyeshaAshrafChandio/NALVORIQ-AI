import {
  PRIORITY_LEVELS,
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  TEAM_AVAILABILITIES,
  USER_ROLES,
  type CleanupTeam,
  type DrainReport,
  type ReportCategory,
  type ReportStatus,
  type TeamAvailability,
} from './types.ts';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function isValidId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && ID_PATTERN.test(id);
}

/**
 * Rounds coordinates to ~150m grid for public map privacy when requested by the resident,
 * while preserving exact incident coordinates for authorized cleanup teams and administrators.
 */
export function computePublicCoordinates(
  lat: number,
  lng: number,
  hideExact: boolean
): { publicLat: number; publicLng: number } {
  if (!hideExact) {
    return { publicLat: lat, publicLng: lng };
  }
  const factor = 650; // ~0.0015 deg (~150m grid)
  return {
    publicLat: Number((Math.round(lat * factor) / factor).toFixed(6)),
    publicLng: Number((Math.round(lng * factor) / factor).toFixed(6)),
  };
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateDrainReportInput(input: {
  category?: unknown;
  description?: unknown;
  lat?: unknown;
  lng?: unknown;
  addressLabel?: unknown;
  locationSource?: unknown;
  imageUrl?: unknown;
  voiceNoteUrl?: unknown;
}): ValidationResult {
  const errors: string[] = [];

  if (
    typeof input.category !== 'string' ||
    !REPORT_CATEGORIES.includes(input.category as ReportCategory)
  ) {
    errors.push('Select a valid drainage issue category.');
  }

  if (
    typeof input.description !== 'string' ||
    input.description.trim().length < 5 ||
    input.description.trim().length > 2000
  ) {
    errors.push('Description must be between 5 and 2000 characters.');
  }

  if (typeof input.lat !== 'number' || Number.isNaN(input.lat) || input.lat < -90 || input.lat > 90) {
    errors.push('A valid latitude (-90 to 90) is required.');
  }

  if (
    typeof input.lng !== 'number' ||
    Number.isNaN(input.lng) ||
    input.lng < -180 ||
    input.lng > 180
  ) {
    errors.push('A valid longitude (-180 to 180) is required.');
  }

  if (input.locationSource !== 'gps' && input.locationSource !== 'map_pin') {
    errors.push('Location must come from explicit GPS permission or a map pin selection.');
  }

  if (
    typeof input.addressLabel === 'string' &&
    input.addressLabel.trim().length > 250
  ) {
    errors.push('Address label cannot exceed 250 characters.');
  }

  if (
    typeof input.imageUrl !== 'string' ||
    input.imageUrl.trim().length < 1 ||
    input.imageUrl.length > 1000
  ) {
    errors.push('A real uploaded drain photograph is required.');
  }

  if (
    input.voiceNoteUrl !== undefined &&
    input.voiceNoteUrl !== '' &&
    (typeof input.voiceNoteUrl !== 'string' || input.voiceNoteUrl.length > 1000)
  ) {
    errors.push('Voice note URL is invalid.');
  }

  return { valid: errors.length === 0, errors };
}

export function validateCleanupTeamInput(input: {
  name?: unknown;
  contactName?: unknown;
  contactPhone?: unknown;
  contactEmail?: unknown;
  serviceArea?: unknown;
  serviceLat?: unknown;
  serviceLng?: unknown;
  serviceRadiusKm?: unknown;
  capabilities?: unknown;
  availability?: unknown;
}): ValidationResult {
  const errors: string[] = [];

  if (typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.trim().length > 120) {
    errors.push('Team name must be 2 to 120 characters.');
  }
  if (
    typeof input.contactName !== 'string' ||
    input.contactName.trim().length < 2 ||
    input.contactName.trim().length > 100
  ) {
    errors.push('Contact name must be 2 to 100 characters.');
  }
  if (
    typeof input.contactPhone !== 'string' ||
    input.contactPhone.trim().length < 5 ||
    input.contactPhone.trim().length > 30
  ) {
    errors.push('Contact phone must be 5 to 30 characters.');
  }
  if (
    input.contactEmail !== undefined &&
    input.contactEmail !== '' &&
    (typeof input.contactEmail !== 'string' || input.contactEmail.length > 160)
  ) {
    errors.push('Contact email must be under 160 characters.');
  }
  if (
    typeof input.serviceArea !== 'string' ||
    input.serviceArea.trim().length < 2 ||
    input.serviceArea.trim().length > 160
  ) {
    errors.push('Service area must be 2 to 160 characters.');
  }
  if (
    typeof input.serviceLat !== 'number' ||
    Number.isNaN(input.serviceLat) ||
    input.serviceLat < -90 ||
    input.serviceLat > 90
  ) {
    errors.push('Service latitude must be between -90 and 90.');
  }
  if (
    typeof input.serviceLng !== 'number' ||
    Number.isNaN(input.serviceLng) ||
    input.serviceLng < -180 ||
    input.serviceLng > 180
  ) {
    errors.push('Service longitude must be between -180 and 180.');
  }
  if (
    typeof input.serviceRadiusKm !== 'number' ||
    Number.isNaN(input.serviceRadiusKm) ||
    input.serviceRadiusKm <= 0 ||
    input.serviceRadiusKm > 500
  ) {
    errors.push('Service radius must be between 0.1 and 500 km.');
  }
  if (
    !Array.isArray(input.capabilities) ||
    input.capabilities.length === 0 ||
    input.capabilities.length > 15 ||
    !input.capabilities.every((c) => typeof c === 'string' && c.trim().length > 0 && c.length <= 80)
  ) {
    errors.push('Provide 1 to 15 valid team capabilities.');
  }
  if (
    typeof input.availability !== 'string' ||
    !TEAM_AVAILABILITIES.includes(input.availability as TeamAvailability)
  ) {
    errors.push('Select a valid availability status.');
  }

  return { valid: errors.length === 0, errors };
}

export function validateCleanupEvidenceInput(input: {
  beforeImageUrl?: unknown;
  afterImageUrl?: unknown;
  completionNotes?: unknown;
}): ValidationResult {
  const errors: string[] = [];
  if (
    typeof input.beforeImageUrl !== 'string' ||
    input.beforeImageUrl.trim().length < 1 ||
    input.beforeImageUrl.length > 1000
  ) {
    errors.push('Before photo is required.');
  }
  if (
    typeof input.afterImageUrl !== 'string' ||
    input.afterImageUrl.trim().length < 1 ||
    input.afterImageUrl.length > 1000
  ) {
    errors.push('After photo is required.');
  }
  if (
    typeof input.completionNotes !== 'string' ||
    input.completionNotes.trim().length < 3 ||
    input.completionNotes.trim().length > 1500
  ) {
    errors.push('Completion notes must be 3 to 1500 characters.');
  }
  return { valid: errors.length === 0, errors };
}

export function isValidReportStatusTransition(
  fromStatus: ReportStatus,
  toStatus: ReportStatus,
  actorRole: 'resident' | 'team_member' | 'admin'
): boolean {
  if (fromStatus === 'completed' || fromStatus === 'merged_duplicate') {
    return false;
  }
  if (fromStatus === toStatus) return true;

  if (actorRole === 'resident') {
    return (
      (fromStatus === 'submitted' && (toStatus === 'ai_analyzed' || toStatus === 'awaiting_review')) ||
      (fromStatus === 'ai_analyzed' && toStatus === 'awaiting_review')
    );
  }

  if (actorRole === 'team_member') {
    return (
      (fromStatus === 'assigned' && (toStatus === 'in_progress' || toStatus === 'awaiting_review')) ||
      (fromStatus === 'in_progress' &&
        (toStatus === 'evidence_submitted' || toStatus === 'under_review'))
    );
  }

  // Admin transitions (cannot skip straight from submitted to completed without review/evidence)
  const adminAllowed: Record<ReportStatus, ReportStatus[]> = {
    submitted: ['ai_analyzed', 'awaiting_review', 'merged_duplicate', 'rejected'],
    ai_analyzed: ['awaiting_review', 'assignment_proposed', 'assigned', 'merged_duplicate', 'rejected'],
    awaiting_review: ['assignment_proposed', 'assigned', 'merged_duplicate', 'rejected'],
    assignment_proposed: ['assigned', 'awaiting_review', 'merged_duplicate', 'rejected'],
    assigned: ['awaiting_review', 'in_progress', 'rejected'],
    in_progress: ['under_review', 'assigned'],
    evidence_submitted: ['under_review', 'completed', 'in_progress'],
    under_review: ['completed', 'in_progress'],
    completed: [],
    merged_duplicate: [],
    rejected: ['awaiting_review'],
  };

  return adminAllowed[fromStatus]?.includes(toStatus) ?? false;
}

export function computeDashboardStats(params: {
  reports: DrainReport[];
  teams: CleanupTeam[];
  tasks: { status: string }[];
}) {
  const { reports, teams, tasks } = params;
  const byStatus: Record<ReportStatus, number> = {
    submitted: 0,
    ai_analyzed: 0,
    awaiting_review: 0,
    assignment_proposed: 0,
    assigned: 0,
    in_progress: 0,
    evidence_submitted: 0,
    under_review: 0,
    completed: 0,
    merged_duplicate: 0,
    rejected: 0,
  };

  let criticalCount = 0;
  let highCount = 0;
  let pendingCount = 0;

  for (const r of reports) {
    if (REPORT_STATUSES.includes(r.status)) {
      byStatus[r.status]++;
    }
    if (r.priority === 'Critical') criticalCount++;
    if (r.priority === 'High') highCount++;
    if (r.status !== 'completed' && r.status !== 'merged_duplicate' && r.status !== 'rejected') {
      pendingCount++;
    }
  }

  const activeTasks = tasks.filter((t) => t.status !== 'completed' && t.status !== 'rejected').length;
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;
  const verifiedTeams = teams.filter((t) => t.verified).length;
  const availableTeams = teams.filter((t) => t.verified && t.availability === 'available').length;

  return {
    totalReports: reports.length,
    pendingReports: pendingCount,
    criticalAndHighReports: criticalCount + highCount,
    criticalReports: criticalCount,
    highReports: highCount,
    byStatus,
    activeTasks,
    completedTasks,
    registeredTeams: teams.length,
    verifiedTeams,
    availableTeams,
  };
}

// Mirrors firestore.rules invariants for fast deterministic unit verification
export function checkRuleGuard(params: {
  collection:
    | 'users'
    | 'admins'
    | 'system'
    | 'media_assets'
    | 'reports'
    | 'cleanup_teams'
    | 'cleanup_tasks'
    | 'cleanup_evidence'
    | 'activity_logs';
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  actorUid: string | null;
  actorIsAdmin: boolean;
  bootstrapAlreadyClaimed?: boolean;
  docId?: string;
  payload?: Record<string, unknown>;
  existing?: Record<string, unknown>;
}): { allowed: boolean; reason: string } {
  const {
    collection,
    operation,
    actorUid,
    actorIsAdmin,
    bootstrapAlreadyClaimed = true,
    docId,
    payload = {},
    existing,
  } = params;

  if (docId !== undefined && operation !== 'list' && !isValidId(docId)) {
    return { allowed: false, reason: 'Invalid document ID format or length' };
  }

  if (collection === 'activity_logs' && (operation === 'update' || operation === 'delete')) {
    return { allowed: false, reason: 'Activity logs are immutable' };
  }

  if (collection === 'system' && docId === 'admin_bootstrap') {
    if (operation === 'create') {
      if (!actorUid || bootstrapAlreadyClaimed) {
        return { allowed: false, reason: 'Admin bootstrap already claimed or unauthenticated' };
      }
      return { allowed: true, reason: 'One-time admin bootstrap allowed' };
    }
    if (operation === 'update' || operation === 'delete') {
      return { allowed: false, reason: 'Admin bootstrap lock is immutable' };
    }
  }

  if (!actorUid) {
    if (collection === 'reports' && (operation === 'get' || operation === 'list')) {
      return { allowed: true, reason: 'Public civic report visibility' };
    }
    return { allowed: false, reason: 'Unauthenticated request denied' };
  }

  if (collection === 'admins') {
    if (operation === 'create') {
      if (actorIsAdmin) return { allowed: true, reason: 'Admin grant by existing admin' };
      if (!bootstrapAlreadyClaimed && docId === actorUid) {
        return { allowed: true, reason: 'Initial atomic bootstrap grant' };
      }
      return { allowed: false, reason: 'Unauthorized admin grant denied' };
    }
    if (operation === 'delete' || operation === 'update') {
      return actorIsAdmin
        ? { allowed: true, reason: 'Admin operation' }
        : { allowed: false, reason: 'Admin registry restricted' };
    }
  }

  if (collection === 'media_assets') {
    if (operation === 'create') {
      if (payload.ownerUid !== actorUid) {
        return { allowed: false, reason: 'Media ownerUid spoofing denied' };
      }
      return { allowed: true, reason: 'Valid media asset record' };
    }
    if (operation === 'get' || operation === 'list' || operation === 'delete') {
      if (actorIsAdmin || existing?.ownerUid === actorUid) {
        return { allowed: true, reason: 'Owner or admin media access' };
      }
      return { allowed: false, reason: 'Cross-user media access denied' };
    }
  }

  if (collection === 'users') {
    if (operation === 'get') {
      return actorIsAdmin || docId === actorUid
        ? { allowed: true, reason: 'Owner or admin' }
        : { allowed: false, reason: 'PII restricted to owner or admin' };
    }
    if (operation === 'list') {
      return actorIsAdmin
        ? { allowed: true, reason: 'Admin list' }
        : { allowed: false, reason: 'Users list restricted' };
    }
    if (operation === 'create') {
      if (!actorIsAdmin && payload.role !== 'resident') {
        return { allowed: false, reason: 'Self-assigned non-resident role denied' };
      }
      if (!actorIsAdmin && 'teamId' in payload) {
        return { allowed: false, reason: 'Non-admin cannot assign teamId' };
      }
      return { allowed: true, reason: 'Valid resident profile create' };
    }
    if (operation === 'update') {
      if (!actorIsAdmin && existing && payload.role !== existing.role) {
        return { allowed: false, reason: 'Role mutation by non-admin denied' };
      }
      return { allowed: true, reason: 'Allowed profile update' };
    }
  }

  if (collection === 'reports') {
    const allowedCreateKeys = new Set([
      'id',
      'reporterId',
      'reporterName',
      'visibility',
      'category',
      'description',
      'lat',
      'lng',
      'publicLat',
      'publicLng',
      'hideExactLocationPublicly',
      'addressLabel',
      'locationSource',
      'imageUrl',
      'imagePublicId',
      'imageResourceType',
      'voiceNoteUrl',
      'voiceNotePublicId',
      'voiceNoteResourceType',
      'status',
      'priority',
      'priorityReason',
      'aiAnalysisId',
      'possibleDuplicateIds',
      'duplicateOfId',
      'assignedTeamId',
      'assignedTaskId',
      'proposedTeamId',
      'proposedTeamReason',
      'rejectionReason',
      'createdAt',
      'updatedAt',
    ]);
    if (operation === 'create') {
      for (const k of Object.keys(payload)) {
        if (!allowedCreateKeys.has(k)) {
          return { allowed: false, reason: `Shadow field ${k} denied` };
        }
      }
      if (payload.reporterId !== actorUid) {
        return { allowed: false, reason: 'Reporter UID spoofing denied' };
      }
      if (payload.status !== 'submitted') {
        return { allowed: false, reason: 'Initial status must be submitted' };
      }
      return { allowed: true, reason: 'Valid report create' };
    }
    if (operation === 'update') {
      if (!actorIsAdmin && payload.status === 'completed') {
        return { allowed: false, reason: 'Non-admin cannot shortcut report to completed' };
      }
      return { allowed: true, reason: 'Allowed report update' };
    }
  }

  if (collection === 'cleanup_teams' && (operation === 'create' || operation === 'delete')) {
    return actorIsAdmin
      ? { allowed: true, reason: 'Admin operation' }
      : { allowed: false, reason: 'Team registration is admin-only' };
  }

  if (collection === 'cleanup_tasks') {
    if (operation === 'create') {
      return actorIsAdmin
        ? { allowed: true, reason: 'Admin assignment' }
        : { allowed: false, reason: 'Task assignment is admin-only' };
    }
    if (operation === 'update') {
      const teamMemberUids = Array.isArray(existing?.teamMemberUids)
        ? (existing?.teamMemberUids as string[])
        : [];
      if (!actorIsAdmin && !teamMemberUids.includes(actorUid)) {
        return { allowed: false, reason: 'Cross-team task modification denied' };
      }
      return { allowed: true, reason: 'Authorized task update' };
    }
  }

  if (collection === 'cleanup_evidence') {
    if ((operation === 'create' || operation === 'update') && !actorIsAdmin) {
      if (payload.adminDecision === 'approved') {
        return { allowed: false, reason: 'Evidence self-approval denied' };
      }
    }
    return { allowed: true, reason: 'Allowed evidence operation' };
  }

  return {
    allowed: PRIORITY_LEVELS.length > 0 && USER_ROLES.length > 0,
    reason: 'Default guard check',
  };
}
