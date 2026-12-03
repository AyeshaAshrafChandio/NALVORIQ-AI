import crypto from 'crypto';
import express from 'express';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
} from '@google/genai';
import { z } from 'zod';
import { serverConfig } from './config.ts';
import {
  requireAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from './firebaseAuth.ts';
import {
  commitWrites,
  getDocument,
  listCollection,
  runVisibilityQuery,
} from './firestoreRest.ts';
import { loadMediaAsBase64 } from './uploads.ts';
import { findCandidateDuplicates, scoreTeamMatch } from '../src/shared/geo.ts';
import {
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  type CleanupEvidence,
  type CleanupTask,
  type CleanupTeam,
  type DrainReport,
  type DuplicateCandidate,
  type PriorityLevel,
  type ReportAnalysis,
  type ReportCategory,
  type ReportStatus,
  type ToolExecutionRecord,
} from '../src/shared/types.ts';
import { isValidId, isValidReportStatusTransition } from '../src/shared/validation.ts';

function getGeminiClient(): GoogleGenAI {
  if (!serverConfig.geminiApiKey || serverConfig.geminiApiKey === 'MY_GEMINI_API_KEY') {
    throw Object.assign(
      new Error('GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.'),
      { statusCode: 424 }
    );
  }
  return new GoogleGenAI({
    apiKey: serverConfig.geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractReadableErrorMessage(rawMsg: string): string {
  const trimmed = rawMsg.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { message?: string }; message?: string };
      if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
        return parsed.error.message.trim();
      }
      if (typeof parsed?.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Fall back to raw message
    }
  }
  return trimmed || 'AI agent operation failed.';
}

export function normalizeGeminiError(err: unknown): { status: number; message: string } {
  const errObj = err as { status?: unknown; statusCode?: unknown; message?: unknown };
  const rawStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
      ? errObj.statusCode
      : 500;
  const rawMsg = err instanceof Error ? err.message : 'AI agent operation failed.';
  const detail = extractReadableErrorMessage(rawMsg);

  // Preserve explicit local RBAC 403 errors thrown by our own authorization checks
  const isLocalAuthRejection =
    typeof errObj?.statusCode === 'number' &&
    errObj.statusCode === 403 &&
    /^(Forbidden|Not authorized)/i.test(detail);
  if (isLocalAuthRejection) {
    return { status: 403, message: detail };
  }

  if (rawStatus === 429 || /RESOURCE_EXHAUSTED/i.test(rawMsg)) {
    return {
      status: 429,
      message: 'Gemini free-tier rate limit reached. Please wait a moment and try again.',
    };
  }

  // Upstream Gemini 403 / 502 / 503 / 504 must return 424 (Failed Dependency) rather than 403/502/503,
  // because the reverse proxy intercepts 403 and 502-504 responses and replaces JSON with HTML.
  if (
    rawStatus === 403 ||
    /PERMISSION_DENIED|free tier is not available|API_KEY_SERVICE_BLOCKED/i.test(rawMsg)
  ) {
    return {
      status: 424,
      message: `Gemini API permission denied (HTTP 403): ${detail} Check GEMINI_API_KEY and project access in Settings > Secrets.`,
    };
  }

  if (rawStatus === 400 && /API_KEY_INVALID|API key not valid/i.test(rawMsg)) {
    return {
      status: 400,
      message: `Gemini API key is invalid: ${detail} Update GEMINI_API_KEY in Settings > Secrets.`,
    };
  }

  if (rawStatus === 502 || rawStatus === 503 || rawStatus === 504) {
    return { status: 424, message: detail };
  }

  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  return { status, message: detail };
}

export function sanitizeBoundedList(
  raw: unknown,
  maxItems: number,
  maxItemLength = 450
): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => String(item ?? '').trim().slice(0, maxItemLength))
    .filter((s) => s.length > 0)
    .slice(0, maxItems);
}

export function boundedNonEmpty(raw: unknown, fallback: string, maxLength: number): string {
  const cleaned = String(raw ?? '').trim().slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : fallback.slice(0, maxLength);
}

// --- Zod Input Schemas for the 11 Agent Tools ---
const AnalyzeDrainImageSchema = z.object({
  imageUrl: z.string().min(1).max(1000),
});

