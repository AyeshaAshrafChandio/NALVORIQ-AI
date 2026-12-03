import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  ActivityLog,
  AdminDecision,
  CleanupEvidence,
  CleanupTask,
  CleanupTeam,
  DrainReport,
  NotificationItem,
  PriorityLevel,
  ReportAnalysis,
  ReportCategory,
  TaskStatus,
  TeamAvailability,
  UserProfile,
  UserRole,
} from '../shared/types';
import { computePublicCoordinates } from '../shared/validation';

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function normalizeTimestamp(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const sec = Number((val as { seconds: number }).seconds);
    return new Date(sec * 1000).toISOString();
  }
  return new Date().toISOString();
}

function mapDoc<T>(id: string, data: DocumentData): T {
  const copy: Record<string, unknown> = { ...data, id };
  if ('createdAt' in copy) copy.createdAt = normalizeTimestamp(copy.createdAt);
  if ('updatedAt' in copy) copy.updatedAt = normalizeTimestamp(copy.updatedAt);
  return copy as T;
}

export async function ensureUserProfile(
  user: User,
  overrideDisplayName?: string
): Promise<UserProfile> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;

  try {
    const snap = await getDoc(userRef);

    let isRegisteredAdmin = false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      isRegisteredAdmin = adminSnap.exists();
    } catch {
      isRegisteredAdmin = false;
    }

    if (snap.exists()) {
      const existing = mapDoc<UserProfile>(snap.id, snap.data());
      if (isRegisteredAdmin && existing.role !== 'admin') {
        await updateDoc(userRef, { role: 'admin', updatedAt: serverTimestamp() });
        return { ...existing, role: 'admin' };
      }
      return existing;
    }

    const role: UserRole = isRegisteredAdmin ? 'admin' : 'resident';

    const displayName =
      (overrideDisplayName || user.displayName || user.email?.split('@')[0] || 'Resident')
        .trim()
        .slice(0, 100);

    const payload = {
      uid: user.uid,
      displayName,
      email: (user.email || 'unknown@example.com').slice(0, 160),
      role,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(userRef, payload);

    const createdSnap = await getDoc(userRef);
    if (createdSnap.exists()) {
      return mapDoc<UserProfile>(createdSnap.id, createdSnap.data());
    }

    return {
      uid: user.uid,
      displayName,
      email: payload.email,
      role,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileDetails(
  uid: string,
  updates: { displayName: string; phone?: string; neighborhood?: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = {
      displayName: updates.displayName.trim().slice(0, 100),
      updatedAt: serverTimestamp(),
    };
    if (updates.phone !== undefined && updates.phone.trim() !== '') {
      clean.phone = updates.phone.trim().slice(0, 30);
    }
    if (updates.neighborhood !== undefined && updates.neighborhood.trim() !== '') {
      clean.neighborhood = updates.neighborhood.trim().slice(0, 120);
    }
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribePublicReports(
  onData: (reports: DrainReport[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'reports'), where('visibility', '==', 'civic_public'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDoc<DrainReport>(d.id, d.data()))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'reports');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function createDrainReportRecord(input: {
  reporterId: string;
  reporterName: string;
  category: ReportCategory;
  description: string;
  lat: number;
  lng: number;
  hideExactLocationPublicly?: boolean;
  addressLabel?: string;
  locationSource: 'gps' | 'map_pin';
  imageUrl: string;
  imagePublicId?: string;
  imageResourceType?: 'image' | 'video' | 'raw';
  voiceNoteUrl?: string;
  voiceNotePublicId?: string;
  voiceNoteResourceType?: 'image' | 'video' | 'raw';
}): Promise<string> {
  const reportId = makeId('rep');
  const notifId = makeId('notif');
  const logId = makeId('log');
  const hideExact = Boolean(input.hideExactLocationPublicly);
  const { publicLat, publicLng } = computePublicCoordinates(input.lat, input.lng, hideExact);

  try {
    const batch = writeBatch(db);
    const reportRef = doc(db, 'reports', reportId);
    const reportFields: Record<string, unknown> = {
      id: reportId,
      reporterId: input.reporterId,
      reporterName: input.reporterName.trim().slice(0, 100),
      visibility: 'civic_public',
      category: input.category,
      description: input.description.trim().slice(0, 2000),
      lat: input.lat,
      lng: input.lng,
      publicLat,
      publicLng,
      hideExactLocationPublicly: hideExact,
      locationSource: input.locationSource,
      imageUrl: input.imageUrl,
      status: 'submitted',
      priority: 'Medium' as PriorityLevel,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.imagePublicId) {
      reportFields.imagePublicId = input.imagePublicId.slice(0, 250);
    }
    if (input.imageResourceType) {
      reportFields.imageResourceType = input.imageResourceType;
    }
    if (input.addressLabel?.trim()) {
      reportFields.addressLabel = input.addressLabel.trim().slice(0, 250);
    }
    if (input.voiceNoteUrl?.trim()) {
      reportFields.voiceNoteUrl = input.voiceNoteUrl.trim().slice(0, 1000);
    }
    if (input.voiceNotePublicId) {
      reportFields.voiceNotePublicId = input.voiceNotePublicId.slice(0, 250);
    }
    if (input.voiceNoteResourceType) {
      reportFields.voiceNoteResourceType = input.voiceNoteResourceType;
    }

    batch.set(reportRef, reportFields);

    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientUid: input.reporterId,
      senderUid: input.reporterId,
      title: `Report ${reportId} submitted`,
      message: `Your ${input.category} report was saved and queued for AI analysis.`,
      type: 'report_submitted',
      reportId,
      read: false,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'activity_logs', logId), {
      id: logId,
      actorUid: input.reporterId,
      actorName: input.reporterName.trim().slice(0, 100),
      actorRole: 'resident',
      action: 'Submitted drainage report',
      entityType: 'report',
      entityId: reportId,
      details: `${input.category} at ${publicLat.toFixed(5)}, ${publicLng.toFixed(5)}`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reports/${reportId}`);
  }
}

export async function updateReportDetailsByResident(
  reportId: string,
  description: string,
  addressLabel?: string
): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      description: description.trim().slice(0, 2000),
      updatedAt: serverTimestamp(),
    };
    if (addressLabel !== undefined && addressLabel.trim() !== '') {
      payload.addressLabel = addressLabel.trim().slice(0, 250);
    }
    await updateDoc(doc(db, 'reports', reportId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function fetchReportAnalysis(analysisId: string): Promise<ReportAnalysis | null> {
  try {
    const snap = await getDoc(doc(db, 'report_analyses', analysisId));
    if (!snap.exists()) return null;
    return mapDoc<ReportAnalysis>(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `report_analyses/${analysisId}`);
  }
}

export async function mergeDuplicateReportByAdmin(params: {
  duplicateReportId: string;
  canonicalReportId: string;
  duplicateReporterId: string;
  adminUid: string;
  adminName: string;
}): Promise<void> {
  const { duplicateReportId, canonicalReportId, duplicateReporterId, adminUid, adminName } = params;
  const logId = makeId('log');
  const notifId = makeId('notif');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'reports', duplicateReportId), {
      status: 'merged_duplicate',
      duplicateOfId: canonicalReportId,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activity_logs', logId), {
      id: logId,
      actorUid: adminUid,
      actorName: adminName,
      actorRole: 'admin',
      action: 'Merged duplicate report',
      entityType: 'report',
      entityId: duplicateReportId,
      details: `Confirmed ${duplicateReportId} as duplicate of ${canonicalReportId}.`,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientUid: duplicateReporterId,
      senderUid: adminUid,
      title: `Report ${duplicateReportId} linked to existing incident`,
      message: `An administrator linked your report to active incident ${canonicalReportId} for unified cleanup dispatch.`,
      type: 'review_decision',
      reportId: canonicalReportId,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reports/${duplicateReportId}`);
  }
}

export function subscribeNotifications(
  uid: string,
  onData: (items: NotificationItem[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'notifications'), where('recipientUid', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDoc<NotificationItem>(d.id, d.data()))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function markNotificationAsRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export function subscribeCleanupTeams(
  isAdmin: boolean,
  uid: string,
  onData: (teams: CleanupTeam[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = isAdmin
    ? query(collection(db, 'cleanup_teams'))
    : query(collection(db, 'cleanup_teams'), where('memberUids', 'array-contains', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDoc<CleanupTeam>(d.id, d.data()))
        .sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'cleanup_teams');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function createCleanupTeamRecord(
  input: {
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
  },
  adminUser: { uid: string; name: string }
): Promise<string> {
  const teamId = makeId('team');
  const logId = makeId('log');
  try {
    const batch = writeBatch(db);
    const fields: Record<string, unknown> = {
      id: teamId,
      name: input.name.trim().slice(0, 120),
      contactName: input.contactName.trim().slice(0, 100),
      contactPhone: input.contactPhone.trim().slice(0, 30),
      serviceArea: input.serviceArea.trim().slice(0, 160),
      serviceLat: input.serviceLat,
      serviceLng: input.serviceLng,
      serviceRadiusKm: input.serviceRadiusKm,
      capabilities: input.capabilities.slice(0, 15),
      availability: input.availability,
      verified: input.verified,
      memberUids: input.memberUids.slice(0, 25),
      createdByUid: adminUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.contactEmail?.trim()) {
      fields.contactEmail = input.contactEmail.trim().slice(0, 160);
    }

    batch.set(doc(db, 'cleanup_teams', teamId), fields);
    batch.set(doc(db, 'activity_logs', logId), {
      id: logId,
      actorUid: adminUser.uid,
      actorName: adminUser.name,
      actorRole: 'admin',
      action: 'Registered cleanup team',
      entityType: 'team',
      entityId: teamId,
      details: `Registered team "${input.name}" covering ${input.serviceArea} (${input.verified ? 'Verified' : 'Pending verification'}).`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return teamId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `cleanup_teams/${teamId}`);
  }
}

export async function updateTeamByAdminOrMember(
  teamId: string,
  updates: Partial<Pick<CleanupTeam, 'availability' | 'verified' | 'memberUids'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'cleanup_teams', teamId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cleanup_teams/${teamId}`);
  }
}

export function subscribeCleanupTasks(
  isAdmin: boolean,
  uid: string,
  onData: (tasks: CleanupTask[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = isAdmin
    ? query(collection(db, 'cleanup_tasks'))
    : query(collection(db, 'cleanup_tasks'), where('teamMemberUids', 'array-contains', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDoc<CleanupTask>(d.id, d.data()))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'cleanup_tasks');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function updateCleanupTaskProgress(params: {
  task: CleanupTask;
  reportReporterId: string;
  newStatus: TaskStatus;
  rejectionReason?: string;
  progressNotes?: string;
  actor: { uid: string; name: string; role: UserRole };
}): Promise<void> {
  const { task, reportReporterId, newStatus, rejectionReason, progressNotes, actor } = params;
  const logId = makeId('log');
  const notifId = makeId('notif');

  try {
    const batch = writeBatch(db);
    const taskUpdate: Record<string, unknown> = {
      status: newStatus,
      updatedAt: serverTimestamp(),
    };
    if (rejectionReason !== undefined) {
      taskUpdate.rejectionReason = rejectionReason.trim().slice(0, 500);
    }
    if (progressNotes !== undefined) {
      taskUpdate.progressNotes = progressNotes.trim().slice(0, 1000);
    }
    batch.update(doc(db, 'cleanup_tasks', task.id), taskUpdate);

    // Sync report status accordingly (report is already 'assigned' when task is 'accepted')
    if (newStatus === 'rejected' || newStatus === 'in_progress') {
      const mappedReportStatus = newStatus === 'rejected' ? 'awaiting_review' : 'in_progress';
      batch.update(doc(db, 'reports', task.reportId), {
        status: mappedReportStatus,
        updatedAt: serverTimestamp(),
      });
    }

    const detailText =
      (rejectionReason ||
        progressNotes ||
        `Team ${task.teamName} updated task ${task.id} to ${newStatus}.`)
        .trim()
        .slice(0, 780) || `Task ${task.id} marked ${newStatus}.`;

    batch.set(doc(db, 'activity_logs', logId), {
      id: logId,
      actorUid: actor.uid,
      actorName: actor.name.trim().slice(0, 100) || 'Team Member',
      actorRole: actor.role,
      action: `Task marked ${newStatus}`,
      entityType: 'task',
      entityId: task.id,
      details: detailText,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientUid: reportReporterId,
      senderUid: actor.uid,
      title: `Cleanup update: ${newStatus.replace('_', ' ')}`.slice(0, 140),
      message: `Team "${task.teamName}" updated task for report ${task.reportId} to ${newStatus.replace('_', ' ')}.`.slice(0, 580),
      type: 'task_update',
      reportId: task.reportId,
      taskId: task.id,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cleanup_tasks/${task.id}`);
  }
}

export function subscribeCleanupEvidence(
  isAdmin: boolean,
  uid: string,
  role: UserRole,
  onData: (items: CleanupEvidence[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = isAdmin
    ? query(collection(db, 'cleanup_evidence'))
    : role === 'team_member'
    ? query(collection(db, 'cleanup_evidence'), where('submittedByUid', '==', uid))
    : query(collection(db, 'cleanup_evidence'), where('reporterId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDoc<CleanupEvidence>(d.id, d.data()))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'cleanup_evidence');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function decideCleanupEvidenceByAdmin(params: {
  evidence: CleanupEvidence;
  decision: AdminDecision;
  notes: string;
  admin: { uid: string; name: string };
}): Promise<void> {
  const { evidence, decision, notes, admin } = params;
  const logId = makeId('log');
  const notifTeamId = makeId('notif');
  const notifResidentId = makeId('notif');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'cleanup_evidence', evidence.id), {
      adminDecision: decision,
      adminDecisionNotes: notes.trim().slice(0, 600),
      reviewedByUid: admin.uid,
      updatedAt: serverTimestamp(),
    });

    const nextTaskStatus = decision === 'approved' ? 'completed' : 'in_progress';
    const nextReportStatus = decision === 'approved' ? 'completed' : 'in_progress';

    batch.update(doc(db, 'cleanup_tasks', evidence.taskId), {
      status: nextTaskStatus,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'reports', evidence.reportId), {
      status: nextReportStatus,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'activity_logs', logId), {
      id: logId,
      actorUid: admin.uid,
      actorName: admin.name.trim().slice(0, 100) || 'Admin',
      actorRole: 'admin',
      action: `Evidence ${decision}`,
      entityType: 'evidence',
      entityId: evidence.id,
      details:
        (notes.trim() || `Administrator ${decision} completion evidence for ${evidence.reportId}.`).slice(
          0,
          780
        ),
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'notifications', notifTeamId), {
      id: notifTeamId,
      recipientUid: evidence.submittedByUid,
      senderUid: admin.uid,
      title: `Evidence ${decision} by Administrator`,
      message: `Your submission for task ${evidence.taskId} was ${decision}. ${notes}`.slice(0, 580),
      type: 'review_decision',
      reportId: evidence.reportId,
      taskId: evidence.taskId,
      read: false,
      createdAt: serverTimestamp(),
    });

    if (evidence.reporterId) {
      batch.set(doc(db, 'notifications', notifResidentId), {
        id: notifResidentId,
        recipientUid: evidence.reporterId,
        senderUid: admin.uid,
        title:
          decision === 'approved'
            ? `Drainage issue ${evidence.reportId} resolved`
            : `Cleanup follow-up requested for ${evidence.reportId}`,
        message: (
          decision === 'approved'
            ? 'Before-and-after verification has been approved and cleanup is complete.'
            : `Administrator requested additional cleanup work: ${notes}`
        ).slice(0, 580),
        type: 'review_decision',
        reportId: evidence.reportId,
        taskId: evidence.taskId,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cleanup_evidence/${evidence.id}`);
  }
}

export function subscribeActivityLogs(
  isAdmin: boolean,
  uid: string,
  onData: (logs: ActivityLog[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = isAdmin
    ? query(collection(db, 'activity_logs'))
    : query(collection(db, 'activity_logs'), where('actorUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDoc<ActivityLog>(d.id, d.data()))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'activity_logs');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export async function listAllUsersForAdmin(): Promise<UserProfile[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs
      .map((d) => mapDoc<UserProfile>(d.id, d.data()))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function assignUserRoleByAdmin(params: {
  targetUser: UserProfile;
  newRole: UserRole;
  teamId?: string;
  admin: { uid: string; name: string };
}): Promise<void> {
  const { targetUser, newRole, teamId, admin } = params;
  const logId = makeId('log');
  try {
    const batch = writeBatch(db);
    const updateFields: Record<string, unknown> = {
      role: newRole,
      updatedAt: serverTimestamp(),
    };
    if (newRole === 'team_member' && teamId) {
      updateFields.teamId = teamId;
    } else if (targetUser.teamId) {
      updateFields.teamId = deleteField();
    }
    batch.update(doc(db, 'users', targetUser.uid), updateFields);

    if (newRole === 'admin') {
      batch.set(doc(db, 'admins', targetUser.uid), {
        uid: targetUser.uid,
        email: targetUser.email,
        grantedByUid: admin.uid,
        createdAt: serverTimestamp(),
      });
    }

    if (targetUser.teamId && (newRole !== 'team_member' || (teamId && teamId !== targetUser.teamId))) {
      const oldTeamSnap = await getDoc(doc(db, 'cleanup_teams', targetUser.teamId));
      if (oldTeamSnap.exists()) {
        const oldMembers = (oldTeamSnap.data().memberUids as string[]) || [];
        if (oldMembers.includes(targetUser.uid)) {
          batch.update(doc(db, 'cleanup_teams', targetUser.teamId), {
            memberUids: oldMembers.filter((uid) => uid !== targetUser.uid),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    if (newRole === 'team_member' && teamId) {
      const teamSnap = await getDoc(doc(db, 'cleanup_teams', teamId));
      if (teamSnap.exists()) {
        const currentMembers = (teamSnap.data().memberUids as string[]) || [];
        if (!currentMembers.includes(targetUser.uid)) {
          batch.update(doc(db, 'cleanup_teams', teamId), {
            memberUids: [...currentMembers, targetUser.uid].slice(0, 25),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    batch.set(doc(db, 'activity_logs', logId), {
      id: logId,
      actorUid: admin.uid,
      actorName: admin.name.trim().slice(0, 100) || 'Admin',
      actorRole: 'admin',
      action: `Updated user role to ${newRole}`,
      entityType: 'user',
      entityId: targetUser.uid,
      details: `Set ${targetUser.email} role to ${newRole}${teamId ? ` (Team ${teamId})` : ''}.`.slice(0, 780),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}
