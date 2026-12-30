// @ts-nocheck -- Native Bun entry point is intentionally plain JavaScript without runtime dependencies.
'use strict';

// Bun entry point; intentionally plain JavaScript and dependency-free.
// This isolated runner never schedules itself, retries, follows redirects,
// selects recipients, accesses a database, or changes a deduplication record.
const PROJECT_ID = 'f752149b-1951-4fca-9c88-2a3e48f7a58f';
const ENVIRONMENT_NAME = 'staging-m18';
const SERVICE_NAME = 'm18-soporte-remoto-staging';
const LIVE_URL = 'https://staging.internetoperadores.com/api/cron/soporte-remoto-check';
const TEST_URL = 'https://staging.internetoperadores.com/api/cron/soporte-remoto-test';
const TEST_SCENARIO = 'STAGE1_FIXED_404';
const DEADLINE_MS = 75_000;
const MAX_JSON_BYTES = 32_768;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function configuredMode(env) {
  return env.M18_MODE === undefined ? 'LIVE' : env.M18_MODE;
}

function assertConfiguration(env, mode) {
  if (env.RAILWAY_PROJECT_ID !== PROJECT_ID
      || env.RAILWAY_ENVIRONMENT_NAME !== ENVIRONMENT_NAME
      || env.RAILWAY_SERVICE_NAME !== SERVICE_NAME
      || (mode !== 'LIVE' && mode !== 'TEST')) {
    throw new Error('CONFIGURATION');
  }
  const secret = env.M18_CRON_SECRET;
  if (typeof secret !== 'string' || secret.length < 16 || /[\r\n]/.test(secret)) {
    throw new Error('CONFIGURATION');
  }
  return secret;
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const value = new Date(day + 'T00:00:00.000Z');
  return Number.isFinite(value.getTime())
    && value.toISOString().slice(0, 10) === day;
}

function validUuidV4(value) {
  // Exact length also rejects a trailing newline before the regex end anchor.
  return typeof value === 'string' && value.length === 36 && UUID_V4.test(value);
}

function validIdentifiers(result, mode) {
  if (!validDay(result.day)) return false;
  if (mode === 'TEST') {
    return validUuidV4(result.runId)
      && result.checkId === `m18-check-staging-test-${result.day}-${result.runId}`;
  }
  // LIVE has an independent UUIDv4 checkId, not a date-bound ID or a runId.
  return validUuidV4(result.checkId) && !Object.hasOwn(result, 'runId');
}

function validateResult(result, mode) {
  if (result === null || typeof result !== 'object' || Array.isArray(result)
      || !validIdentifiers(result, mode) || typeof result.ok !== 'boolean'
      || typeof result.mailStatus !== 'string'
      || (Object.hasOwn(result, 'errorCode') && result.errorCode != null)) {
    throw new Error('RESULT_CONTRACT');
  }
  if (mode === 'TEST') {
    if (result.mode !== 'TEST' || result.scenario !== TEST_SCENARIO
        || result.ok !== false || result.scenarioPassed !== true
        || !['SENT', 'DEDUPLICATED', 'UNCERTAIN', 'FAILED'].includes(result.mailStatus)) {
      throw new Error('RESULT_CONTRACT');
    }
    return 0;
  }
  if (Object.hasOwn(result, 'mode') && result.mode !== 'LIVE') {
    throw new Error('RESULT_CONTRACT');
  }
  if (result.ok === true) {
    if (result.mailStatus !== 'NOT_NEEDED') throw new Error('RESULT_CONTRACT');
    return 0;
  }
  if (!['SENT', 'DEDUPLICATED', 'UNCERTAIN', 'FAILED'].includes(result.mailStatus)) {
    throw new Error('RESULT_CONTRACT');
  }
  // A real failure detected by LIVE remains red even if a mail was accepted.
  return 2;
}

async function readBoundedJson(response) {
  const contentType = response.headers.get('content-type');
  if (typeof contentType !== 'string' || /[\r\n]/.test(contentType)
      || contentType.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new Error('CONTENT_TYPE');
  }
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) throw new Error('BODY_SIZE');
    const size = Number(declaredLength);
    if (!Number.isSafeInteger(size) || size > MAX_JSON_BYTES) throw new Error('BODY_SIZE');
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new Error('BODY_UNAVAILABLE');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!(chunk.value instanceof Uint8Array)) throw new Error('BODY_TYPE');
      bytes += chunk.value.byteLength;
      if (bytes > MAX_JSON_BYTES) throw new Error('BODY_SIZE');
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } finally {
    // Do not await a remote stream's cancellation: it must not extend 75s.
    try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
    try { reader.releaseLock(); } catch {}
  }
}

function cancelResponse(response) {
  try {
    if (response && response.body && typeof response.body.cancel === 'function') {
      Promise.resolve(response.body.cancel()).catch(() => {});
    }
  } catch {}
}

async function main() {
  const env = process.env;
  const mode = configuredMode(env);
  const summary = {
    invocation: 'RAILWAY_FUNCTION',
    environment: 'Stage',
    mode: mode === 'LIVE' || mode === 'TEST' ? mode : null,
    httpStatus: null,
    ok: null,
    checkId: null,
    day: null,
    runId: null,
    scenario: null,
    scenarioPassed: null,
    mailStatus: null,
    mailAccepted: null,
    delivered: null,
  };
  let deadline;
  let response;
  let exitCode = 1;
  const controller = new AbortController();
  try {
    const secret = assertConfiguration(env, mode);
    const expired = new Promise((_, reject) => {
      deadline = setTimeout(() => {
        controller.abort();
        reject(new Error('DEADLINE'));
      }, DEADLINE_MS);
    });
    const operation = (async () => {
      const headers = { Authorization: 'Bearer ' + secret, Accept: 'application/json' };
      if (mode === 'TEST') headers['Content-Length'] = '0';
      response = await fetch(mode === 'TEST' ? TEST_URL : LIVE_URL, {
        method: mode === 'TEST' ? 'POST' : 'GET',
        headers,
        // Omit body entirely: body: '' can introduce an automatic Content-Type.
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        cancelResponse(response);
        throw new Error('DEADLINE');
      }
      if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599) {
        summary.httpStatus = response.status;
      }
      if (response.status !== 200 || response.redirected === true) {
        throw new Error('HTTP');
      }
      const result = await readBoundedJson(response);
      const code = validateResult(result, mode);
      return { result, code };
    })();
    const { result, code } = await Promise.race([operation, expired]);
    summary.ok = result.ok;
    summary.checkId = result.checkId;
    summary.day = result.day;
    summary.runId = mode === 'TEST' ? result.runId : null;
    summary.mailStatus = result.mailStatus;
    if (mode === 'TEST') {
      summary.scenario = TEST_SCENARIO;
      summary.scenarioPassed = true;
    }
    // Only SENT means provider acceptance; no status proves delivery.
    summary.mailAccepted = result.mailStatus === 'SENT';
    exitCode = code;
  } catch {
    // Never emit remote bodies, raw errors, headers, secrets, recipients or URLs.
    exitCode = 1;
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
    controller.abort();
    cancelResponse(response);
  }
  process.exitCode = exitCode;
  console.log(JSON.stringify(summary));
}

main().catch(() => {
  // Last-resort failure is private and never prints the thrown object.
  process.exitCode = 1;
});