const ExtractReportDetailsSchema = z.object({
  category: z.enum(REPORT_CATEGORIES),
  description: z.string().min(1).max(2000),
  addressLabel: z.string().max(250).optional(),
  locationSource: z.enum(['gps', 'map_pin']),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const FindDuplicateReportsSchema = z.object({
  reportId: z.string().optional(),
  category: z.enum(REPORT_CATEGORIES),
  description: z.string().min(1).max(2000),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusKm: z.number().min(0.05).max(10).optional(),
  windowHours: z.number().min(1).max(720).optional(),
});

const AssessUrgencySchema = z.object({
  waterAccumulationLevel: z.enum(['none', 'minor', 'moderate', 'severe', 'unclear']),
  roadObstructionVisible: z.boolean(),
  reportedOverflow: z.boolean(),
  nearbyDuplicateCount: z.number().int().min(0).max(100),
  hasClearLocationAndPhoto: z.boolean(),
});

const ReportIdSchema = z.object({
  reportId: z.string().min(1).max(128),
});

const RecommendTeamSchema = z.object({
  reportId: z.string().min(1).max(128),
});

const CreateTaskToolSchema = z.object({
  reportId: z.string().min(1).max(128),
  teamId: z.string().min(1).max(128),
  priority: z.enum(['Critical', 'High', 'Medium', 'Low']),
  aiRecommendationReason: z.string().min(3).max(600),
});

const VerifyEvidenceSchema = z.object({
  beforeImageUrl: z.string().min(1).max(1000),
  afterImageUrl: z.string().min(1).max(1000),
  completionNotes: z.string().min(3).max(1500),
});

const UpdateReportStatusSchema = z.object({
  reportId: z.string().min(1).max(128),
  status: z.enum(REPORT_STATUSES),
  note: z.string().max(500).optional(),
});

// --- Gemini Function Declarations ---
export const TOOL_DECLARATIONS: Record<string, FunctionDeclaration> = {
  analyze_drain_image: {
    name: 'analyze_drain_image',
    description:
      'Inspects an uploaded drainage photo using Gemini Vision and returns strictly what is visibly observed vs unclear without guessing hidden blockages.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        imageUrl: { type: Type.STRING, description: 'URL path to the uploaded report photo.' },
      },
      required: ['imageUrl'],
    },
  },
  extract_report_details: {
    name: 'extract_report_details',
    description:
      'Extracts structured facts from the resident description, category, and location metadata, separating user claims from missing info.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: { type: Type.STRING },
        description: { type: Type.STRING },
        addressLabel: { type: Type.STRING },
        locationSource: { type: Type.STRING },
        lat: { type: Type.NUMBER },
        lng: { type: Type.NUMBER },
      },
      required: ['category', 'description', 'locationSource', 'lat', 'lng'],
    },
  },
  find_duplicate_reports: {
    name: 'find_duplicate_reports',
    description:
      'Searches the Firestore database for potentially duplicate reports within a geographic radius and time window.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportId: { type: Type.STRING },
        category: { type: Type.STRING },
        description: { type: Type.STRING },
        lat: { type: Type.NUMBER },
        lng: { type: Type.NUMBER },
        radiusKm: { type: Type.NUMBER },
        windowHours: { type: Type.NUMBER },
      },
      required: ['category', 'description', 'lat', 'lng'],
    },
  },
  assess_urgency: {
    name: 'assess_urgency',
    description:
      'Calculates transparent priority level (Critical, High, Medium, Low) and criteria from observed water, overflow, road impact, and duplicate clusters.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        waterAccumulationLevel: { type: Type.STRING },
        roadObstructionVisible: { type: Type.BOOLEAN },
        reportedOverflow: { type: Type.BOOLEAN },
        nearbyDuplicateCount: { type: Type.INTEGER },
        hasClearLocationAndPhoto: { type: Type.BOOLEAN },
      },
      required: [
        'waterAccumulationLevel',
        'roadObstructionVisible',
        'reportedOverflow',
        'nearbyDuplicateCount',
        'hasClearLocationAndPhoto',
      ],
    },
  },
  get_report_details: {
    name: 'get_report_details',
    description: 'Fetches a stored drainage report and its latest AI analysis from Firestore.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportId: { type: Type.STRING },
      },
      required: ['reportId'],
    },
  },
  get_available_teams: {
    name: 'get_available_teams',
    description: 'Lists registered cleanup teams stored in Firestore (Admin only).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  recommend_team_assignment: {
    name: 'recommend_team_assignment',
    description:
      'Scores verified cleanup teams by geographic radius, availability, and capability match for a report (Admin only).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportId: { type: Type.STRING },
      },
      required: ['reportId'],
    },
  },
  create_cleanup_task: {
    name: 'create_cleanup_task',
    description:
      'Creates an official cleanup task in Firestore and updates report status to assigned (Admin only).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportId: { type: Type.STRING },
        teamId: { type: Type.STRING },
        priority: { type: Type.STRING },
        aiRecommendationReason: { type: Type.STRING },
      },
      required: ['reportId', 'teamId', 'priority', 'aiRecommendationReason'],
    },
  },
  verify_cleanup_evidence: {
    name: 'verify_cleanup_evidence',
    description:
      'Compares real before-and-after images using Gemini Vision to evaluate whether drainage condition visibly improved without overclaiming on weak evidence.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        beforeImageUrl: { type: Type.STRING },
        afterImageUrl: { type: Type.STRING },
        completionNotes: { type: Type.STRING },
      },
      required: ['beforeImageUrl', 'afterImageUrl', 'completionNotes'],
    },
  },
  update_report_status: {
    name: 'update_report_status',
    description: 'Updates a report status in Firestore and logs the change.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportId: { type: Type.STRING },
        status: { type: Type.STRING },
        note: { type: Type.STRING },
      },
      required: ['reportId', 'status'],
    },
  },
  get_report_history: {
    name: 'get_report_history',
    description: 'Retrieves audit logs, tasks, and evidence history for a report from Firestore.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportId: { type: Type.STRING },
      },
      required: ['reportId'],
    },
  },
};

type ActorUser = NonNullable<AuthenticatedRequest['user']>;

