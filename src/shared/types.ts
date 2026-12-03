export const REPORT_CATEGORIES = [
  'Blocked drain',
  'Overflowing gutter',
  'Water accumulation',
  'Road flooding',
  'Drainage blockage',
  'Other drainage-related issue',
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const PRIORITY_LEVELS = ['Critical', 'High', 'Medium', 'Low'] as const;
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number];

export const REPORT_STATUSES = [
  'submitted',
  'ai_analyzed',
  'awaiting_review',
  'assignment_proposed',
  'assigned',
  'in_progress',
  'evidence_submitted',
  'under_review',
  'completed',
  'merged_duplicate',
  'rejected',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const USER_ROLES = ['resident', 'team_member', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const TEAM_AVAILABILITIES = ['available', 'busy', 'offline'] as const;
export type TeamAvailability = (typeof TEAM_AVAILABILITIES)[number];

export const TASK_STATUSES = [
  'assigned',
  'accepted',
  'rejected',
  'in_progress',
  'evidence_submitted',
  'under_review',
  'completed',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const EVIDENCE_VERIFICATION_STATUSES = [
  'pending',
  'improved',
  'uncertain',
  'insufficient',
] as const;
export type EvidenceVerificationStatus = (typeof EVIDENCE_VERIFICATION_STATUSES)[number];

export const ADMIN_DECISIONS = ['pending', 'approved', 'rejected'] as const;
export type AdminDecision = (typeof ADMIN_DECISIONS)[number];

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  role: UserRole;
  teamId?: string;
  neighborhood?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MediaAsset {
  id: string;
  ownerUid: string;
  purpose: 'report_photo' | 'voice_note' | 'evidence_before' | 'evidence_after';
  cloudinaryUrl: string;
  cloudinaryPublicId: string;
  resourceType: 'image' | 'video' | 'raw';
  format: string;
  bytes: number;
  reportId?: string;
  taskId?: string;
  createdAt: string;
}

export interface DrainReport {
  id: string;
  reporterId: string;
  reporterName: string;
  visibility: 'civic_public';
  category: ReportCategory;
  description: string;
  lat: number;
  lng: number;
  publicLat?: number;
  publicLng?: number;
  hideExactLocationPublicly?: boolean;
  addressLabel?: string;
  locationSource: 'gps' | 'map_pin';
  imageUrl: string;
  imagePublicId?: string;
  imageResourceType?: 'image' | 'video' | 'raw';
  voiceNoteUrl?: string;
  voiceNotePublicId?: string;
  voiceNoteResourceType?: 'image' | 'video' | 'raw';
  status: ReportStatus;
  priority: PriorityLevel;
  priorityReason?: string;
  aiAnalysisId?: string;
  possibleDuplicateIds?: string[];
  duplicateOfId?: string;
  assignedTeamId?: string;
  assignedTaskId?: string;
  proposedTeamId?: string;
  proposedTeamReason?: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DuplicateCandidate {
  reportId: string;
  category: ReportCategory;
  distanceMeters: number;
  hoursApart: number;
  similarityScore: number;
  reasons: string[];
  status: ReportStatus;
  addressLabel?: string;
}

export interface ToolExecutionRecord {
  toolName: string;
  status: 'success' | 'error';
  summary: string;
  argsSummary?: string;
  resultSummary?: string;
  durationMs?: number;
  timestamp?: string;
}

export interface ReportAnalysis {
  id: string;
  reportId: string;
  analyzerUid: string;
  visibility: 'civic_public';
  observedFromImage: string[];
  reportedByUser: string[];
  inferredDetails: string[];
  unknownOrMissing: string[];
  clarificationQuestions: string[];
  issueType: string;
  visibleDrainageCondition: string;
  waterAccumulationLevel: 'none' | 'minor' | 'moderate' | 'severe' | 'unclear';
  recommendedPriority: PriorityLevel;
  priorityCriteria: string[];
  confidenceScore: number;
  confidenceReasoning: string;
  recommendedAction: string;
  estimateDisclaimer: string;
  duplicateCandidates: DuplicateCandidate[];
  toolCallsExecuted: ToolExecutionRecord[];
  createdAt: string;
}

export interface CleanupTeam {
  id: string;
  name: string;
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  serviceArea: string;
  serviceLat: number;
  serviceLng: number;
  serviceRadiusKm: number;
  capabilities: string[];
  availability: TeamAvailability;
  verified: boolean;
  memberUids: string[];
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface CleanupTask {
  id: string;
  reportId: string;
  teamId: string;
  teamName: string;
  teamMemberUids: string[];
  assignedByUid: string;
  status: TaskStatus;
  priority: PriorityLevel;
  aiRecommendationReason?: string;
  rejectionReason?: string;
  progressNotes?: string;
  latestEvidenceId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CleanupEvidence {
  id: string;
  taskId: string;
  reportId: string;
  reporterId?: string;
  teamId: string;
  submittedByUid: string;
  beforeImageUrl: string;
  beforeImagePublicId?: string;
  afterImageUrl: string;
  afterImagePublicId?: string;
  completionNotes: string;
  aiVerificationStatus: EvidenceVerificationStatus;
  aiVerificationSummary?: string;
  aiObservedChanges?: string[];
  aiConcerns?: string[];
  aiConfidence?: number;
  adminDecision: AdminDecision;
  adminDecisionNotes?: string;
  reviewedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  recipientUid: string;
  senderUid: string;
  title: string;
  message: string;
  type:
    | 'report_submitted'
    | 'ai_analysis'
    | 'assignment'
    | 'task_update'
    | 'evidence_submitted'
    | 'review_decision';
  reportId?: string;
  taskId?: string;
  read: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole | 'ai_agent';
  action: string;
  entityType: 'report' | 'analysis' | 'team' | 'task' | 'evidence' | 'user' | 'media';
  entityId: string;
  details: string;
  createdAt: string;
}
