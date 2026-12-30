// @ts-nocheck -- VM doubles adapted from the dependency-free native JavaScript runner tests.
import test from 'node:test'
'use strict';

// Local VM doubles only. No real fetch, endpoint, environment secret, import of
// the application repository, database, browser, or deployment is used here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TextDecoder, TextEncoder } = require('node:util');
const source = fs.readFileSync(path.join(__dirname, '../scripts/run-soporte-remoto-staging-railway.ts'), 'utf8');
const day = '2026-12-28';
const liveCheckId = '9ae728e0-5412-46cf-9fc8-553f1856efa5';
const testRunId = '53a5f88e-5145-4425-88e7-dcaf980fbdad';
const testCheckId = `m18-check-staging-test-${day}-${testRunId}`;
const alternateUuid = '00000000-0000-4000-a000-000000000000';
const baseEnv = Object.freeze({
  RAILWAY_PROJECT_ID: 'f752149b-1951-4fca-9c88-2a3e48f7a58f',
  RAILWAY_ENVIRONMENT_NAME: 'staging-m18',
  RAILWAY_SERVICE_NAME: 'm18-soporte-remoto-staging',
  M18_CRON_SECRET: 'LOCAL_ONLY_FAKE_SECRET_123456789',
});
const permittedKeys = [
  'invocation', 'environment', 'mode', 'httpStatus', 'ok', 'checkId', 'day',
  'runId', 'scenario', 'scenarioPassed', 'mailStatus', 'mailAccepted', 'delivered',
];

function payload(mode = 'LIVE', changes = {}) {
  return {
    ...(mode === 'TEST' ? {
      mode: 'TEST', scenario: 'STAGE1_FIXED_404', scenarioPassed: true,
      checkId: testCheckId, runId: testRunId,
    } : { checkId: liveCheckId }),
    day,
    ok: mode === 'LIVE', mailStatus: mode === 'LIVE' ? 'NOT_NEEDED' : 'SENT',
    ...changes,
  };
}

function response(body, options = {}) {
  const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(body);
  const chunks = options.chunks || [bytes];
  let reads = 0;
  let cancellations = 0;
  const reader = {
    async read() {
      if (options.readError) throw new Error('PRIVATE_READER_ERROR');
      if (options.hang) return new Promise(() => {});
      const value = chunks[reads++];
      return value === undefined ? { done: true } : { done: false, value };
    },
    async cancel() { cancellations++; },
    releaseLock() {},
  };
  return {
    status: options.status === undefined ? 200 : options.status,
    redirected: options.redirected || false,
    headers: {
      get(name) {
        if (name.toLowerCase() === 'content-length') return options.length ?? null;
        if (name.toLowerCase() === 'content-type') {
          return Object.hasOwn(options, 'contentType') ? options.contentType : 'application/json';
        }
        return null;
      },
    },
    body: options.noBody ? null : options.noReader ? {} : {
      getReader() { return reader; }, async cancel() { cancellations++; },
    },
    get reads() { return reads; },
    get cancellations() { return cancellations; },
  };
}

