'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Read and execute the actual artifact, unchanged. No string replacement,
// source imports, actual fetch, process.env, SQL, services, Git or builds.
const runnerPath = path.resolve(__dirname, '../scripts/m2-dashboard-night-railway.cjs');
const source = fs.readFileSync(runnerPath, 'utf8');
const compiled = new vm.Script(source, { filename: runnerPath });
const SOURCES = ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions', 'crm'];
const SECRET = 'synthetic-only-secret-DO-NOT-LOG';
const PRIVATE = 'PRIVATE_REMOTE_MARKER';
const URL = 'https://staging.internetoperadores.com/api/cron/m2-dashboard-night';
const encoder = new TextEncoder();
const SUMMARY_KEYS = ['invocation', 'environment', 'httpStatus', 'state', 'runId',
  'counts', 'updatedAt', 'equivalence', 'elapsedMs'];
const ENV = Object.freeze({
  RAILWAY_PROJECT_ID: 'f752149b-1951-4fca-9c88-2a3e48f7a58f',
  RAILWAY_ENVIRONMENT_ID: '4bd2e2a7-cb20-49a9-81fb-f7ec7c656c27',
  RAILWAY_ENVIRONMENT_NAME: 'staging-m18',
  RAILWAY_SERVICE_NAME: 'm2-dashboard-night-staging',
  M2_STAGING_CRON_SECRET: SECRET,
});

function fixture(state = 'ready') {
  return {
    version: 1, operation: 'm2-dashboard-night', environment: 'staging',
    runId: 'railway_m2_staging_night_2026-12-29',
    result: {
      state,
      counts: Object.fromEntries(SOURCES.map(source => [source, { ready: 1, error: 0 }])),
      updatedAt: '2026-12-29T00:01:00.000Z',
      equivalence: { checked: 6, matched: 6, differences: [] },
      elapsedMs: 101,
    },
  };
}

function mockResponse(options = {}) {
  const status = options.status ?? 200;
  const dto = Object.hasOwn(options, 'dto') ? options.dto : fixture();
  const bytes = options.bytes ?? encoder.encode(Object.hasOwn(options, 'text') ? options.text : JSON.stringify(dto));
  const chunks = options.chunks ?? [bytes];
  const headers = new Headers(Object.hasOwn(options, 'headers') ? options.headers : { 'content-type': 'application/json' });
  const stats = { reads: 0, cancels: 0, releases: 0, locks: 0 };
  let index = 0;
  const reader = {
    async read() {
      stats.reads++;
      if (options.read) return options.read(stats.reads);
      if (index === chunks.length) return { done: true, value: undefined };
      return { done: false, value: chunks[index++] };
    },
    cancel() {
      stats.cancels++;
      return options.cancel ? options.cancel() : Promise.resolve();
    },
    releaseLock() {
      stats.releases++;
      if (options.releaseThrows) throw new Error(PRIVATE);
    },
  };
  const body = {
    getReader() { stats.locks++; return reader; },
    cancel: reader.cancel,
  };
  return { status, headers, body: Object.hasOwn(options, 'body') ? options.body : body, stats, bytes };
}

