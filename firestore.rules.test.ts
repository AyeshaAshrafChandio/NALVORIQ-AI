import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkRuleGuard,
  computePublicCoordinates,
  isValidReportStatusTransition,
} from './src/shared/validation';

test('Dirty Dozen+ security invariants reject adversarial payloads including bootstrap & media spoofing', () => {
  // 1. Self-Admin Escalation on Signup
  assert.equal(
    checkRuleGuard({
      collection: 'users',
      operation: 'create',
      actorUid: 'attacker_1',
      actorIsAdmin: false,
      docId: 'attacker_1',
      payload: { role: 'admin' },
    }).allowed,
    false
  );

  // 2. Role Mutation on Profile Update
  assert.equal(
    checkRuleGuard({
      collection: 'users',
      operation: 'update',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'res_1',
      payload: { role: 'admin' },
      existing: { role: 'resident' },
    }).allowed,
    false
  );

  // 3. PII Scraping
  assert.equal(
    checkRuleGuard({
      collection: 'users',
      operation: 'get',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'victim_2',
    }).allowed,
    false
  );

  // 4. Report Owner Spoofing
  assert.equal(
    checkRuleGuard({
      collection: 'reports',
      operation: 'create',
      actorUid: 'attacker_1',
      actorIsAdmin: false,
      docId: 'rep_1',
      payload: { reporterId: 'victim_2', status: 'submitted' },
    }).allowed,
    false
  );

  // 5. Shadow Field Injection
  assert.equal(
    checkRuleGuard({
      collection: 'reports',
      operation: 'create',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'rep_2',
      payload: { reporterId: 'res_1', status: 'submitted', adminApproved: true },
    }).allowed,
    false
  );

  // 6. ID Poisoning
  assert.equal(
    checkRuleGuard({
      collection: 'reports',
      operation: 'create',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'invalid id with spaces & $>' + 'x'.repeat(200),
      payload: { reporterId: 'res_1', status: 'submitted' },
    }).allowed,
    false
  );

  // 7. State Shortcutting on Report
  assert.equal(
    checkRuleGuard({
      collection: 'reports',
      operation: 'update',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'rep_1',
      payload: { status: 'completed' },
    }).allowed,
    false
  );

  // 8. Rogue Team Creation
  assert.equal(
    checkRuleGuard({
      collection: 'cleanup_teams',
      operation: 'create',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'team_rogue',
      payload: { name: 'Fake Crew' },
    }).allowed,
    false
  );

  // 9. Unauthorized Task Assignment
  assert.equal(
    checkRuleGuard({
      collection: 'cleanup_tasks',
      operation: 'create',
      actorUid: 'res_1',
      actorIsAdmin: false,
      docId: 'task_rogue',
      payload: { reportId: 'rep_1', teamId: 'team_1' },
    }).allowed,
    false
  );

  // 10. Cross-Team Task Tampering
  assert.equal(
    checkRuleGuard({
      collection: 'cleanup_tasks',
      operation: 'update',
      actorUid: 'team_b_member',
      actorIsAdmin: false,
      docId: 'task_a',
      existing: { teamMemberUids: ['team_a_member'] },
      payload: { status: 'in_progress' },
    }).allowed,
    false
  );

  // 11. Evidence Self-Approval
  assert.equal(
    checkRuleGuard({
      collection: 'cleanup_evidence',
      operation: 'create',
      actorUid: 'team_a_member',
      actorIsAdmin: false,
      docId: 'ev_1',
      payload: { adminDecision: 'approved' },
    }).allowed,
    false
  );

  // 12. Audit Log Tampering
  assert.equal(
    checkRuleGuard({
      collection: 'activity_logs',
      operation: 'delete',
      actorUid: 'admin_1',
      actorIsAdmin: true,
      docId: 'log_1',
    }).allowed,
    false
  );

  // 13. Second Admin Bootstrap Replay Blocked
  assert.equal(
    checkRuleGuard({
      collection: 'admins',
      operation: 'create',
      actorUid: 'attacker_2',
      actorIsAdmin: false,
      bootstrapAlreadyClaimed: true,
      docId: 'attacker_2',
    }).allowed,
    false
  );

  // 14. Cross-User Media Asset Deletion Blocked
  assert.equal(
    checkRuleGuard({
      collection: 'media_assets',
      operation: 'delete',
      actorUid: 'attacker_1',
      actorIsAdmin: false,
      docId: 'asset_1',
      existing: { ownerUid: 'victim_1' },
    }).allowed,
    false
  );
});

test('computePublicCoordinates masks exact coordinates when privacy mode is enabled', () => {
  const exact = computePublicCoordinates(24.860734, 67.001123, false);
  assert.equal(exact.publicLat, 24.860734);

  const masked = computePublicCoordinates(24.860734, 67.001123, true);
  assert.notEqual(masked.publicLat, 24.860734);
  assert.ok(Math.abs(masked.publicLat - 24.860734) < 0.002);
});

test('isValidReportStatusTransition enforces strict workflow transitions', () => {
  assert.equal(isValidReportStatusTransition('submitted', 'completed', 'admin'), false);
  assert.equal(isValidReportStatusTransition('under_review', 'completed', 'admin'), true);
  assert.equal(isValidReportStatusTransition('completed', 'awaiting_review', 'admin'), false);
  assert.equal(isValidReportStatusTransition('assigned', 'in_progress', 'team_member'), true);
});