async function run(envChanges = {}, result = payload(), options = {}) {
  const env = { ...baseEnv, ...envChanges };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  const logs = [];
  const calls = [];
  const timers = new Map();
  const controllerSignals = [];
  let timerId = 0;
  const stubResponse = response(options.raw === undefined ? JSON.stringify(result) : options.raw, options);
  const fakeProcess = { env, exitCode: undefined };
  const context = vm.createContext({
    process: fakeProcess,
    console: { log(value) { logs.push(value); } },
    TextDecoder, Uint8Array,
    AbortController: class extends AbortController {
      constructor() { super(); controllerSignals.push(this.signal); }
    },
    setTimeout(fn, ms) {
      assert.equal(ms, 75000, 'single total 75-second deadline');
      const id = ++timerId;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    async fetch(url, request) {
      calls.push({ url, request });
      if (options.fetchError) throw new Error('PRIVATE_FETCH_ERROR ' + env.M18_CRON_SECRET);
      if (options.fetchHang) return new Promise(() => {});
      return stubResponse;
    },
  });
  const completion = vm.runInContext(source, context, { timeout: 1000, filename: 'soporte-remoto.ts' });
  if (options.expire) {
    await Promise.resolve();
    for (const callback of timers.values()) callback();
  }
  await completion;
  assert.equal(logs.length, 1, 'one sanitized summary');
  assert.equal(timers.size, 0, 'no open scheduler/deadline timer');
  assert.ok(timerId <= 1, 'no retries or extra timers');
  assert.equal(timerId, calls.length, 'invalid configuration creates no deadline or network call');
  assert.ok(calls.length <= 1, 'no redirects or retries');
  assert.equal(controllerSignals.length, 1);
  assert.equal(controllerSignals[0].aborted, true, 'always abort on completion');
  const summary = JSON.parse(logs[0]);
  assert.deepEqual(Object.keys(summary), permittedKeys);
  assert.equal(summary.invocation, 'RAILWAY_FUNCTION');
  assert.equal(summary.environment, 'Stage');
  assert.equal(summary.delivered, null, 'delivery always unknown');
  assert.ok(!logs[0].includes(baseEnv.M18_CRON_SECRET));
  assert.ok(!logs[0].includes('PRIVATE_'));
  assert.ok(!logs[0].includes('https://'));
  for (const { request } of calls) {
    assert.equal(Object.hasOwn(request, 'body'), false, 'body property must be completely absent');
    assert.equal(request.headers.Accept, 'application/json');
    assert.equal(request.headers.Authorization, 'Bearer ' + env.M18_CRON_SECRET);
    assert.equal(Object.keys(request.headers).some((key) => key.toLowerCase() === 'content-type'), false);
    assert.equal(request.redirect, 'manual');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.signal, controllerSignals[0]);
  }
  return { code: fakeProcess.exitCode, summary, calls, stubResponse, controllerSignals, context };
}


for (const [name, envChanges] of [
  ['wrong project', { RAILWAY_PROJECT_ID: 'wrong' }],
  ['missing project', { RAILWAY_PROJECT_ID: undefined }],
  ['production environment', { RAILWAY_ENVIRONMENT_NAME: 'production' }],
  ['wrong staging environment', { RAILWAY_ENVIRONMENT_NAME: 'Stage' }],
  ['missing environment', { RAILWAY_ENVIRONMENT_NAME: undefined }],
  ['wrong service', { RAILWAY_SERVICE_NAME: 'another-service' }],
  ['missing service', { RAILWAY_SERVICE_NAME: undefined }],
  ['invalid mode', { M18_MODE: 'test' }],
  ['empty mode', { M18_MODE: '' }],
  ['mode whitespace', { M18_MODE: ' LIVE' }],
  ['missing secret', { M18_CRON_SECRET: undefined }],
  ['short secret', { M18_CRON_SECRET: '123456789012345' }],
  ['CR secret', { M18_CRON_SECRET: '1234567890123456\r' }],
  ['LF secret', { M18_CRON_SECRET: '1234567890123456\n' }],
]) {
  test(name + ': fails without network', async () => {
    const actual = await run(envChanges);
    assert.equal(actual.code, 1);
    assert.equal(actual.calls.length, 0);
    assert.equal(actual.summary.checkId, null);
    assert.equal(actual.summary.mailAccepted, null);
  });
}

for (const key of ['CRON_SECRET', 'RENTABILIDAD_CRON_SECRET', 'RENTABILIDAD_STAGING_CRON_SECRET', 'M18_STAGING_CRON_SECRET', 'M18_PRODUCTION_CRON_SECRET']) {
  for (const mode of ['LIVE', 'TEST']) {
    for (const [name, own] of [['missing', undefined], ['empty', ''], ['short', 'short'], ['CR', '1234567890123456\r'], ['LF', '1234567890123456\n']]) {
      test(key + ' with ' + name + ' M18 secret in ' + mode + ' fails before network/deadline', async () => {
        const actual = await run({ M18_MODE: mode, M18_CRON_SECRET: own, [key]: baseEnv.M18_CRON_SECRET }, payload(mode));
        assert.equal(actual.code, 1);
        assert.equal(actual.calls.length, 0);
        assert.equal(actual.summary.checkId, null);
        assert.equal(actual.summary.mailAccepted, null);
      });
    }
    test(key + ' cannot override configured M18 secret in ' + mode, async () => {
      const actual = await run({ M18_MODE: mode, [key]: 'LOCAL_ONLY_LEGACY_NOT_AUTHORITY' }, payload(mode));
      assert.equal(actual.code, 0);
      assert.equal(actual.calls.length, 1);
      assert.equal(actual.calls[0].request.headers.Authorization, 'Bearer ' + baseEnv.M18_CRON_SECRET);
    });
  }
}