async function execute(options = {}) {
  const response = options.response ?? mockResponse();
  const env = { ...ENV, ...options.env };
  const calls = [];
  const logs = [];
  const timers = new Set();
  const delays = [];
  const localProcess = { env, exitCode: undefined };
  const sandbox = {
    process: localProcess,
    // Explicit daily-mode clock; execute the real artifact without replacements.
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : ['2026-12-29T12:00:00.000Z'])); }
      static now() { return Date.parse('2026-12-29T12:00:00.000Z'); }
    },
    console: Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map(level => [level,
      (...args) => logs.push({ level, args })])),
    fetch: (...args) => {
      calls.push(args);
      return options.fetch ? options.fetch(...args) : Promise.resolve(response);
    },
    AbortController, TextDecoder, Uint8Array,
    performance: options.performance ?? performance,
    setTimeout(callback, ms) {
      delays.push(ms);
      let handle;
      handle = setTimeout(() => { timers.delete(handle); callback(); }, options.timeoutMs ?? ms);
      timers.add(handle);
      return handle;
    },
    clearTimeout(handle) { timers.delete(handle); clearTimeout(handle); },
  };
  const context = vm.createContext(sandbox);
  let watchdog;
  try {
    const completion = compiled.runInContext(context, { timeout: 1000 });
    assert.equal(typeof completion?.then, 'function', 'real runner returns its main().catch() promise');
    await Promise.race([
      completion,
      new Promise((_, reject) => {
        watchdog = setTimeout(() => reject(new Error('Synthetic runner did not settle locally')), 2000);
      }),
    ]);
    assert.equal(timers.size, 0, 'deadline timer cleared on every outcome');
  } finally {
    clearTimeout(watchdog);
    for (const handle of timers) clearTimeout(handle);
  }
  assert.equal(logs.length, 1, 'exactly one technical summary, no extra logs');
  assert.equal(logs[0].level, 'log');
  assert.equal(logs[0].args.length, 1);
  assert.equal(typeof logs[0].args[0], 'string');
  const output = logs[0].args[0];
  const summary = JSON.parse(output);
  assert.deepEqual(Object.keys(summary), SUMMARY_KEYS);
  assert.equal(summary.invocation, 'RAILWAY_FUNCTION');
  assert.equal(summary.environment, 'staging');
  for (const forbidden of [SECRET, PRIVATE, URL, 'Authorization', 'Bearer ', 'content-type', 'stack']) {
    assert.equal(output.includes(forbidden), false, `summary must not contain ${forbidden}`);
  }
  assert.ok(calls.length <= 1, 'no retry or second fetch');
  return { code: localProcess.exitCode, summary, output, calls, response, delays };
}

function assertFailure(result, status = 200) {
  assert.equal(result.code, 1);
  assert.deepEqual(result.summary, {
    invocation: 'RAILWAY_FUNCTION', environment: 'staging', httpStatus: status,
    state: 'error', runId: null, counts: null, updatedAt: null, equivalence: null, elapsedMs: null,
  });
}

function inspectRequest(result, secret = SECRET) {
  assert.equal(result.calls.length, 1);
  const [url, options] = result.calls[0];
  assert.equal(url, URL);
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.signal instanceof AbortSignal, true);
  assert.equal(Object.hasOwn(options, 'body'), false);
  assert.deepEqual(Object.keys(options.headers).sort(), ['Accept', 'Authorization', 'Content-Length'].sort());
  assert.equal(options.headers.Authorization, `Bearer ${secret}`);
  assert.equal(options.headers.Accept, 'application/json');
  assert.equal(options.headers['Content-Length'], '0');
  assert.equal(Object.hasOwn(options.headers, 'Cookie'), false);
  assert.equal(Object.hasOwn(options.headers, 'Content-Type'), false);
  assert.deepEqual(result.delays, [315000], 'one total, fixed deadline, never restarted for reads');
}

test('ready: real source, fixed POST, exact allowlist, EOF and cleanup', async () => {
  const result = await execute();
  assert.equal(result.code, 0);
  inspectRequest(result);
  const dto = fixture();
  assert.deepEqual(result.summary, { invocation: 'RAILWAY_FUNCTION', environment: 'staging',
    httpStatus: 200, state: dto.result.state, runId: dto.runId, counts: dto.result.counts,
    updatedAt: dto.result.updatedAt, equivalence: dto.result.equivalence, elapsedMs: dto.result.elapsedMs });
  assert.deepEqual(result.response.stats, { reads: 2, cancels: 0, releases: 1, locks: 1 });
});