// --- Real Backend Tool Implementations ---
async function executeBackendTool(
  name: string,
  rawArgs: unknown,
  actor: ActorUser,
  ai: GoogleGenAI
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'analyze_drain_image': {
      const args = AnalyzeDrainImageSchema.parse(rawArgs);
      const media = await loadMediaAsBase64(args.imageUrl);
      const visionResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { mimeType: media.mimeType, data: media.data } },
            {
              text:
                'You are an urban drainage inspection vision module. Describe ONLY what is directly visible in this image. Never claim an underground pipe or unseen drain is blocked unless visible evidence shows it. If the photo is blurry, dark, or shows no drain, explicitly say so.',
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              observedFeatures: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Concrete visual observations directly seen in the photo.',
              },
              visibleDrainageCondition: {
                type: Type.STRING,
                description: 'Summary of visible drain/gutter/street state.',
              },
              waterAccumulationLevel: {
                type: Type.STRING,
                description: 'One of: none, minor, moderate, severe, unclear',
              },
              debrisPresent: { type: Type.BOOLEAN },
              roadObstructionVisible: { type: Type.BOOLEAN },
              uncertainties: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'What cannot be confirmed from the photo alone.',
              },
            },
            required: [
              'observedFeatures',
              'visibleDrainageCondition',
              'waterAccumulationLevel',
              'debrisPresent',
              'roadObstructionVisible',
              'uncertainties',
            ],
          },
        },
      });
      const parsed = JSON.parse((visionResp.text || '{}').trim()) as Record<string, unknown>;
      return parsed;
    }

    case 'extract_report_details': {
      const args = ExtractReportDetailsSchema.parse(rawArgs);
      const descLower = args.description.toLowerCase();
      const missing: string[] = [];
      const questions: string[] = [];

      if (args.description.trim().length < 25) {
        missing.push('Detailed description of depth, duration, or nearby landmarks');
        questions.push('How deep is the standing water or how long has the drain been blocked?');
      }
      if (!args.addressLabel || args.addressLabel.trim().length < 4) {
        missing.push('Street name or nearby landmark label');
        questions.push('What is the nearest intersection, shop, or street landmark?');
      }

      const reportedByUser = [
        `Category selected: ${args.category}`,
        `Resident description: "${args.description.trim()}"`,
        `Location source: ${args.locationSource === 'gps' ? 'Device GPS' : 'Manual map pin'} (${args.lat.toFixed(5)}, ${args.lng.toFixed(5)})`,
      ];
      if (args.addressLabel) {
        reportedByUser.push(`Landmark/address provided: ${args.addressLabel}`);
      }

      const reportedOverflow =
        descLower.includes('overflow') ||
        descLower.includes('flood') ||
        descLower.includes('submerged') ||
        descLower.includes('entering') ||
        args.category === 'Overflowing gutter' ||
        args.category === 'Road flooding';

      return {
        reportedByUser,
        reportedOverflow,
        unknownOrMissing: missing,
        clarificationQuestions: questions,
      };
    }

    case 'find_duplicate_reports': {
      const args = FindDuplicateReportsSchema.parse(rawArgs);
      const docs = await runVisibilityQuery(
        'reports',
        'visibility',
        'civic_public',
        actor.idToken,
        150
      );
      const reports = docs as unknown as DrainReport[];
      const candidates = findCandidateDuplicates(
        {
          id: args.reportId,
          category: args.category as ReportCategory,
          description: args.description,
          lat: args.lat,
          lng: args.lng,
        },
        reports,
        {
          radiusKm: args.radiusKm ?? 0.5,
          windowHours: args.windowHours ?? 72,
        }
      );
      return {
        totalScanned: reports.length,
        candidateCount: candidates.length,
        candidates,
      };
    }

    case 'assess_urgency': {
      const args = AssessUrgencySchema.parse(rawArgs);
      const criteria: string[] = [];
      let score = 0;

      if (args.waterAccumulationLevel === 'severe') {
        score += 4;
        criteria.push('Severe water accumulation observed in photo');
      } else if (args.waterAccumulationLevel === 'moderate') {
        score += 2;
        criteria.push('Moderate standing water observed');
      } else if (args.waterAccumulationLevel === 'minor') {
        score += 1;
        criteria.push('Minor surface water observed');
      } else if (args.waterAccumulationLevel === 'unclear') {
        criteria.push('Water depth unclear from image alone');
      }

      if (args.roadObstructionVisible) {
        score += 3;
        criteria.push('Visible road or pedestrian access obstruction');
      }
      if (args.reportedOverflow) {
        score += 2;
        criteria.push('Resident reported active overflow or flooding');
      }
      if (args.nearbyDuplicateCount >= 2) {
        score += 2;
        criteria.push(`Cluster alert: ${args.nearbyDuplicateCount} nearby related reports`);
      } else if (args.nearbyDuplicateCount === 1) {
        score += 1;
        criteria.push('1 nearby related report in area');
      }
      if (args.hasClearLocationAndPhoto) {
        criteria.push('Verified coordinates and photo evidence provided');
      }

      let recommendedPriority: PriorityLevel = 'Low';
      if (score >= 7) recommendedPriority = 'Critical';
      else if (score >= 4) recommendedPriority = 'High';
      else if (score >= 2) recommendedPriority = 'Medium';

      return {
        recommendedPriority,
        criteria,
        estimateDisclaimer:
          'AI Estimate: Priority is calculated from submitted photo/text indicators and is not an official emergency services assessment.',
      };
    }

    case 'get_report_details': {
      const args = ReportIdSchema.parse(rawArgs);
      if (!isValidId(args.reportId)) {
        throw new Error('Invalid reportId');
      }
      const report = await getDocument('reports', args.reportId, actor.idToken);
      if (!report) {
        return { found: false, error: 'Report not found in database.' };
      }
      const analysis =
        typeof report.aiAnalysisId === 'string'
          ? await getDocument('report_analyses', report.aiAnalysisId, actor.idToken)
          : null;
      return { found: true, report, analysis };
    }

    case 'get_available_teams': {
      if (actor.role !== 'admin') {
        throw new Error('Forbidden: Only administrators can inspect all registered cleanup teams.');
      }
      const teams = (await listCollection('cleanup_teams', actor.idToken, 100)) as unknown as CleanupTeam[];
      return {
        totalTeams: teams.length,
        teams: teams.map((t) => ({
          id: t.id,
          name: t.name,
          serviceArea: t.serviceArea,
          serviceLat: t.serviceLat,
          serviceLng: t.serviceLng,
          serviceRadiusKm: t.serviceRadiusKm,
          capabilities: t.capabilities,
          availability: t.availability,
          verified: t.verified,
          memberCount: t.memberUids?.length || 0,
        })),
      };
    }

    case 'recommend_team_assignment':
    case 'recommend_cleanup_team': {
      if (actor.role !== 'admin') {
        throw new Error('Forbidden: Only administrators can run team assignment recommendations.');
      }
      const args = RecommendTeamSchema.parse(rawArgs);
      const reportDoc = await getDocument('reports', args.reportId, actor.idToken);
      if (!reportDoc) {
        throw new Error('Report not found.');
      }
      const report = reportDoc as unknown as DrainReport;
      const teams = (await listCollection('cleanup_teams', actor.idToken, 100)) as unknown as CleanupTeam[];
      if (teams.length === 0) {
        return {
          hasTeams: false,
          recommendations: [],
          message: 'No cleanup teams are registered in the database yet.',
        };
      }
      const scored = teams
        .filter((t) => t.verified && t.availability !== 'offline')
        .map((t) => scoreTeamMatch(report, t))
        .sort((a, b) => b.score - a.score);

      return {
        hasTeams: true,
        eligibleCount: scored.length,
        recommendations: scored.slice(0, 5).map((s) => ({
          teamId: s.team.id,
          teamName: s.team.name,
          serviceArea: s.team.serviceArea,
          availability: s.team.availability,
          distanceKm: s.distanceKm,
          withinServiceRadius: s.withinServiceRadius,
          score: s.score,
          reasons: s.reasons,
        })),
      };
    }

    case 'create_cleanup_task': {
      if (actor.role !== 'admin') {
        throw new Error('Forbidden: Only administrators can approve and create cleanup tasks.');
      }
      const args = CreateTaskToolSchema.parse(rawArgs);
      const reportDoc = await getDocument('reports', args.reportId, actor.idToken);
      const teamDoc = await getDocument('cleanup_teams', args.teamId, actor.idToken);
      if (!reportDoc || !teamDoc) {
        throw new Error('Referenced report or cleanup team does not exist.');
      }
      const report = reportDoc as unknown as DrainReport;
      const team = teamDoc as unknown as CleanupTeam;
      if (!team.verified) {
        throw new Error('Cannot assign task to an unverified cleanup team.');
      }
      const taskId = `task_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const actorName = boundedNonEmpty(actor.name, 'Admin', 100);

      const writes = [
        {
          collection: 'cleanup_tasks',
          docId: taskId,
          mode: 'create' as const,
          fields: {
            id: taskId,
            reportId: report.id,
            teamId: team.id,
            teamName: team.name.slice(0, 120),
            teamMemberUids: (team.memberUids || []).slice(0, 25),
            assignedByUid: actor.uid,
            status: 'assigned',
            priority: args.priority,
            aiRecommendationReason: boundedNonEmpty(
              args.aiRecommendationReason,
              'Administrator approved cleanup team dispatch.',
              600
            ),
          },
          serverTimestampFields: ['createdAt' as const, 'updatedAt' as const],
        },
        {
          collection: 'reports',
          docId: report.id,
          mode: 'update' as const,
          fields: {
            status: 'assigned',
            assignedTeamId: team.id,
            assignedTaskId: taskId,
          },
          serverTimestampFields: ['updatedAt' as const],
        },
        {
          collection: 'activity_logs',
          docId: logId,
          mode: 'create' as const,
          fields: {
            id: logId,
            actorUid: actor.uid,
            actorName,
            actorRole: 'admin',
            action: 'Assigned cleanup task',
            entityType: 'task',
            entityId: taskId,
            details: `Assigned ${team.name} to report ${report.id}.`.slice(0, 780),
          },
          serverTimestampFields: ['createdAt' as const],
        },
      ];

      // Notify resident & team members
      const notifRecipients = new Set<string>([report.reporterId, ...(team.memberUids || [])]);
      for (const recipientUid of notifRecipients) {
        if (!isValidId(recipientUid)) continue;
        const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        writes.push({
          collection: 'notifications',
          docId: notifId,
          mode: 'create' as const,
          fields: {
            id: notifId,
            recipientUid,
            senderUid: actor.uid,
            title:
              recipientUid === report.reporterId
                ? 'Cleanup team assigned to your report'
                : 'New cleanup task assigned',
            message: `Team "${team.name}" has been assigned to report ${report.id} (${report.category}).`.slice(
              0,
              580
            ),
            type: 'assignment',
            reportId: report.id,
            taskId,
            read: false,
          } as never,
          serverTimestampFields: ['createdAt' as const],
        });
      }

      await commitWrites(writes, actor.idToken);
      return { success: true, taskId, teamId: team.id, teamName: team.name };
    }

    case 'verify_cleanup_evidence': {
      if (actor.role !== 'admin' && actor.role !== 'team_member') {
        throw new Error('Forbidden: Only cleanup team members or admins can verify evidence.');
      }
      const args = VerifyEvidenceSchema.parse(rawArgs);
      const [beforeMedia, afterMedia] = await Promise.all([
        loadMediaAsBase64(args.beforeImageUrl),
        loadMediaAsBase64(args.afterImageUrl),
      ]);

      const compareResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { text: 'BEFORE CLEANUP PHOTO:' },
            { inlineData: { mimeType: beforeMedia.mimeType, data: beforeMedia.data } },
            { text: 'AFTER CLEANUP PHOTO:' },
            { inlineData: { mimeType: afterMedia.mimeType, data: afterMedia.data } },
            {
              text:
                `Team completion notes: "${args.completionNotes}".\n` +
                'Compare the BEFORE and AFTER photos carefully. Determine if the photos appear to depict the same or comparable drainage area and whether visible blockage, debris, or standing water has improved. If the photos are unrelated, unclear, too dark, or provide weak evidence, classify aiVerificationStatus as "uncertain" or "insufficient" rather than claiming success.',
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              aiVerificationStatus: {
                type: Type.STRING,
                description: 'Must be one of: improved, uncertain, insufficient',
              },
              aiVerificationSummary: { type: Type.STRING },
              aiObservedChanges: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              aiConcerns: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              aiConfidence: { type: Type.NUMBER },
            },
            required: [
              'aiVerificationStatus',
              'aiVerificationSummary',
              'aiObservedChanges',
              'aiConcerns',
              'aiConfidence',
            ],
          },
        },
      });

      const parsed = JSON.parse((compareResp.text || '{}').trim()) as Record<string, unknown>;
      return parsed;
    }

    case 'update_report_status': {
      const args = UpdateReportStatusSchema.parse(rawArgs);
      if (!isValidId(args.reportId)) {
        throw Object.assign(new Error('Invalid reportId.'), { statusCode: 400 });
      }
      if (actor.role !== 'admin' && actor.role !== 'team_member') {
        throw Object.assign(new Error('Forbidden: Insufficient role to update report status.'), {
          statusCode: 403,
        });
      }
      const reportDoc = await getDocument('reports', args.reportId, actor.idToken);
      if (!reportDoc) {
        throw Object.assign(new Error('Report not found.'), { statusCode: 404 });
      }
      const currentStatus = (reportDoc.status as ReportStatus) || 'submitted';
      if (!isValidReportStatusTransition(currentStatus, args.status, actor.role)) {
        throw Object.assign(
          new Error(
            `Invalid report status transition from "${currentStatus}" to "${args.status}" for role "${actor.role}".`
          ),
          { statusCode: 400 }
        );
      }
      if (args.status === 'completed') {
        const taskId = typeof reportDoc.assignedTaskId === 'string' ? reportDoc.assignedTaskId : '';
        const taskDoc = taskId ? await getDocument('cleanup_tasks', taskId, actor.idToken) : null;
        if (!taskDoc || !taskDoc.latestEvidenceId) {
          throw Object.assign(
            new Error(
              'Cannot mark report completed without an assigned cleanup task and submitted before/after evidence.'
            ),
            { statusCode: 400 }
          );
        }
      }
      if (actor.role === 'team_member') {
        const taskId = typeof reportDoc.assignedTaskId === 'string' ? reportDoc.assignedTaskId : '';
        const taskDoc = taskId ? await getDocument('cleanup_tasks', taskId, actor.idToken) : null;
        const memberUids = Array.isArray(taskDoc?.teamMemberUids)
          ? (taskDoc.teamMemberUids as string[])
          : [];
        if (!memberUids.includes(actor.uid)) {
          throw Object.assign(
            new Error('Forbidden: Only assigned cleanup team members can update this report status.'),
            { statusCode: 403 }
          );
        }
      }
      const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      await commitWrites(
        [
          {
            collection: 'reports',
            docId: args.reportId,
            mode: 'update',
            fields: { status: args.status },
            serverTimestampFields: ['updatedAt'],
          },
          {
            collection: 'activity_logs',
            docId: logId,
            mode: 'create',
            fields: {
              id: logId,
              actorUid: actor.uid,
              actorName: boundedNonEmpty(actor.name, 'Operator', 100),
              actorRole: actor.role,
              action: `Updated report status to ${args.status}`.slice(0, 120),
              entityType: 'report',
              entityId: args.reportId,
              details: boundedNonEmpty(
                args.note,
                `Status updated from ${currentStatus} to ${args.status}`,
                780
              ),
            },
            serverTimestampFields: ['createdAt'],
          },
        ],
        actor.idToken
      );
      return { success: true, reportId: args.reportId, previousStatus: currentStatus, status: args.status };
    }

    case 'get_report_history': {
      const args = ReportIdSchema.parse(rawArgs);
      if (!isValidId(args.reportId)) {
        throw Object.assign(new Error('Invalid reportId.'), { statusCode: 400 });
      }
      const report = await getDocument('reports', args.reportId, actor.idToken);
      if (!report) {
        return { found: false, history: [], task: null, evidence: null };
      }
      if (
        actor.role !== 'admin' &&
        actor.role !== 'team_member' &&
        report.reporterId !== actor.uid
      ) {
        throw Object.assign(
          new Error('Forbidden: Only the report owner, assigned crew, or an administrator can inspect report history.'),
          { statusCode: 403 }
        );
      }

      const logs =
        actor.role === 'admin'
          ? await runVisibilityQuery('activity_logs', 'entityId', args.reportId, actor.idToken, 50)
          : (
              await runVisibilityQuery('activity_logs', 'actorUid', actor.uid, actor.idToken, 50)
            ).filter((entry) => entry.entityId === args.reportId);

      let task: Record<string, unknown> | null = null;
      let evidence: Record<string, unknown> | null = null;
      if (typeof report.assignedTaskId === 'string' && isValidId(report.assignedTaskId)) {
        try {
          task = await getDocument('cleanup_tasks', report.assignedTaskId, actor.idToken);
        } catch {
          task = null;
        }
        if (task && typeof task.latestEvidenceId === 'string' && isValidId(task.latestEvidenceId)) {
          try {
            evidence = await getDocument('cleanup_evidence', task.latestEvidenceId, actor.idToken);
          } catch {
            evidence = null;
          }
        }
      }

      return {
        found: true,
        reportStatus: report.status,
        priority: report.priority,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt,
        logs,
        task,
        evidence,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function runToolAgentLoop(params: {
  ai: GoogleGenAI;
  systemInstruction: string;
  userPrompt: string;
  allowedTools: string[];
  actor: ActorUser;
  maxIterations?: number;
}): Promise<{ finalText: string; toolTrace: ToolExecutionRecord[] }> {
  const { ai, systemInstruction, userPrompt, allowedTools, actor, maxIterations = 10 } = params;
  const declarations = allowedTools.map((t) => TOOL_DECLARATIONS[t]).filter(Boolean);
  const toolTrace: ToolExecutionRecord[] = [];
  const contents: Content[] = [{ role: 'user', parts: [{ text: userPrompt }] }];

  for (let i = 0; i < maxIterations; i++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: declarations }],
      },
    });

    const modelContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      return {
        finalText: (response.text || '').trim(),
        toolTrace,
      };
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts = [];
    for (const call of functionCalls) {
      const callName = call.name || '';
      const startedAt = Date.now();
      const argsSummary = JSON.stringify(call.args || {}).slice(0, 180);

      if (!allowedTools.includes(callName)) {
        toolTrace.push({
          toolName: callName,
          status: 'error',
          summary: 'Tool not permitted in this workflow.',
          argsSummary,
          durationMs: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        });
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { error: `Tool ${callName} is not authorized in this context.` },
          },
        });
        continue;
      }

      try {
        const result = await executeBackendTool(callName, call.args || {}, actor, ai);
        const durationMs = Date.now() - startedAt;
        toolTrace.push({
          toolName: callName,
          status: 'success',
          summary: `Executed ${callName} (${durationMs}ms)`,
          argsSummary,
          resultSummary: JSON.stringify(result).slice(0, 220),
          durationMs,
          timestamp: new Date().toISOString(),
        });
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { result },
          },
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const msg = err instanceof Error ? err.message : 'Tool execution error';
        toolTrace.push({
          toolName: callName,
          status: 'error',
          summary: msg.slice(0, 140),
          argsSummary,
          durationMs,
          timestamp: new Date().toISOString(),
        });
        responseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { error: msg },
          },
        });
      }
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  // Final wrap-up synthesis without tools if tool calls filled the iteration budget
  contents.push({
    role: 'user',
    parts: [
      {
        text: 'Stop calling tools now and return the final required JSON object using only the tool results already collected.',
      },
    ],
  });
  const finalResp = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents,
    config: {
      systemInstruction,
    },
  });
  return {
    finalText: (finalResp.text || '').trim(),
    toolTrace,
  };
}

function parseJsonFromAgent(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1) {
    throw Object.assign(new Error('AI agent did not return structured JSON output.'), {
      statusCode: 424,
    });
  }
  try {
    return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
  } catch {
    throw Object.assign(new Error('AI agent returned malformed JSON output.'), {
      statusCode: 424,
    });
  }
}

// --- Express Router ---
export function createAgentRouter() {
  const router = express.Router();

  // 1. Pre-submission preview OR post-submission analysis via real Gemini tool-using agent
  const AnalyzeInputSchema = z.object({
    reportId: z.string().min(1).max(128).optional(),
    category: z.enum(REPORT_CATEGORIES),
    description: z.string().min(5).max(2000),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    addressLabel: z.string().max(250).optional(),
    locationSource: z.enum(['gps', 'map_pin']),
    imageUrl: z.string().min(1).max(1000),
    persist: z.boolean().optional(),
  });

  router.post(
    '/analyze-report',
    requireAuth,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsedInput = AnalyzeInputSchema.safeParse(req.body);
        if (!parsedInput.success) {
          res.status(400).json({ error: parsedInput.error.issues[0]?.message || 'Invalid input' });
          return;
        }
        const input = parsedInput.data;
        if (input.persist && input.reportId) {
          if (!isValidId(input.reportId)) {
            res.status(400).json({ error: 'Invalid reportId.' });
            return;
          }
          const preCheckDoc = await getDocument('reports', input.reportId, actor.idToken);
          if (!preCheckDoc) {
            res.status(404).json({ error: 'Report not found.' });
            return;
          }
          if (preCheckDoc.reporterId !== actor.uid && actor.role !== 'admin') {
            res.status(403).json({ error: 'Not authorized to analyze this report.' });
            return;
          }
          // Idempotency: if this report already has a persisted analysis, return it on retry
          if (typeof preCheckDoc.aiAnalysisId === 'string' && isValidId(preCheckDoc.aiAnalysisId)) {
            const existingAnalysis = await getDocument(
              'report_analyses',
              preCheckDoc.aiAnalysisId,
              actor.idToken
            );
            if (existingAnalysis) {
              res.json({ analysis: existingAnalysis, alreadyAnalyzed: true });
              return;
            }
          }
        }
        const ai = getGeminiClient();

        const systemInstruction = `You are the NALVORIQ AI Flood Prevention Agent.
You MUST use the provided backend tools before forming conclusions:
1. Call analyze_drain_image with imageUrl="${input.imageUrl}" to inspect the real photo.
2. Call extract_report_details with the resident's report metadata.
3. Call find_duplicate_reports to search the real Firestore database for nearby reports.
4. Call assess_urgency using the observed image and duplicate results.

Strict epistemic honesty rules:
- Distinguish clearly between what was observedFromImage, reportedByUser, inferredDetails, and unknownOrMissing.
- NEVER claim an image proves an underground drain is blocked if the photo does not clearly show it.
- NEVER invent locations, duplicates, or facts.
- Return ONLY a valid JSON object (no markdown fences) matching this exact shape:
{
  "observedFromImage": string[],
  "reportedByUser": string[],
  "inferredDetails": string[],
  "unknownOrMissing": string[],
  "clarificationQuestions": string[],
  "issueType": string,
  "visibleDrainageCondition": string,
  "waterAccumulationLevel": "none" | "minor" | "moderate" | "severe" | "unclear",
  "recommendedPriority": "Critical" | "High" | "Medium" | "Low",
  "priorityCriteria": string[],
  "confidenceScore": number,
  "confidenceReasoning": string,
  "recommendedAction": string,
  "estimateDisclaimer": string,
  "duplicateCandidates": array
}`;

        const userPrompt = `Analyze this drainage report:
reportId: ${input.reportId || 'PRE_SUBMISSION_DRAFT'}
category: ${input.category}
description: ${input.description}
lat: ${input.lat}
lng: ${input.lng}
addressLabel: ${input.addressLabel || 'Not provided'}
locationSource: ${input.locationSource}
imageUrl: ${input.imageUrl}`;

        const { finalText, toolTrace } = await runToolAgentLoop({
          ai,
          systemInstruction,
          userPrompt,
          allowedTools: [
            'analyze_drain_image',
            'extract_report_details',
            'find_duplicate_reports',
            'assess_urgency',
          ],
          actor,
        });

        const agentJson = parseJsonFromAgent(finalText);

        // Compute deterministic duplicate check as ground truth backup in case model truncated list
        const publicReports = (await runVisibilityQuery(
          'reports',
          'visibility',
          'civic_public',
          actor.idToken,
          150
        )) as unknown as DrainReport[];
        const duplicateCandidates: DuplicateCandidate[] = findCandidateDuplicates(
          {
            id: input.reportId,
            category: input.category,
            description: input.description,
            lat: input.lat,
            lng: input.lng,
          },
          publicReports,
          { radiusKm: 0.5, windowHours: 72 }
        );

        const safePriority = (['Critical', 'High', 'Medium', 'Low'] as const).includes(
          agentJson.recommendedPriority as PriorityLevel
        )
          ? (agentJson.recommendedPriority as PriorityLevel)
          : 'Medium';

        const safeWater = (['none', 'minor', 'moderate', 'severe', 'unclear'] as const).includes(
          agentJson.waterAccumulationLevel as ReportAnalysis['waterAccumulationLevel']
        )
          ? (agentJson.waterAccumulationLevel as ReportAnalysis['waterAccumulationLevel'])
          : 'unclear';

        const analysisPayload: Omit<ReportAnalysis, 'createdAt'> = {
          id: `anl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          reportId: input.reportId || 'draft_preview',
          analyzerUid: actor.uid,
          visibility: 'civic_public',
          observedFromImage: sanitizeBoundedList(agentJson.observedFromImage, 20),
          reportedByUser: sanitizeBoundedList(agentJson.reportedByUser, 20),
          inferredDetails: sanitizeBoundedList(agentJson.inferredDetails, 20),
          unknownOrMissing: sanitizeBoundedList(agentJson.unknownOrMissing, 20),
          clarificationQuestions: sanitizeBoundedList(agentJson.clarificationQuestions, 10),
          issueType: boundedNonEmpty(agentJson.issueType, input.category, 100),
          visibleDrainageCondition: boundedNonEmpty(
            agentJson.visibleDrainageCondition,
            'Visual inspection completed.',
            400
          ),
          waterAccumulationLevel: safeWater,
          recommendedPriority: safePriority,
          priorityCriteria: sanitizeBoundedList(agentJson.priorityCriteria, 15),
          confidenceScore:
            typeof agentJson.confidenceScore === 'number'
              ? Math.max(0, Math.min(1, agentJson.confidenceScore))
              : 0.7,
          confidenceReasoning: boundedNonEmpty(
            agentJson.confidenceReasoning,
            'Derived from submitted photo and description.',
            600
          ),
          recommendedAction: boundedNonEmpty(
            agentJson.recommendedAction,
            'Queue for administrator review and team dispatch.',
            400
          ),
          estimateDisclaimer: boundedNonEmpty(
            agentJson.estimateDisclaimer,
            'AI Estimate: This assessment is generated from user-provided evidence and is not an official emergency services evaluation.',
            300
          ),
          duplicateCandidates: duplicateCandidates.slice(0, 10),
          toolCallsExecuted: toolTrace.slice(0, 20),
        };

        if (input.persist && input.reportId) {
          if (!isValidId(input.reportId)) {
            res.status(400).json({ error: 'Invalid reportId.' });
            return;
          }
          const reportDoc = await getDocument('reports', input.reportId, actor.idToken);
          if (!reportDoc) {
            res.status(404).json({ error: 'Report not found.' });
            return;
          }
          if (reportDoc.reporterId !== actor.uid && actor.role !== 'admin') {
            res.status(403).json({ error: 'Not authorized to analyze this report.' });
            return;
          }

          const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
          const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

          await commitWrites(
            [
              {
                collection: 'report_analyses',
                docId: analysisPayload.id,
                mode: 'create',
                fields: analysisPayload as unknown as Record<string, unknown>,
                serverTimestampFields: ['createdAt'],
              },
              {
                collection: 'reports',
                docId: input.reportId,
                mode: 'update',
                fields: {
                  status: 'awaiting_review',
                  priority: analysisPayload.recommendedPriority,
                  priorityReason: analysisPayload.priorityCriteria.join(' • ').slice(0, 600),
                  aiAnalysisId: analysisPayload.id,
                  possibleDuplicateIds: duplicateCandidates.map((d) => d.reportId).slice(0, 15),
                },
                serverTimestampFields: ['updatedAt'],
              },
              {
                collection: 'notifications',
                docId: notifId,
                mode: 'create',
                fields: {
                  id: notifId,
                  recipientUid: String(reportDoc.reporterId),
                  senderUid: actor.uid,
                  title: `AI analysis ready (${analysisPayload.recommendedPriority} priority)`.slice(
                    0,
                    140
                  ),
                  message: `Report ${input.reportId} was analyzed and queued for administrator review.`.slice(
                    0,
                    580
                  ),
                  type: 'ai_analysis',
                  reportId: input.reportId,
                  read: false,
                },
                serverTimestampFields: ['createdAt'],
              },
              {
                collection: 'activity_logs',
                docId: logId,
                mode: 'create',
                fields: {
                  id: logId,
                  actorUid: actor.uid,
                  actorName: 'NALVORIQ AI Agent',
                  actorRole: 'ai_agent',
                  action: 'Completed AI report analysis',
                  entityType: 'report',
                  entityId: input.reportId,
                  details: `Priority estimated as ${analysisPayload.recommendedPriority} using ${toolTrace.length} tool calls.`.slice(
                    0,
                    780
                  ),
                },
                serverTimestampFields: ['createdAt'],
              },
            ],
            actor.idToken
          );
        }

        res.json({
          analysis: {
            ...analysisPayload,
            createdAt: new Date().toISOString(),
          },
        });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  // 2. Admin: Recommend cleanup team using AI agent tools
  router.post(
    '/recommend-team',
    requireAuth,
    requireAdmin,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsed = ReportIdSchema.safeParse(req.body);
        if (!parsed.success || !isValidId(parsed.data.reportId)) {
          res.status(400).json({ error: 'Valid reportId is required.' });
          return;
        }
        const ai = getGeminiClient();

        const { finalText, toolTrace } = await runToolAgentLoop({
          ai,
          systemInstruction: `You are the NALVORIQ Dispatch Coordinator Agent.
Use get_report_details, get_report_history, get_available_teams, and recommend_team_assignment to inspect the real report, its history, and registered verified teams.
Never invent a cleanup team. If no verified available team exists, state that honestly.
Return ONLY valid JSON:
{
  "recommendedTeamId": string | null,
  "recommendedTeamName": string | null,
  "reasoning": string,
  "rankedOptions": array
}`,
          userPrompt: `Recommend the best verified cleanup team for reportId "${parsed.data.reportId}". Do NOT create the task yet; an administrator must approve first.`,
          allowedTools: [
            'get_report_details',
            'get_report_history',
            'get_available_teams',
            'recommend_team_assignment',
          ],
          actor,
        });

        const recommendation = parseJsonFromAgent(finalText);
        const recTeamId =
          typeof recommendation.recommendedTeamId === 'string' &&
          isValidId(recommendation.recommendedTeamId)
            ? recommendation.recommendedTeamId
            : null;
        const recReason =
          typeof recommendation.reasoning === 'string' ? recommendation.reasoning.trim().slice(0, 600) : '';

        if (recTeamId) {
          const reportDoc = await getDocument('reports', parsed.data.reportId, actor.idToken);
          const status = reportDoc?.status as ReportStatus | undefined;
          if (
            reportDoc &&
            status &&
            ['submitted', 'ai_analyzed', 'awaiting_review', 'assignment_proposed'].includes(status)
          ) {
            const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
            await commitWrites(
              [
                {
                  collection: 'reports',
                  docId: parsed.data.reportId,
                  mode: 'update',
                  fields: {
                    status: 'assignment_proposed',
                    proposedTeamId: recTeamId,
                    proposedTeamReason: recReason,
                  },
                  serverTimestampFields: ['updatedAt'],
                },
                {
                  collection: 'activity_logs',
                  docId: logId,
                  mode: 'create',
                  fields: {
                    id: logId,
                    actorUid: actor.uid,
                    actorName: 'NALVORIQ AI Agent',
                    actorRole: 'ai_agent',
                    action: 'Proposed cleanup team assignment',
                    entityType: 'report',
                    entityId: parsed.data.reportId,
                    details: `Proposed team ${recTeamId} for admin review (${toolTrace.length} tools).`.slice(
                      0,
                      780
                    ),
                  },
                  serverTimestampFields: ['createdAt'],
                },
              ],
              actor.idToken
            );
          }
        }

        res.json({ recommendation, toolTrace });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  // 3. Admin: Approve assignment (executes create_cleanup_task)
  router.post(
    '/approve-assignment',
    requireAuth,
    requireAdmin,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsed = CreateTaskToolSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid assignment data' });
          return;
        }
        const ai = getGeminiClient();
        const result = await executeBackendTool('create_cleanup_task', parsed.data, actor, ai);
        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Assignment failed' });
      }
    }
  );

  // 3b. Admin: Reject AI team recommendation OR reject/dismiss invalid report
  const RejectRecommendationSchema = z.object({
    reportId: z.string().min(1).max(128),
    action: z.enum(['reject_recommendation', 'reject_report']),
    reason: z.string().min(3).max(600),
  });

  router.post(
    '/reject-recommendation',
    requireAuth,
    requireAdmin,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsed = RejectRecommendationSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message || 'Invalid rejection payload',
          });
          return;
        }
        if (!isValidId(parsed.data.reportId)) {
          res.status(400).json({ error: 'Valid reportId is required.' });
          return;
        }

        const { reportId, action, reason } = parsed.data;
        const reportDoc = await getDocument('reports', reportId, actor.idToken);
        if (!reportDoc) {
          res.status(404).json({ error: 'Report not found.' });
          return;
        }

        const currentStatus = (reportDoc.status as ReportStatus) || 'submitted';
        const nextStatus: ReportStatus =
          action === 'reject_report' ? 'rejected' : 'awaiting_review';

        if (!isValidReportStatusTransition(currentStatus, nextStatus, 'admin')) {
          res.status(400).json({
            error: `Cannot transition report from "${currentStatus}" to "${nextStatus}".`,
          });
          return;
        }

        const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const reporterId = typeof reportDoc.reporterId === 'string' ? reportDoc.reporterId : '';

        const writes = [
          {
            collection: 'reports',
            docId: reportId,
            mode: 'update' as const,
            fields:
              action === 'reject_report'
                ? {
                    status: 'rejected',
                    rejectionReason: reason.trim(),
                  }
                : {
                    status: 'awaiting_review',
                    proposedTeamReason: `Admin rejected AI team proposal: ${reason.trim()}`.slice(0, 600),
                  },
            serverTimestampFields: ['updatedAt' as const],
          },
          {
            collection: 'activity_logs',
            docId: logId,
            mode: 'create' as const,
            fields: {
              id: logId,
              actorUid: actor.uid,
              actorName: boundedNonEmpty(actor.name, 'Admin', 100),
              actorRole: 'admin',
              action:
                action === 'reject_report'
                  ? 'Rejected drainage report'
                  : 'Rejected AI team recommendation',
              entityType: 'report',
              entityId: reportId,
              details: boundedNonEmpty(reason, 'Administrator decision recorded.', 780),
            },
            serverTimestampFields: ['createdAt' as const],
          },
        ];

        if (action === 'reject_report' && isValidId(reporterId)) {
          writes.push({
            collection: 'notifications',
            docId: notifId,
            mode: 'create' as const,
            fields: {
              id: notifId,
              recipientUid: reporterId,
              senderUid: actor.uid,
              title: `Report ${reportId} reviewed`.slice(0, 140),
              message: `Administrator marked report ${reportId} as rejected: ${reason.trim()}`.slice(
                0,
                580
              ),
              type: 'review_decision',
              reportId,
              read: false,
            } as never,
            serverTimestampFields: ['createdAt' as const],
          });
        }

        await commitWrites(writes, actor.idToken);
        res.json({ success: true, reportId, status: nextStatus });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  // 4. Cleanup Team / Admin: Submit & verify before-and-after evidence
  const SubmitVerifyEvidenceSchema = z.object({
    taskId: z.string().min(1).max(128),
    beforeImageUrl: z.string().min(1).max(1000),
    beforeImagePublicId: z.string().max(300).optional(),
    afterImageUrl: z.string().min(1).max(1000),
    afterImagePublicId: z.string().max(300).optional(),
    completionNotes: z.string().min(3).max(1500),
  });

  router.post(
    '/verify-evidence',
    requireAuth,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsed = SubmitVerifyEvidenceSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid evidence input' });
          return;
        }
        const {
          taskId,
          beforeImageUrl,
          beforeImagePublicId,
          afterImageUrl,
          afterImagePublicId,
          completionNotes,
        } = parsed.data;
        if (!isValidId(taskId)) {
          res.status(400).json({ error: 'Invalid taskId.' });
          return;
        }

        const taskDoc = await getDocument('cleanup_tasks', taskId, actor.idToken);
        if (!taskDoc) {
          res.status(404).json({ error: 'Cleanup task not found.' });
          return;
        }
        const task = taskDoc as unknown as CleanupTask;
        const isAssignedMember =
          Array.isArray(task.teamMemberUids) && task.teamMemberUids.includes(actor.uid);
        if (actor.role !== 'admin' && !isAssignedMember) {
          res.status(403).json({ error: 'Not authorized to submit evidence for this task.' });
          return;
        }

        const reportDoc = await getDocument('reports', task.reportId, actor.idToken);
        const reporterId = reportDoc ? String(reportDoc.reporterId) : undefined;

        const ai = getGeminiClient();
        const { finalText, toolTrace } = await runToolAgentLoop({
          ai,
          systemInstruction: `You are the NALVORIQ Cleanup Evidence Verification Agent.
Call verify_cleanup_evidence with beforeImageUrl, afterImageUrl, and completionNotes.
Evaluate objectively whether the visible drainage condition improved. Never declare success if evidence is weak, mismatched, blurry, or inconclusive.
Return ONLY valid JSON:
{
  "aiVerificationStatus": "improved" | "uncertain" | "insufficient",
  "aiVerificationSummary": string,
  "aiObservedChanges": string[],
  "aiConcerns": string[],
  "aiConfidence": number
}`,
          userPrompt: `Verify cleanup completion evidence for task "${taskId}" (report "${task.reportId}"):
beforeImageUrl: ${beforeImageUrl}
afterImageUrl: ${afterImageUrl}
completionNotes: ${completionNotes}`,
          allowedTools: ['verify_cleanup_evidence', 'get_report_details'],
          actor,
        });

        const parsedAi = parseJsonFromAgent(finalText);
        const statusVal = (['improved', 'uncertain', 'insufficient'] as const).includes(
          parsedAi.aiVerificationStatus as 'improved' | 'uncertain' | 'insufficient'
        )
          ? (parsedAi.aiVerificationStatus as 'improved' | 'uncertain' | 'insufficient')
          : 'uncertain';

        const evidenceId = `evd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const logId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

        const evidenceDoc: Record<string, unknown> = {
          id: evidenceId,
          taskId: task.id,
          reportId: task.reportId,
          ...(reporterId ? { reporterId } : {}),
          teamId: task.teamId,
          submittedByUid: actor.uid,
          beforeImageUrl,
          ...(beforeImagePublicId ? { beforeImagePublicId: beforeImagePublicId.slice(0, 300) } : {}),
          afterImageUrl,
          ...(afterImagePublicId ? { afterImagePublicId: afterImagePublicId.slice(0, 300) } : {}),
          completionNotes: boundedNonEmpty(completionNotes, 'Cleanup work completed.', 1500),
          aiVerificationStatus: statusVal,
          aiVerificationSummary: boundedNonEmpty(
            parsedAi.aiVerificationSummary,
            'Before and after visual comparison completed.',
            800
          ),
          aiObservedChanges: sanitizeBoundedList(parsedAi.aiObservedChanges, 15),
          aiConcerns: sanitizeBoundedList(parsedAi.aiConcerns, 15),
          aiConfidence:
            typeof parsedAi.aiConfidence === 'number'
              ? Math.max(0, Math.min(1, parsedAi.aiConfidence))
              : 0.65,
          adminDecision: 'pending',
        };

        const writes = [
          {
            collection: 'cleanup_evidence',
            docId: evidenceId,
            mode: 'create' as const,
            fields: evidenceDoc,
            serverTimestampFields: ['createdAt' as const, 'updatedAt' as const],
          },
          {
            collection: 'cleanup_tasks',
            docId: task.id,
            mode: 'update' as const,
            fields: {
              status: 'under_review',
              latestEvidenceId: evidenceId,
              progressNotes: boundedNonEmpty(completionNotes, 'Evidence submitted.', 1000),
            },
            serverTimestampFields: ['updatedAt' as const],
          },
          {
            collection: 'reports',
            docId: task.reportId,
            mode: 'update' as const,
            fields: {
              status: 'under_review',
            },
            serverTimestampFields: ['updatedAt' as const],
          },
          {
            collection: 'activity_logs',
            docId: logId,
            mode: 'create' as const,
            fields: {
              id: logId,
              actorUid: actor.uid,
              actorName: boundedNonEmpty(actor.name, 'Team Member', 100),
              actorRole: actor.role,
              action: 'Submitted & verified cleanup evidence',
              entityType: 'evidence',
              entityId: evidenceId,
              details: `AI evidence check: ${statusVal}. Queued for admin final approval.`.slice(
                0,
                780
              ),
            },
            serverTimestampFields: ['createdAt' as const],
          },
        ];

        if (reporterId && isValidId(reporterId)) {
          const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
          writes.push({
            collection: 'notifications',
            docId: notifId,
            mode: 'create' as const,
            fields: {
              id: notifId,
              recipientUid: reporterId,
              senderUid: actor.uid,
              title: 'Cleanup evidence submitted for review',
              message: `Before-and-after photos were uploaded for report ${task.reportId}. AI assessment: ${statusVal}.`.slice(
                0,
                580
              ),
              type: 'evidence_submitted',
              reportId: task.reportId,
              taskId: task.id,
              read: false,
            } as never,
            serverTimestampFields: ['createdAt' as const],
          });
        }

        await commitWrites(writes, actor.idToken);
        res.status(201).json({ evidence: evidenceDoc, toolTrace });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  // 5. Voice note transcription endpoint
  const TranscribeSchema = z.object({
    audioUrl: z.string().min(1).max(1000),
  });

  router.post(
    '/transcribe-voice',
    requireAuth,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = TranscribeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Valid audioUrl is required.' });
          return;
        }
        const ai = getGeminiClient();
        const audio = await loadMediaAsBase64(parsed.data.audioUrl);
        const resp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: { mimeType: audio.mimeType, data: audio.data } },
              {
                text:
                  'Transcribe this resident voice note reporting an urban drainage or flooding issue. Return only the clean verbatim transcript text without extra commentary.',
              },
            ],
          },
        });
        res.json({ transcript: (resp.text || '').trim() });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  // 6. Report audit timeline synthesis via get_report_details + get_report_history tools
  router.post(
    '/audit-history',
    requireAuth,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsed = ReportIdSchema.safeParse(req.body);
        if (!parsed.success || !isValidId(parsed.data.reportId)) {
          res.status(400).json({ error: 'Valid reportId is required.' });
          return;
        }
        const reportDoc = await getDocument('reports', parsed.data.reportId, actor.idToken);
        if (!reportDoc) {
          res.status(404).json({ error: 'Report not found.' });
          return;
        }
        if (
          actor.role !== 'admin' &&
          actor.role !== 'team_member' &&
          reportDoc.reporterId !== actor.uid
        ) {
          res.status(403).json({
            error: 'Not authorized to run AI timeline audit for this report.',
          });
          return;
        }

        const ai = getGeminiClient();
        const { finalText, toolTrace } = await runToolAgentLoop({
          ai,
          systemInstruction: `You are the NALVORIQ Audit & Accountability Agent.
