# NALVORIQ AI Security Specification (Phase 0)

## 1. Data Invariants
1. **No Self-Assigned Privileges**: A newly created `users/{userId}` document by a non-admin MUST have `role == 'resident'` and cannot include `teamId` or admin elevation.
2. **PII Isolation**: User documents containing `email` and `phone` are readable only by the document owner (`uid == request.auth.uid`) or a verified administrator.
3. **Referential Integrity**: A `report_analyses` document cannot be created unless its referenced `reportId` exists in `/reports/`. A `cleanup_tasks` document cannot be created unless both `reportId` and `teamId` exist. A `cleanup_evidence` document cannot be created unless `taskId` exists.
4. **Admin-Only Task & Team Authority**: Only verified administrators can register or verify `cleanup_teams`, create `cleanup_tasks`, merge duplicate reports, or mark `cleanup_evidence` as `approved`.
5. **Terminal State Locking**: Once a `reports/{reportId}` or `cleanup_tasks/{taskId}` reaches `completed` (or `merged_duplicate`), non-administrators cannot mutate it.
6. **Temporal Integrity & Anti-Update-Gap**: All `createdAt` and `updatedAt` fields must equal `request.time` on creation/update; `createdAt` and owner/creator UIDs are immutable after creation; updates use `affectedKeys().hasOnly(...)` per action.
7. **Immutable Audit Trail**: `activity_logs` cannot be updated or deleted by any client.

8. **One-Time Admin Bootstrap Lock**: `/system/admin_bootstrap` can only be created once (`!exists` and `!existsAfter` bypass blocked); subsequent bootstrap attempts are permanently rejected by Firestore Rules.
9. **Media Asset Ownership & Access Isolation**: `/media_assets/{assetId}` metadata and Cloudinary deletion rights are strictly isolated to the uploading owner (`ownerUid == request.auth.uid`) or verified administrators.

## 2. The "Dirty Dozen+" Adversarial Payloads
1. **Self-Admin Escalation on Signup**: `create /users/attacker` with `{ role: 'admin', ... }` without atomic `/system/admin_bootstrap` lock -> DENIED.
2. **Role Mutation on Profile Update**: `update /users/resident1` changing `{ role: 'admin' }` -> DENIED.
3. **PII Scraping**: `get /users/otherUser` or `list /users` as a resident -> DENIED.
4. **Report Owner Spoofing**: `create /reports/r1` with `{ reporterId: 'victim_uid' }` while signed in as `attacker_uid` -> DENIED.
5. **Shadow / Ghost Field Injection**: `create /reports/r1` with extra `{ adminApproved: true }` -> DENIED by `keys().hasOnly(...)`.
6. **ID Poisoning**: `create /reports/<200-char-invalid-id!@#>` -> DENIED by `isValidId()`.
7. **State Shortcutting on Report**: Resident updates `/reports/r1` directly to `{ status: 'completed' }` -> DENIED (even admins must reference an `assignedTaskId` with `latestEvidenceId` to mark `completed`).
8. **Rogue Team Creation**: Resident creates `/cleanup_teams/t1` -> DENIED (admin-only).
9. **Unauthorized Task Assignment**: Resident creates `/cleanup_tasks/task1` -> DENIED (admin-only).
10. **Cross-Team Task Tampering**: Team B member updates Team A's `/cleanup_tasks/taskA` -> DENIED.
11. **Evidence Self-Approval**: Cleanup team member creates/updates `/cleanup_evidence/e1` with `{ adminDecision: 'approved' }` -> DENIED.
12. **Audit Log Tampering**: User deletes or edits `/activity_logs/log1` -> DENIED.
13. **Second-User Admin Bootstrap Replay**: After `/system/admin_bootstrap` exists, another user tries to create `/admins/attacker` or overwrite `/system/admin_bootstrap` -> DENIED.
14. **Cross-User Media Asset Spoofing/Deletion**: User attempts to create `/media_assets/m1` with `ownerUid: 'victim'` or delete another user's `/media_assets/m2` -> DENIED.