for (const key of Object.keys(ENV).filter(key => key !== 'M2_STAGING_CRON_SECRET')) {
  for (const value of [undefined, 'wrong', `${ENV[key]} `]) {
    test(`pre-network pin ${key}: ${String(value)}`, async () => {
      const result = await execute({ env: { [key]: value } });
      assertFailure(result, null);
      assert.equal(result.calls.length, 0);
      assert.deepEqual(result.delays, []);
    });
  }
}
for (const [label, secret] of [
  ['missing', undefined], ['empty', ''], ['15 chars', 'a'.repeat(15)], ['number', 1234567890123456],
  ['CR', `${SECRET}\r`], ['LF', `${SECRET}\n`], ['CRLF inside', `aaaaaaaa\r\nbbbbbbbb`],
]) {
  test(`pre-network secret rejects ${label}`, async () => {
    const result = await execute({ env: { M2_STAGING_CRON_SECRET: secret } });
    assertFailure(result, null);
    assert.equal(result.calls.length, 0);
    assert.deepEqual(result.delays, []);
  });
}
test('exactly 16 secret characters are accepted without trimming', async () => {
  const secret = 'a'.repeat(16);
  const result = await execute({ env: { M2_STAGING_CRON_SECRET: secret } });
  assert.equal(result.code, 0);
  inspectRequest(result, secret);
  assert.equal(result.output.includes(secret), false);
});
test('no Production/legacy secret fallback', async () => {
  const result = await execute({ env: { M2_STAGING_CRON_SECRET: undefined,
    CRON_SECRET: SECRET, RENTABILIDAD_STAGING_CRON_SECRET: SECRET } });
  assertFailure(result, null);
  assert.equal(result.calls.length, 0);
});
test('destination/method/deadline/run controls in env have no authority', async () => {
  const result = await execute({ env: {
    M2_DASHBOARD_NIGHT_URL: 'https://example.invalid', URL: 'https://example.invalid',
    M2_DASHBOARD_NIGHT_METHOD: 'GET', M2_DASHBOARD_NIGHT_TIMEOUT_MS: '1',
    M2_DASHBOARD_NIGHT_MAX_BYTES: '9999999', M2_DASHBOARD_NIGHT_RETRIES: '10',
    RUN_ID: PRIVATE, TZ: 'Pacific/Auckland', RAILWAY_FUNCTION: PRIVATE,
  } });
  assert.equal(result.code, 0);
  inspectRequest(result);
});

const states = ['ready', 'busy', 'forbidden', 'pending', 'error'];
const mappedStatus = { ready: 200, busy: 409, forbidden: 403, pending: 503, error: 503 };
for (const status of [200, 409, 403, 503]) {
  for (const state of states) {
    test(`status/state matrix ${status}/${state}`, async () => {
      const result = await execute({ response: mockResponse({ status, dto: fixture(state) }) });
      if (mappedStatus[state] === status) {
        assert.equal(result.code, state === 'ready' ? 0 : 2);
        assert.equal(result.summary.state, state);
      } else assertFailure(result, status);
      inspectRequest(result);
    });
  }
}
for (const state of states.filter(state => state !== 'ready')) {
  test(`${state}: valid incomplete DTO is exit 2, never green`, async () => {
    const dto = fixture(state);
    for (const source of SOURCES) dto.result.counts[source] = { ready: 0, error: 0 };
    dto.result.updatedAt = null;
    dto.result.equivalence = { checked: 0, matched: 0, differences: [] };
    dto.result.elapsedMs = 0;
    const result = await execute({ response: mockResponse({ status: mappedStatus[state], dto }) });
    assert.equal(result.code, 2);
    assert.equal(result.summary.state, state);
    assert.equal(result.summary.updatedAt, null);
  });
}
test('partial error may report only named source differences', async () => {
  const dto = fixture('error');
  dto.result.counts.crm = { ready: 0, error: 2 };
  dto.result.equivalence = { checked: 6, matched: 4, differences: ['crm', 'decisions'] };
  const result = await execute({ response: mockResponse({ status: 503, dto }) });
  assert.equal(result.code, 2);
  assert.deepEqual(result.summary.equivalence, dto.result.equivalence);
});
for (const status of [201, 204, 301, 302, 303, 304, 307, 308, 400, 401, 404, 418, 429, 500, 502, 504]) {
  test(`unsupported HTTP ${status}: no read, redirect or retry`, async () => {
    const response = mockResponse({ status, text: `${PRIVATE} ${SECRET} ${URL}`,
      headers: { 'content-type': 'text/html', location: 'https://example.invalid' } });
    const result = await execute({ response });
    assertFailure(result, status);
    inspectRequest(result);
    assert.equal(response.stats.reads, 0);
    assert.equal(response.stats.cancels, 1);
    assert.equal(result.calls[0][1].signal.aborted, true);
  });
}
for (const status of [undefined, '200', 0, 600, 200.5]) {
  test(`invalid response status ${String(status)}`, async () => {
    const response = mockResponse();
    response.status = status;
    assertFailure(await execute({ response }), null);
  });
}
test('transport exception is sanitized', async () => {
  const result = await execute({ fetch: async () => { throw new Error(`${PRIVATE} ${SECRET} ${URL}`); } });
  assertFailure(result, null);
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
});

