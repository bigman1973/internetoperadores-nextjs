#!/usr/bin/env node
'use strict';

// This is a scheduler client, not a database writer or an ISP credential store.
// Run with RENTABILIDAD_STAGING_CRON_SECRET supplied by the scheduler environment.
const { randomUUID } = require('node:crypto');
const HOST = 'https://staging.internetoperadores.com';
const ROUTE = '/api/cron/rentabilidad-daily';
const correlationId = randomUUID();
const started = Date.now();
let phase = 'validate';

// Never classify by error.message/stack, including messages that look like codes.
const ERROR_CLASSES = new Set(['Error', 'TypeError', 'SyntaxError', 'RangeError', 'AbortError', 'TimeoutError', 'AggregateError']);
const CAUSE_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'ABORT_ERR', 'ERR_ABORTED',
  'ERR_INVALID_HTTP_TOKEN', 'ERR_INVALID_CHAR', 'ERR_HTTP_INVALID_HEADER_VALUE',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_ABORTED', 'UND_ERR_DESTROYED',
  'UND_ERR_HEADERS_OVERFLOW', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
]);
function field(value, key) {
  try { return value != null && (typeof value === 'object' || typeof value === 'function') ? value[key] : undefined; }
  catch { return undefined; }
}
function classification(error) {
  const name = field(error, 'name');
  const direct = field(error, 'code');
  const nested = field(field(error, 'cause'), 'code');
  return {
    errorClass: typeof name === 'string' && ERROR_CLASSES.has(name) ? name : 'UnknownError',
    causeCode: typeof direct === 'string' && CAUSE_CODES.has(direct) ? direct
      : typeof nested === 'string' && CAUSE_CODES.has(nested) ? nested : null,
  };
}
const failureCodes = new WeakMap();
class ClientFailure extends Error {
  constructor(code) { super(); failureCodes.set(this, code); }
}
function fail(code) { throw new ClientFailure(code); }
function diagnostic(result, code, error) {
  return {
    event: 'rentabilidad_daily', side: 'client', target: 'staging', correlationId,
    phase, durationMs: Math.max(0, Date.now() - started), result, code,
    ...(error === undefined ? { errorClass: null, causeCode: null } : classification(error)),
  };
}
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const month = value => typeof value === 'string' && value.length === 7 && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const version = value => Number.isSafeInteger(value) && value > 0;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

async function main() {
  if (process.env.RENTABILIDAD_SCHEDULER_TARGET !== 'staging') fail('STAGING_TARGET_REQUIRED');
  const secret = process.env.RENTABILIDAD_STAGING_CRON_SECRET;
  if (!secret || secret.length < 16 || /[\r\n]/.test(secret)) fail('CRON_ENV_REQUIRED');
  const endpoint = new URL(ROUTE, HOST);
  if (endpoint.origin !== HOST || endpoint.pathname !== ROUTE) fail('STAGING_ENDPOINT_REQUIRED');

  phase = 'fetch';
  const response = await fetch(endpoint, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${secret}`, Accept: 'application/json',
      'x-rentabilidad-correlation-id': correlationId,
    },
    signal: AbortSignal.timeout(330_000),
  });
  phase = 'headers';
  if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) fail('STAGING_DAILY_REQUEST_FAILED');
  if (response.status !== 200) {
    // The interpolated value is an HTTP integer, never an upstream string.
    fail(`STAGING_DAILY_HTTP_${response.status}`);
  }
  const contentType = response.headers.get('content-type');
  if (typeof contentType !== 'string' || contentType.split(';', 1)[0].trim().toLowerCase() !== 'application/json') fail('STAGING_DAILY_NOT_JSON');

  phase = 'body';
  const text = await response.text();
  if (typeof text !== 'string') fail('STAGING_DAILY_REQUEST_FAILED');
  if (Buffer.byteLength(text) > 64 * 1024) fail('STAGING_DAILY_RESPONSE_TOO_LARGE');
  phase = 'parse';
  const result = JSON.parse(text);
  phase = 'validate';
  // No free-form response field may reach a log, including month and versions.
  if (!record(result) || !month(result.month) || !month(result.currentMonth)
    || !record(result.currentProjection) || !version(result.currentProjection.version)
    || !record(result.projection) || !version(result.projection.version)
    || (result.close != null && (!record(result.close) || !version(result.close.version)))) {
    fail('STAGING_DAILY_RESULT_INCOMPLETE');
  }
  const known = value => ['COMPLETADO', 'PROVISIONAL', 'REVISION', 'PARCIAL', 'BLOQUEADO', 'ERROR'].includes(value) ? value : 'DESCONOCIDO';
  const ispState = known(result.isp?.estado);
  const blocked = !['COMPLETADO', 'PROVISIONAL'].includes(ispState);
  console.log(JSON.stringify({
    ...diagnostic(blocked ? 'blocked' : 'ok', blocked ? 'STAGING_DAILY_SOURCE_BLOCKED' : 'STAGING_DAILY_OK'),
    completedAt: new Date().toISOString(),
    seconds: Math.max(0, Date.now() - started) / 1000,
    month: result.month,
    currentMonth: result.currentMonth,
    ispState,
    rows: count(result.isp?.rows),
    alerts: count(result.alerts),
    previousVersion: result.projection.version,
    currentVersion: result.currentProjection.version,
    closeVersion: result.close?.version ?? null,
    scheduler: 'MANUS_SCHEDULE',
    notifications: 'PANEL_ONLY',
  }));
  // A successful HTTP invocation is not a claim that a blocked ISP feed succeeded.
  if (blocked) process.exitCode = 2;
}

main().catch(error => {
  // Only failures created here carry a trusted code. Arbitrary thrown messages
  // (even uppercase tokens) are always replaced with the generic failure code.
  const code = failureCodes.get(error) || 'STAGING_DAILY_REQUEST_FAILED';
  console.error(JSON.stringify(diagnostic('failed', code, error)));
  process.exitCode = 1;
});
