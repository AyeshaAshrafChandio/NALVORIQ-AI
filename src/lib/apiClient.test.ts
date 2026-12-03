import assert from 'node:assert/strict';
import test from 'node:test';
import { parseApiBody } from './apiClient.ts';
import { resolveSubmitAction } from '../shared/submissionGuard.ts';
import { apiErrorHandler } from '../../server/apiErrors.ts';

test('parseApiBody parses valid JSON and extracts server error fields', () => {
  const ok = parseApiBody<{ reportId: string }>({
    text: JSON.stringify({ reportId: 'rep_123' }),
    status: 200,
    ok: true,
    contentType: 'application/json',
  });
  assert.equal(ok.reportId, 'rep_123');

  assert.throws(
    () =>
      parseApiBody({
        text: JSON.stringify({ error: 'Gemini permission denied' }),
        status: 424,
        ok: false,
        contentType: 'application/json',
      }),
    /Gemini permission denied/
  );
});

test('parseApiBody converts HTML proxy responses (403/502/503) into clean errors instead of JSON SyntaxError', () => {
  assert.throws(
    () =>
      parseApiBody({
        text: '<html><head><title>403 Forbidden</title></head><body><h1>403 Forbidden</h1></body></html>',
        status: 403,
        ok: false,
        contentType: 'text/html',
      }),
    /HTTP 403/
  );

  assert.throws(
    () =>
      parseApiBody({
        text: '<!doctype html><html><head><title>Starting Server...</title></head></html>',
        status: 503,
        ok: false,
        contentType: 'text/html',
      }),
    /HTTP 503/
  );
});

test('resolveSubmitAction prevents duplicate report creation during in-flight or post-save retries', () => {
  assert.equal(
    resolveSubmitAction({ inFlight: true, savedReportId: null }),
    'ignore_in_flight'
  );
  assert.equal(
    resolveSubmitAction({ inFlight: false, savedReportId: null }),
    'create_new_report'
  );
  assert.equal(
    resolveSubmitAction({ inFlight: false, savedReportId: 'rep_existing123' }),
    'retry_ai_for_existing_report'
  );
});

test('apiErrorHandler always serializes body-parser and runtime errors as JSON', () => {
  let capturedStatus = 0;
  let capturedBody: unknown = null;
  const mockRes = {
    headersSent: false,
    status(code: number) {
      capturedStatus = code;
      return this;
    },
    json(payload: unknown) {
      capturedBody = payload;
      return this;
    },
  };

  apiErrorHandler(
    { type: 'entity.too.large', status: 413, message: 'request entity too large' },
    {} as never,
    mockRes as never,
    () => {}
  );
  assert.equal(capturedStatus, 413);
  assert.match((capturedBody as { error: string }).error, /exceeds the server JSON size limit/i);

  apiErrorHandler(
    { type: 'entity.parse.failed', status: 400, message: 'Unexpected token' },
    {} as never,
    mockRes as never,
    () => {}
  );
  assert.equal(capturedStatus, 400);
  assert.match((capturedBody as { error: string }).error, /Malformed JSON/i);
});
