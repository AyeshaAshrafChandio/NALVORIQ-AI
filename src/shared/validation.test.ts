import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDashboardStats,
  validateCleanupEvidenceInput,
  validateCleanupTeamInput,
  validateDrainReportInput,
} from './validation';
import type { CleanupTeam, DrainReport } from './types';

test('validateDrainReportInput enforces required real location and image', () => {
  const bad = validateDrainReportInput({
    category: 'Blocked drain',
    description: 'hi',
    lat: 200,
    lng: 67,
    locationSource: 'gps',
    imageUrl: '',
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 3);

  const good = validateDrainReportInput({
    category: 'Road flooding',
    description: 'Knee-deep standing water blocking school gate after morning rain.',
    lat: 24.8607,
    lng: 67.0011,
    locationSource: 'map_pin',
    imageUrl: '/api/uploads/photo1.jpg',
  });
  assert.equal(good.valid, true);
});

test('validateCleanupTeamInput and validateCleanupEvidenceInput reject incomplete submissions', () => {
  assert.equal(
    validateCleanupTeamInput({
      name: 'A',
      contactName: 'B',
      contactPhone: '12',
      serviceArea: 'X',
      serviceLat: 24.8,
      serviceLng: 67.0,
      serviceRadiusKm: 0,
      capabilities: [],
      availability: 'available',
    }).valid,
    false
  );

  assert.equal(
    validateCleanupEvidenceInput({
      beforeImageUrl: '/api/uploads/b.jpg',
      afterImageUrl: '/api/uploads/a.jpg',
      completionNotes: 'Cleared silt and plastic bags from grate and verified flow.',
    }).valid,
    true
  );
});

test('computeDashboardStats computes exact metrics from real records', () => {
  const reports: DrainReport[] = [
    {
      id: 'r1',
      reporterId: 'u1',
      reporterName: 'Ali',
      visibility: 'civic_public',
      category: 'Blocked drain',
      description: 'Test drain 1',
      lat: 24.8,
      lng: 67.0,
      locationSource: 'gps',
      imageUrl: '/api/uploads/1.jpg',
      status: 'awaiting_review',
      priority: 'Critical',
      createdAt: '2026-12-03T01:00:00Z',
      updatedAt: '2026-12-03T01:00:00Z',
    },
    {
      id: 'r2',
      reporterId: 'u2',
      reporterName: 'Zara',
      visibility: 'civic_public',
      category: 'Overflowing gutter',
      description: 'Test drain 2',
      lat: 24.81,
      lng: 67.01,
      locationSource: 'map_pin',
      imageUrl: '/api/uploads/2.jpg',
      status: 'completed',
      priority: 'Low',
      createdAt: '2026-12-03T02:00:00Z',
      updatedAt: '2026-12-03T03:00:00Z',
    },
  ];
  const teams: CleanupTeam[] = [
    {
      id: 't1',
      name: 'Team 1',
      contactName: 'Lead',
      contactPhone: '123456',
      serviceArea: 'Zone 1',
      serviceLat: 24.8,
      serviceLng: 67.0,
      serviceRadiusKm: 5,
      capabilities: ['Drainage'],
      availability: 'available',
      verified: true,
      memberUids: ['m1'],
      createdByUid: 'admin',
      createdAt: '2026-12-03T00:00:00Z',
      updatedAt: '2026-12-03T00:00:00Z',
    },
  ];

  const stats = computeDashboardStats({
    reports,
    teams,
    tasks: [{ status: 'in_progress' }, { status: 'completed' }],
  });

  assert.equal(stats.totalReports, 2);
  assert.equal(stats.pendingReports, 1);
  assert.equal(stats.criticalAndHighReports, 1);
  assert.equal(stats.activeTasks, 1);
  assert.equal(stats.completedTasks, 1);
  assert.equal(stats.verifiedTeams, 1);
});