function networkCase(name, envChanges, result, options, check) {
  test(name, async () => {
    const actual = await run(envChanges, result, options);
    assert.equal(actual.calls.length, 1, 'fetch double must actually run in VM');
    await check(actual);
  });
}

networkCase('confirmed LIVE healthy exits 0 with fixed GET', {}, payload(), {}, (actual) => {
  assert.equal(actual.code, 0);
  assert.equal(actual.summary.ok, true);
  assert.equal(actual.summary.checkId, liveCheckId);
  assert.equal(actual.summary.day, day);
  assert.equal(actual.summary.runId, null);
  assert.equal(actual.summary.scenario, null);
  assert.equal(actual.summary.scenarioPassed, null);
  assert.equal(actual.summary.mailStatus, 'NOT_NEEDED');
  assert.equal(actual.summary.mailAccepted, false);
  const { url, request } = actual.calls[0];
  assert.equal(url, 'https://staging.internetoperadores.com/api/cron/soporte-remoto-check');
  assert.equal(request.method, 'GET');
  assert.deepEqual(Object.keys(request.headers), ['Authorization', 'Accept']);
});

networkCase('explicit LIVE and minimum-length local secret are valid',
  { M18_MODE: 'LIVE', M18_CRON_SECRET: '1234567890123456' }, payload(), {}, (actual) => {
    assert.equal(actual.code, 0);
  });
networkCase('LIVE UUIDv4 is general and not date-bound', {},
  payload('LIVE', { checkId: alternateUuid, day: '2026-12-27' }), {}, (actual) => {
    assert.equal(actual.code, 0);
    assert.equal(actual.summary.checkId, alternateUuid);
    assert.equal(actual.summary.runId, null);
  });
networkCase('TEST UUIDv4 is general with exact matching checkId', { M18_MODE: 'TEST' },
  payload('TEST', { runId: alternateUuid, checkId: `m18-check-staging-test-${day}-${alternateUuid}` }), {},
  (actual) => { assert.equal(actual.code, 0); });

for (const mailStatus of ['SENT', 'DEDUPLICATED', 'UNCERTAIN', 'FAILED']) {
  networkCase('LIVE detected failure ' + mailStatus + ' remains exit 2', {},
    payload('LIVE', { ok: false, mailStatus }), {}, (actual) => {
      assert.equal(actual.code, 2);
      assert.equal(actual.summary.ok, false);
      assert.equal(actual.summary.runId, null);
      assert.equal(actual.summary.mailStatus, mailStatus);
      assert.equal(actual.summary.mailAccepted, mailStatus === 'SENT');
    });
  networkCase('TEST ' + mailStatus + ' scenario exits 0 but mail remains separate', { M18_MODE: 'TEST' },
    payload('TEST', { ok: false, mailStatus }), {}, (actual) => {
      assert.equal(actual.code, 0);
      assert.equal(actual.summary.ok, false);
      assert.equal(actual.summary.checkId, testCheckId);
      assert.equal(actual.summary.runId, testRunId);
      assert.equal(actual.summary.scenario, 'STAGE1_FIXED_404');
      assert.equal(actual.summary.scenarioPassed, true);
      assert.equal(actual.summary.mailStatus, mailStatus);
      assert.equal(actual.summary.mailAccepted, mailStatus === 'SENT');
      assert.equal(actual.summary.delivered, null);
      const { url, request } = actual.calls[0];
      assert.equal(url, 'https://staging.internetoperadores.com/api/cron/soporte-remoto-test');
      assert.equal(request.method, 'POST');
      assert.deepEqual(Object.keys(request.headers), ['Authorization', 'Accept', 'Content-Length']);
      assert.equal(request.headers['Content-Length'], '0');
    });
}

for (const status of [301, 302, 307, 308, 401, 404, 500, 503, 204]) {
  networkCase('HTTP ' + status + ' exits 1 without following redirect', {}, payload(), { status }, (actual) => {
    assert.equal(actual.code, 1);
    assert.equal(actual.summary.httpStatus, status);
    assert.equal(actual.summary.checkId, null);
    assert.equal(actual.stubResponse.reads, 0);
  });
}