Call get_report_details and get_report_history for the given reportId.
Summarize ONLY verified database facts from the returned report, task, evidence, and activity log records. Never fabricate timestamps or actions.
Return ONLY valid JSON:
{
  "summary": string,
  "currentStatus": string,
  "eventCount": number,
  "highlights": string[]
}`,
          userPrompt: `Compile a factual operational timeline audit for reportId "${parsed.data.reportId}".`,
          allowedTools: ['get_report_details', 'get_report_history'],
          actor,
        });

        const audit = parseJsonFromAgent(finalText);
        res.json({
          audit: {
            summary: boundedNonEmpty(audit.summary, 'Timeline inspection completed.', 800),
            currentStatus: boundedNonEmpty(audit.currentStatus, String(reportDoc.status || 'submitted'), 60),
            eventCount: typeof audit.eventCount === 'number' ? audit.eventCount : 0,
            highlights: sanitizeBoundedList(audit.highlights, 12, 300),
          },
          toolTrace,
        });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  // 7. Authenticated report status update backed by update_report_status tool
  router.post(
    '/update-status',
    requireAuth,
    express.json({ limit: '1mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.user!;
        const parsed = UpdateReportStatusSchema.safeParse(req.body);
        if (!parsed.success || !isValidId(parsed.data.reportId)) {
          res.status(400).json({ error: 'Valid reportId and status are required.' });
          return;
        }
        const ai = getGeminiClient();
        const result = await executeBackendTool('update_report_status', parsed.data, actor, ai);
        res.json(result);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({ error: normalized.message });
      }
    }
  );

  return router;
}
