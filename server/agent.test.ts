import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOOL_DECLARATIONS,
  boundedNonEmpty,
  normalizeGeminiError,
  sanitizeBoundedList,
} from './agent.ts';

test('TOOL_DECLARATIONS exposes all 11 NALVORIQ AI backend tools with matching names', () => {
  const expectedTools = [
    'analyze_drain_image',
    'extract_report_details',
    'find_duplicate_reports',
    'assess_urgency',
    'get_report_details',
    'get_available_teams',
    'recommend_team_assignment',
    'create_cleanup_task',
    'verify_cleanup_evidence',
    'update_report_status',
    'get_report_history',
  ];

  assert.equal(Object.keys(TOOL_DECLARATIONS).length, expectedTools.length);
  for (const name of expectedTools) {
    assert.ok(TOOL_DECLARATIONS[name], `Missing tool declaration: ${name}`);
    assert.equal(TOOL_DECLARATIONS[name].name, name);
  }
});

test('sanitizeBoundedList and boundedNonEmpty enforce Firestore rules string boundaries', () => {
  const longItem = 'x'.repeat(800);
  const cleaned = sanitizeBoundedList(['  ok  ', '', '   ', longItem], 2, 450);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0], 'ok');
  assert.equal(cleaned[1].length, 450);

  assert.equal(boundedNonEmpty('   ', 'Fallback summary', 100), 'Fallback summary');
  assert.equal(boundedNonEmpty('  Valid  ', 'Fallback', 100), 'Valid');
});

test('normalizeGeminiError respects @google/genai ApiError.status and statusCode', () => {
  const rateLimitErr = Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
  const normalized429 = normalizeGeminiError(rateLimitErr);
  assert.equal(normalized429.status, 429);
  assert.match(normalized429.message, /free-tier rate limit/i);

  const authErr = Object.assign(new Error('Forbidden'), { statusCode: 403 });
  assert.equal(normalizeGeminiError(authErr).status, 403);

  const gemini403 = Object.assign(
    new Error(
      JSON.stringify({
        error: {
          code: 403,
          message: 'The Gemini API free tier is not available for this project.',
          status: 'PERMISSION_DENIED',
        },
      })
    ),
    { status: 403 }
  );
  const normalizedGemini403 = normalizeGeminiError(gemini403);
  assert.equal(normalizedGemini403.status, 424);
  assert.match(normalizedGemini403.message, /free tier is not available/i);
  assert.match(normalizedGemini403.message, /Settings > Secrets/i);
});