for (const contentType of [
  'application/json', 'Application/JSON', 'application/json; charset=utf-8',
  'application/json; charset="UTF-8"', 'application/problem+json',
  'application/vnd.m2+json; profile="technical;v1"; charset=UTF-8',
]) {
  test(`valid JSON content type ${contentType}`, async () => {
    const result = await execute({ response: mockResponse({ headers: { 'content-type': contentType } }) });
    assert.equal(result.code, 0);
  });
}
for (const contentType of [
  null, '', 'text/html', 'text/json', 'application/jsonp', 'application/json garbage',
  'application/json; charset=latin1', 'application/json; charset=utf-16',
  'application/json; charset=utf-8; charset=utf-8', 'application/json;',
  'application/json; x=', 'application/json; x="unterminated', 'application/json, text/html',
]) {
  test(`invalid JSON content type ${String(contentType)}`, async () => {
    const headers = contentType === null ? {} : { 'content-type': contentType };
    const response = mockResponse({ headers });
    assertFailure(await execute({ response }));
    assert.equal(response.stats.reads, 0);
    assert.equal(response.stats.cancels, 1);
  });
}

test('optional Content-Length exact byte match', async () => {
  const bytes = encoder.encode(JSON.stringify(fixture()));
  const result = await execute({ response: mockResponse({ bytes,
    headers: { 'content-type': 'application/json', 'content-length': String(bytes.length) } }) });
  assert.equal(result.code, 0);
});
for (const length of ['-1', '1.5', '1e3', '+600', 'NaN', 'Infinity', '12,12', '', '32769', '9007199254740992']) {
  test(`invalid/oversize Content-Length ${JSON.stringify(length)}`, async () => {
    const response = mockResponse({ headers: { 'content-type': 'application/json', 'content-length': length } });
    assertFailure(await execute({ response }));
    assert.equal(response.stats.reads, 0);
    assert.equal(response.stats.cancels, 1);
  });
}
for (const delta of [-1, 1]) {
  test(`Content-Length mismatch ${delta}`, async () => {
    const bytes = encoder.encode(JSON.stringify(fixture()));
    assertFailure(await execute({ response: mockResponse({ bytes,
      headers: { 'content-type': 'application/json', 'content-length': String(bytes.length + delta) } }) }));
  });
}
test('zero Content-Length does not authorize a non-empty body', async () => {
  assertFailure(await execute({ response: mockResponse({ headers: { 'content-type': 'application/json', 'content-length': '0' } }) }));
});
for (const advertise of [false, true]) {
  test(`exactly 32768 bytes accepted after EOF (length header ${advertise})`, async () => {
    const text = JSON.stringify(fixture()).padEnd(32768, ' ');
    const bytes = encoder.encode(text);
    assert.equal(bytes.length, 32768);
    const headers = { 'content-type': 'application/json' };
    if (advertise) headers['content-length'] = '32768';
    const response = mockResponse({ chunks: [bytes.subarray(0, 100), bytes.subarray(100)], headers });
    assert.equal((await execute({ response })).code, 0);
    assert.equal(response.stats.reads, 3);
  });
}
for (const split of [false, true]) {
  test(`32769 bytes rejected, including streaming overflow (split ${split})`, async () => {
    const bytes = encoder.encode(JSON.stringify(fixture()).padEnd(32769, ' '));
    const chunks = split ? [bytes.subarray(0, 32768), bytes.subarray(32768)] : [bytes];
    const response = mockResponse({ chunks });
    const result = await execute({ response });
    assertFailure(result);
    assert.equal(response.stats.cancels, 1);
    assert.equal(response.stats.releases, 1);
    assert.equal(result.calls[0][1].signal.aborted, true);
  });
}
test('byte cap counts UTF-8 bytes, not JS string length', async () => {
  const text = JSON.stringify({ ...fixture(), extra: 'é'.repeat(17000) });
  assert.ok(text.length < 32768);
  assert.ok(encoder.encode(text).length > 32768);
  assertFailure(await execute({ response: mockResponse({ text }) }));
});
test('UTF-8 split multibyte chunks decode; unknown content is never logged', async () => {
  const dto = { ...fixture(), extra: `${PRIVATE} é💡` };
  const bytes = encoder.encode(JSON.stringify(dto));
  const position = bytes.indexOf(0xc3);
  const response = mockResponse({ chunks: [bytes.subarray(0, position + 1), bytes.subarray(position + 1)] });
  assert.equal((await execute({ response })).code, 0);
});
for (const [label, bytes] of [
  ['invalid continuation', Uint8Array.of(0x7b, 0x22, 0xc3, 0x28)],
  ['truncated EOF', Uint8Array.of(0xe2, 0x82)],
  ['overlong encoding', Uint8Array.of(0xc0, 0xaf)],
]) {
  test(`UTF-8 fatal: ${label}`, async () => {
    assertFailure(await execute({ response: mockResponse({ bytes }) }));
  });
}
for (const text of ['', ' ', '{', `${JSON.stringify(fixture())} trailing`, 'null', '[]', 'true', '123',
  JSON.stringify({ code: PRIVATE, error: SECRET }), `${JSON.stringify(fixture())}${JSON.stringify(fixture())}`]) {
  test(`invalid/raw JSON (${text.slice(0, 28)}) is exit 1`, async () => {
    assertFailure(await execute({ response: mockResponse({ text }) }));
  });
}
for (const body of [null, {}, { getReader: undefined }]) {
  test(`missing readable stream ${String(body)}`, async () => {
    assertFailure(await execute({ response: mockResponse({ body }) }));
  });
}
for (const chunk of [null, {}, { done: 1 }, { done: false, value: 'not bytes' }, { done: false, value: new Uint16Array([1]) }]) {
  test(`invalid reader result ${JSON.stringify(chunk)}`, async () => {
    assertFailure(await execute({ response: mockResponse({ read: async () => chunk }) }));
  });
}
test('stream read rejection is sanitized and locally cleaned up', async () => {
  const response = mockResponse({ read: async () => { throw new Error(`${PRIVATE} ${SECRET}`); } });
  assertFailure(await execute({ response }));
  assert.equal(response.stats.cancels, 1);
  assert.equal(response.stats.releases, 1);
});
test('valid JSON followed by later invalid bytes is not early-success', async () => {
  const response = mockResponse({ chunks: [encoder.encode(JSON.stringify(fixture())), Uint8Array.of(0xff)] });
  assertFailure(await execute({ response }));
});
test('empty chunks do not imply EOF', async () => {
  const response = mockResponse({ chunks: [new Uint8Array(), encoder.encode(JSON.stringify(fixture())), new Uint8Array()] });
  assert.equal((await execute({ response })).code, 0);
  assert.equal(response.stats.reads, 4);
});