for (const [name, changes, options] of [
  ['redirected despite HTTP200', {}, { redirected: true }],
  ['missing response Content-Type', {}, { contentType: null }],
  ['empty response Content-Type', {}, { contentType: '' }],
  ['HTML response Content-Type', {}, { contentType: 'text/html' }],
  ['plain text response Content-Type', {}, { contentType: 'text/plain' }],
  ['JSON-like response Content-Type', {}, { contentType: 'application/jsonp' }],
  ['response Content-Type CRLF', {}, { contentType: 'application/json\r\n' }],
  ['malformed JSON', {}, { raw: '{"PRIVATE_SECRET":' }],
  ['oversize announced length', {}, { length: '32769' }],
  ['invalid announced length', {}, { length: 'unknown' }],
  ['negative announced length', {}, { length: '-1' }],
  ['unsafe announced length', {}, { length: '9007199254740992' }],
  ['oversize streamed byte count', {}, { chunks: [new Uint8Array(16000), new Uint8Array(16769)] }],
  ['oversize single chunk', {}, { raw: new Uint8Array(32769) }],
  ['invalid UTF8', {}, { raw: new Uint8Array([0xc3, 0x28]) }],
  ['truncated UTF8', {}, { raw: new Uint8Array([0xc3]) }],
  ['invalid stream chunk type', {}, { chunks: ['not bytes'] }],
  ['body unavailable', {}, { noBody: true }],
  ['body reader unavailable', {}, { noReader: true }],
  ['body read error', {}, { readError: true }],
  ['fetch error', {}, { fetchError: true }],
  ['deadline hung fetch', {}, { fetchHang: true, expire: true }],
  ['deadline hung stream', {}, { hang: true, expire: true }],
  ['checkId unrelated namespace', { checkId: 'private@example.com' }, {}],
  ['LIVE unexpected runId', { runId: testRunId }, {}],
  ['LIVE null runId', { runId: null }, {}],
  ['runId unrelated namespace', { runId: 'private@example.com' }, {}],
  ['checkId arbitrary suffix', { checkId: liveCheckId + '-private' }, {}],
  ['runId arbitrary suffix', { runId: testRunId + '-private' }, {}],
  ['invalid calendar day', { day: '2026-02-29' }, {}],
  ['LIVE missing checkId', { checkId: undefined }, {}],
  ['LIVE missing day', { day: undefined }, {}],
  ['LIVE missing ok', { ok: undefined }, {}],
  ['LIVE non-boolean ok', { ok: 'true' }, {}],
  ['LIVE missing mailStatus', { mailStatus: undefined }, {}],
  ['LIVE healthy cannot claim SENT', { mailStatus: 'SENT' }, {}],
  ['LIVE failure cannot claim NOT_NEEDED', { ok: false }, {}],
  ['LIVE unknown mailStatus', { ok: false, mailStatus: 'DELIVERED' }, {}],
  ['LIVE wrong mode', { mode: 'TEST' }, {}],
  ['LIVE explicit error', { errorCode: 'ANY_ERROR' }, {}],
]) {
  networkCase(name + ' fails privately', {}, payload('LIVE', changes), options, (actual) => {
    assert.equal(actual.code, 1);
    assert.equal(actual.summary.checkId, null);
    assert.equal(actual.summary.runId, null);
    assert.equal(actual.summary.ok, null);
    assert.equal(actual.summary.mailAccepted, null);
  });
}

for (const invalidUuid of [
  liveCheckId.toUpperCase(), liveCheckId.replace('-46cf-', '-56cf-'),
  liveCheckId.replace('-9fc8-', '-7fc8-'), liveCheckId + '\n', liveCheckId + '\r',
  ' ' + liveCheckId, liveCheckId.slice(0, -1), liveCheckId.replace(/-/g, ''), null, 123,
]) {
  networkCase('LIVE invalid UUIDv4 ' + JSON.stringify(invalidUuid), {},
    payload('LIVE', { checkId: invalidUuid }), {}, (actual) => { assert.equal(actual.code, 1); });
  networkCase('TEST invalid UUIDv4 ' + JSON.stringify(invalidUuid), { M18_MODE: 'TEST' },
    payload('TEST', { runId: invalidUuid, checkId: `m18-check-staging-test-${day}-${invalidUuid}` }), {},
    (actual) => { assert.equal(actual.code, 1); });
}

