import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findCandidateDuplicates,
  haversineDistanceKm,
  jaccardTextSimilarity,
  scoreTeamMatch,
} from './geo';
import type { CleanupTeam, DrainReport } from './types';

test('haversineDistanceKm calculates realistic distance between nearby coordinates', () => {
  const d = haversineDistanceKm(24.8607, 67.0011, 24.8617, 67.0021);
  assert.ok(d > 0.1 && d < 0.25, `Expected ~0.15km, got ${d}`);
});

test('jaccardTextSimilarity detects overlapping drainage terms', () => {
  const high = jaccardTextSimilarity(
    'Blocked storm drain overflowing onto main boulevard',
    'Main boulevard storm drain blocked with plastic debris and overflowing'
  );
  const low = jaccardTextSimilarity(
    'Broken manhole cover near school',
    'Water pooling in basement parking garage'
  );
  assert.ok(high > 0.25);
  assert.ok(low < 0.1);
});

test('findCandidateDuplicates returns close matches within radius and window, excluding merged reports', () => {
  const now = new Date('2026-12-03T10:00:00.000Z').toISOString();
  const existing: DrainReport[] = [
    {
      id: 'rep_1',
      reporterId: 'u1',
      reporterName: 'Amina',
      visibility: 'civic_public',
      category: 'Blocked drain',
      description: 'Storm drain clogged with leaves and plastic near bus stop',
      lat: 24.861,
      lng: 67.0015,
      locationSource: 'gps',
      imageUrl: '/api/uploads/sample1.jpg',
      status: 'awaiting_review',
      priority: 'High',
      createdAt: new Date('2026-12-03T08:00:00.000Z').toISOString(),
      updatedAt: now,
    },
    {
      id: 'rep_merged',
      reporterId: 'u2',
      reporterName: 'Bilal',
      visibility: 'civic_public',
      category: 'Blocked drain',
      description: 'Storm drain clogged with leaves',
      lat: 24.861,
      lng: 67.0015,
      locationSource: 'gps',
      imageUrl: '/api/uploads/sample2.jpg',
      status: 'merged_duplicate',
      priority: 'Medium',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rep_far',
      reporterId: 'u3',
      reporterName: 'Sana',
      visibility: 'civic_public',
      category: 'Blocked drain',
      description: 'Storm drain clogged',
      lat: 24.95,
      lng: 67.1,
      locationSource: 'map_pin',
      imageUrl: '/api/uploads/sample3.jpg',
      status: 'submitted',
      priority: 'Low',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const candidates = findCandidateDuplicates(
    {
      category: 'Blocked drain',
      description: 'Drain clogged with plastic near bus stop',
      lat: 24.8608,
      lng: 67.0012,
      createdAt: now,
    },
    existing,
    { radiusKm: 0.5, windowHours: 48 }
  );

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].reportId, 'rep_1');
  assert.ok(candidates[0].distanceMeters < 100);
});

test('scoreTeamMatch ranks verified available nearby teams above distant or offline teams', () => {
  const baseTeam: CleanupTeam = {
    id: 'team_a',
    name: 'South Sector Rapid Drain Crew',
    contactName: 'Tariq',
    contactPhone: '+923001112233',
    serviceArea: 'Saddar',
    serviceLat: 24.861,
    serviceLng: 67.002,
    serviceRadiusKm: 5,
    capabilities: ['Blocked drain', 'Suction pump', 'Desilting'],
    availability: 'available',
    verified: true,
    memberUids: ['m1'],
    createdByUid: 'admin1',
    createdAt: '2026-12-03T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
  };

  const offlineTeam: CleanupTeam = {
    ...baseTeam,
    id: 'team_b',
    name: 'Offline Team',
    availability: 'offline',
    verified: false,
  };

  const report = {
    lat: 24.8607,
    lng: 67.0011,
    category: 'Blocked drain' as const,
    priority: 'High' as const,
  };

  const scoreA = scoreTeamMatch(report, baseTeam);
  const scoreB = scoreTeamMatch(report, offlineTeam);
  assert.ok(scoreA.score > scoreB.score);
  assert.equal(scoreA.withinServiceRadius, true);
});