const invalidDtos = [
  ['version missing', dto => { delete dto.version; }],
  ['version string', dto => { dto.version = '1'; }],
  ['version other', dto => { dto.version = 2; }],
  ['operation other', dto => { dto.operation = PRIVATE; }],
  ['environment Production', dto => { dto.environment = 'production'; }],
  ['runId missing', dto => { delete dto.runId; }],
  ['runId wrong prefix', dto => { dto.runId = 'railway_m2_production_night_2026-12-29'; }],
  ['runId impossible date', dto => { dto.runId = 'railway_m2_staging_night_2026-02-30'; }],
  ['runId invalid leap day', dto => { dto.runId = 'railway_m2_staging_night_2025-02-29'; }],
  ['runId wrong month', dto => { dto.runId = 'railway_m2_staging_night_2026-13-01'; }],
  ['runId suffix', dto => { dto.runId += PRIVATE; }],
  ['result missing', dto => { delete dto.result; }],
  ['result null', dto => { dto.result = null; }],
  ['result array', dto => { dto.result = []; }],
  ['state unknown', dto => { dto.result.state = PRIVATE; }],
  ['state coerced array', dto => { dto.result.state = ['ready']; }],
  ['state inherited property', dto => { dto.result.state = 'toString'; }],
  ['state object', dto => { dto.result.state = {}; }],
  ['counts missing', dto => { delete dto.result.counts; }],
  ['counts array', dto => { dto.result.counts = []; }],
  ['counter null', dto => { dto.result.counts.crm = null; }],
  ['counter array', dto => { dto.result.counts.crm = []; }],
  ['updatedAt missing', dto => { delete dto.result.updatedAt; }],
  ['updatedAt null ready', dto => { dto.result.updatedAt = null; }],
  ['updatedAt number', dto => { dto.result.updatedAt = 123; }],
  ['updatedAt invalid', dto => { dto.result.updatedAt = PRIVATE; }],
  ['updatedAt impossible calendar', dto => { dto.result.updatedAt = '2026-02-30T00:00:00.000Z'; }],
  ['updatedAt invalid hour', dto => { dto.result.updatedAt = '2026-12-29T25:00:00.000Z'; }],
  ['equivalence missing', dto => { delete dto.result.equivalence; }],
  ['equivalence null', dto => { dto.result.equivalence = null; }],
  ['equivalence array', dto => { dto.result.equivalence = []; }],
  ['matched exceeds checked', dto => { dto.result.equivalence.matched = 7; }],
  ['checked zero ready', dto => { dto.result.equivalence.checked = 0; dto.result.equivalence.matched = 0; }],
  ['matched not checked ready', dto => { dto.result.equivalence.matched = 5; }],
  ['differences non-array', dto => { dto.result.equivalence.differences = {}; }],
  ['differences unknown source', dto => { dto.result.equivalence.differences = [PRIVATE]; }],
  ['differences non-string', dto => { dto.result.equivalence.differences = [1]; }],
  ['differences non-empty ready', dto => { dto.result.equivalence.differences = ['crm']; }],
];
for (const source of SOURCES) {
  invalidDtos.push([`missing source ${source}`, dto => { delete dto.result.counts[source]; }]);
  invalidDtos.push([`zero ready ${source}`, dto => { dto.result.counts[source].ready = 0; }]);
  invalidDtos.push([`error non-zero ${source}`, dto => { dto.result.counts[source].error = 1; }]);
}
for (const [label, value] of [['negative', -1], ['fraction', 1.5], ['string', '1'], ['boolean', true],
  ['null', null], ['unsafe', Number.MAX_SAFE_INTEGER + 1]]) {
  for (const field of ['elapsedMs', 'checked', 'matched', 'ready', 'error']) {
    invalidDtos.push([`${field} ${label}`, dto => {
      if (field === 'elapsedMs') dto.result.elapsedMs = value;
      else if (field === 'checked' || field === 'matched') dto.result.equivalence[field] = value;
      else dto.result.counts.crm[field] = value;
    }]);
  }
}
for (const [label, mutate] of invalidDtos) {
  test(`schema fail-closed: ${label}`, async () => {
    const dto = fixture();
    mutate(dto);
    assertFailure(await execute({ response: mockResponse({ dto }) }));
  });
}
test('backend owns Madrid day: valid historical leap-day runId is not regenerated', async () => {
  const dto = fixture();
  dto.runId = 'railway_m2_staging_night_2024-02-29';
  const result = await execute({ response: mockResponse({ dto }) });
  assert.equal(result.code, 0);
  assert.equal(result.summary.runId, dto.runId);
});
test('allowlist projection removes extras at EVERY level', async () => {
  const dto = fixture();
  dto.error = { message: `${PRIVATE} ${SECRET}` };
  dto.headers = { Authorization: SECRET };
  dto.url = URL;
  dto.result.raw = PRIVATE;
  dto.result.counts.extra = { ready: PRIVATE, error: SECRET };
  for (const source of SOURCES) dto.result.counts[source].errorMessage = PRIVATE;
  dto.result.equivalence.raw = PRIVATE;
  const result = await execute({ response: mockResponse({ dto }) });
  assert.equal(result.code, 0);
  assert.deepEqual(result.summary.counts, fixture().result.counts);
  assert.deepEqual(result.summary.equivalence, fixture().result.equivalence);
});
test('503 raw error envelope is invalid (exit 1, not a valid pending/error DTO)', async () => {
  assertFailure(await execute({ response: mockResponse({ status: 503, dto: { code: PRIVATE, stack: SECRET } }) }), 503);
});