for (const [name, changes] of [
  ['ok true', { ok: true }],
  ['missing ok', { ok: undefined }],
  ['missing mode', { mode: undefined }],
  ['wrong mode', { mode: 'LIVE' }],
  ['missing scenario', { scenario: undefined }],
  ['wrong scenario', { scenario: 'ARBITRARY_PRIVATE_SCENARIO' }],
  ['scenarioPassed false', { scenarioPassed: false }],
  ['missing scenarioPassed', { scenarioPassed: undefined }],
  ['non-boolean scenarioPassed', { scenarioPassed: 'true' }],
  ['mailStatus NOT_NEEDED', { mailStatus: 'NOT_NEEDED' }],
  ['mailStatus unknown', { mailStatus: 'DELIVERED' }],
  ['missing mailStatus', { mailStatus: undefined }],
  ['missing runId', { runId: undefined }],
  ['missing checkId', { checkId: undefined }],
  ['missing day', { day: undefined }],
  ['invalid calendar day', { day: '2026-02-29' }],
  ['date-bound checkId mismatch', { day: '2026-12-27' }],
  ['UUID-bound checkId mismatch', { runId: liveCheckId }],
  ['checkId LIVE format', { checkId: liveCheckId }],
  ['checkId arbitrary suffix', { checkId: testCheckId + '-private' }],
  ['runId arbitrary suffix', { runId: testRunId + '-private' }],
  ['runId unrelated namespace', { runId: 'private@example.com' }],
  ['explicit error', { errorCode: 'ANY_ERROR' }],
]) {
  networkCase('incomplete/invalid TEST ' + name + ' exits 1', { M18_MODE: 'TEST' },
    payload('TEST', changes), {}, (actual) => {
      assert.equal(actual.code, 1);
      assert.equal(actual.summary.scenarioPassed, null);
      assert.equal(actual.summary.mailStatus, null);
      assert.equal(actual.summary.mailAccepted, null);
    });
}

for (const mode of ['LIVE', 'TEST']) {
  for (const result of [null, [], 'private@example.com', true, 42]) {
    networkCase(mode + ' invalid result type ' + JSON.stringify(result), { M18_MODE: mode }, result, {},
      (actual) => { assert.equal(actual.code, 1); assert.equal(actual.summary.checkId, null); });
  }
}

networkCase('JSON Content-Type accepts charset and case-insensitive media type', {}, payload(),
  { contentType: 'Application/JSON; charset=utf-8' }, (actual) => { assert.equal(actual.code, 0); });

// Invalid configuration deliberately prevents even the fetch double during
// isolated parser/date tests; contract availability is no longer a fake blocker.
test('date validation rejects non-calendar and arbitrary strings', async () => {
  const actual = await run({ RAILWAY_PROJECT_ID: 'invalid-local-guard' });
  for (const value of ['2026-02-29', '2026-12-32', '2026-1-01', 'secret@example.com', '2026-12-28\n', null]) {
    assert.equal(vm.runInContext('validDay(' + JSON.stringify(value) + ')', actual.context), false);
  }
  assert.equal(vm.runInContext("validDay('2026-12-28')", actual.context), true);
  assert.equal(vm.runInContext("validDay('2028-02-29')", actual.context), true);
  assert.equal(actual.calls.length, 0);
});

test('stream byte bound works independently without endpoint calls', async () => {
  const actual = await run({ RAILWAY_PROJECT_ID: 'invalid-local-guard' });
  actual.context.responseDouble = response('x'.repeat(32769), { chunks: [new Uint8Array(16000), new Uint8Array(16769)] });
  await assert.rejects(vm.runInContext('readBoundedJson(responseDouble)', actual.context));
  assert.equal(actual.context.responseDouble.reads, 2);
  assert.ok(actual.context.responseDouble.cancellations > 0);
  assert.equal(actual.calls.length, 0);
});

test('valid JSON stream parser and exact 32768-byte boundary are bounded', async () => {
  const actual = await run({ RAILWAY_PROJECT_ID: 'invalid-local-guard' });
  actual.context.responseDouble = response('"' + 'x'.repeat(32768 - 2) + '"', { length: '32768' });
  const parsed = await vm.runInContext('readBoundedJson(responseDouble)', actual.context);
  assert.equal(parsed.length, 32768 - 2);
  assert.equal(actual.calls.length, 0);
});

test('streaming decoder accepts UTF8 split across chunks', async () => {
  const actual = await run({ RAILWAY_PROJECT_ID: 'invalid-local-guard' });
  const bytes = new TextEncoder().encode('"é"');
  actual.context.responseDouble = response(bytes, { chunks: [bytes.slice(0, 2), bytes.slice(2)] });
  assert.equal(await vm.runInContext('readBoundedJson(responseDouble)', actual.context), 'é');
  assert.equal(actual.calls.length, 0);
});
