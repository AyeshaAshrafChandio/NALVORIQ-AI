import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCloudinarySignature } from './cloudinary.ts';
import {
  matchesAudioMagicBytes,
  matchesImageMagicBytes,
  validateCloudinaryMediaUrl,
} from './uploads.ts';

test('buildCloudinarySignature computes deterministic Cloudinary SHA-1 signature', () => {
  const sig = buildCloudinarySignature(
    { timestamp: 1700000000, folder: 'naliwatch/reports/u1', public_id: 'ast_123' },
    'test_secret_xyz'
  );
  // Parameters sorted alphabetically: folder, public_id, timestamp
  assert.equal(sig.length, 40);
  const sigReordered = buildCloudinarySignature(
    { public_id: 'ast_123', timestamp: 1700000000, folder: 'naliwatch/reports/u1' },
    'test_secret_xyz'
  );
  assert.equal(sig, sigReordered);
});

test('magic-byte validators reject spoofed executables or mismatched MIME headers', () => {
  const fakeScript = Buffer.from('#!/bin/sh\necho pwned\n', 'utf8');
  assert.equal(matchesImageMagicBytes(fakeScript, 'image/jpeg'), false);
  assert.equal(matchesImageMagicBytes(fakeScript, 'image/png'), false);
  assert.equal(matchesAudioMagicBytes(fakeScript, 'audio/webm'), false);

  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(matchesImageMagicBytes(validPng, 'image/png'), true);
  assert.equal(matchesImageMagicBytes(validPng, 'image/jpeg'), false);
});

test('validateCloudinaryMediaUrl allows res.cloudinary.com HTTPS and blocks SSRF/local/Firebase Storage URLs', () => {
  const ok = validateCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/image/upload/v123/naliwatch/reports/u1/ast_1.jpg'
  );
  assert.equal(ok.hostname, 'res.cloudinary.com');

  assert.throws(() => validateCloudinaryMediaUrl('/api/uploads/img_123.jpg'));
  assert.throws(() => validateCloudinaryMediaUrl('http://res.cloudinary.com/demo/image/upload/a.jpg'));
  assert.throws(() => validateCloudinaryMediaUrl('https://169.254.169.254/latest/meta-data'));
  assert.throws(() =>
    validateCloudinaryMediaUrl('https://firebasestorage.googleapis.com/v0/b/app/o/x.jpg')
  );
});