test('fetch total deadline aborts and settles even if transport ignores abort forever', async () => {
  const result = await execute({ timeoutMs: 10, fetch: () => new Promise(() => {}) });
  assertFailure(result, null);
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
});
test('JSON stream deadline: do not await a never-settling remote cancel', async () => {
  const response = mockResponse({ read: () => new Promise(() => {}), cancel: () => new Promise(() => {}) });
  const result = await execute({ timeoutMs: 10, response });
  assertFailure(result);
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
  assert.equal(response.stats.cancels, 1);
  assert.equal(response.stats.releases, 1);
});
test('valid complete JSON bytes WITHOUT EOF cannot be green', async () => {
  const bytes = encoder.encode(JSON.stringify(fixture()));
  const response = mockResponse({ read: count => count === 1
    ? Promise.resolve({ done: false, value: bytes }) : new Promise(() => {}) });
  const result = await execute({ response, timeoutMs: 10 });
  assertFailure(result);
  assert.equal(response.stats.reads, 2);
  assert.equal(response.stats.cancels, 1);
});
test('32768 bytes WITHOUT EOF still time out, never truncate at the limit', async () => {
  const bytes = encoder.encode(JSON.stringify(fixture()).padEnd(32768, ' '));
  const response = mockResponse({ read: count => count === 1
    ? Promise.resolve({ done: false, value: bytes }) : new Promise(() => {}) });
  assertFailure(await execute({ response, timeoutMs: 10 }));
  assert.equal(response.stats.reads, 2);
});
test('one deadline includes fetch AND reading (VM monotonic clock injection)', async () => {
  let now = 0;
  const response = mockResponse({ read: async count => {
    now += 160000;
    return count === 1 ? { done: false, value: encoder.encode(JSON.stringify(fixture())) } : { done: true };
  } });
  const result = await execute({ response, performance: { now: () => now }, fetch: async () => {
    now = 160000;
    return response;
  } });
  assertFailure(result);
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
  assert.equal(response.stats.reads, 1);
});
test('deadline at EOF is still failure and aborts locally', async () => {
  let now = 0;
  const bytes = encoder.encode(JSON.stringify(fixture()));
  const response = mockResponse({ read: async count => {
    if (count === 1) return { done: false, value: bytes };
    now = 315000;
    return { done: true };
  } });
  const result = await execute({ response, performance: { now: () => now } });
  assertFailure(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
});
test('response arriving after timeout is disposed without late logs or retry', async () => {
  let resolveFetch;
  const response = mockResponse();
  const result = await execute({ timeoutMs: 10, fetch: () => new Promise(resolve => { resolveFetch = resolve; }) });
  assertFailure(result, null);
  resolveFetch(response);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(response.stats.cancels, 1);
  assert.equal(response.stats.reads, 0);
  assert.equal(result.calls.length, 1);
  assert.equal(result.summary.httpStatus, null);
});
for (const cancel of [
  () => Promise.reject(new Error(PRIVATE)),
  () => { throw new Error(PRIVATE); },
]) {
  test('cancellation errors cannot escape or block sanitized failure', async () => {
    const response = mockResponse({ status: 302, cancel });
    assertFailure(await execute({ response }), 302);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(response.stats.cancels, 1);
  });
}
test('releaseLock failure cannot expose raw text or turn valid ready into an exception', async () => {
  assert.equal((await execute({ response: mockResponse({ releaseThrows: true }) })).code, 0);
});
test('native WHATWG Response/ReadableStream interop, no network', async () => {
  const bytes = encoder.encode(JSON.stringify(fixture()));
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 12));
      controller.enqueue(bytes.subarray(12));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(bytes.length) } });
  assert.equal((await execute({ response })).code, 0);
});
