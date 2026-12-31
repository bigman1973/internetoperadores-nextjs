'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Execute the actual runtime artifact, unchanged, in an isolated VM. This suite
// neither imports the old tests nor replaces runtime source. The VM has only
// synthetic env/fetch; no real process.env, network, SQL, providers or secrets.
const runnerPath = path.resolve(__dirname, '../scripts/m2-dashboard-night-railway-production.cjs');
const source = fs.readFileSync(runnerPath, 'utf8');
const compiled = new vm.Script(source, { filename: runnerPath });
const SOURCES = ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions', 'crm'];
const GLOBALS = SOURCES.filter(name => name !== 'crm');
// The server's source order deliberately differs from the runner's order.
const SERVER_SOURCES = ['finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions'];
const SECRET = 'synthetic-only-secret-DO-NOT-LOG';
const PRIVATE = 'PRIVATE_REMOTE_MARKER';
const URL = 'https://www.internetoperadores.com/api/cron/m2-dashboard-night';
const encoder = new TextEncoder();
const SUMMARY_KEYS = ['invocation', 'environment', 'httpStatus', 'state', 'runId',
  'counts', 'updatedAt', 'equivalence', 'elapsedMs', 'requestDurationMs'];
const ENV = Object.freeze({
  RAILWAY_PROJECT_ID: 'f752149b-1951-4fca-9c88-2a3e48f7a58f',
  RAILWAY_ENVIRONMENT_ID: '4bd2e2a7-cb20-49a9-81fb-f7ec7c656c27',
  RAILWAY_ENVIRONMENT_NAME: 'staging-m18',
  RAILWAY_SERVICE_NAME: 'm2-dashboard-night-staging',
  RAILWAY_SERVICE_ID: '36ccc60e-080e-4fbb-8a50-89cfbae052e3',
  M2_PRODUCTION_CRON_SECRET: SECRET,
});

function fixture(state = 'ready') {
  return {
    version: 1, operation: 'm2-dashboard-night', environment: 'production',
    runId: 'railway_m2_production_night_2026-12-29',
    result: {
      state,
      counts: Object.fromEntries(SOURCES.map(name => [name, { ready: 1, error: 0 }])),
      updatedAt: '2026-12-29T00:01:00.000Z',
      equivalence: { checked: 6, matched: 6, differences: [] },
      elapsedMs: 101,
    },
  };
}

function partialFixture({ population = 7, crmReady = population,
  failedGlobals = ['rentabilidad'] } = {}) {
  const dto = fixture('error');
  for (const name of GLOBALS) dto.result.counts[name] = failedGlobals.includes(name)
    ? { ready: 0, error: 1 } : { ready: 1, error: 0 };
  dto.result.counts.crm = { ready: crmReady, error: population - crmReady };
  const failed = SERVER_SOURCES.filter(name => dto.result.counts[name].error > 0);
  dto.result.equivalence = {
    checked: SOURCES.length * population,
    matched: (GLOBALS.length - failedGlobals.length) * population + crmReady,
    differences: [...failed],
  };
  dto.completion = 'partial';
  dto.warningSources = [...failed];
  return dto;
}

function originalSummary(dto, status) {
  return { invocation: 'RAILWAY_FUNCTION', environment: 'production', httpStatus: status,
    state: dto.result.state, runId: dto.runId, counts: dto.result.counts,
    updatedAt: dto.result.updatedAt, equivalence: dto.result.equivalence,
    elapsedMs: dto.result.elapsedMs, requestDurationMs: 0 };
}

function mockResponse(options = {}) {
  const status = options.status ?? 200;
  const dto = Object.hasOwn(options, 'dto') ? options.dto : partialFixture();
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
    cancel() { stats.cancels++; return options.cancel ? options.cancel() : Promise.resolve(); },
    releaseLock() { stats.releases++; if (options.releaseThrows) throw new Error(PRIVATE); },
  };
  const body = { getReader() { stats.locks++; return reader; }, cancel: reader.cancel };
  return { status, headers, body: Object.hasOwn(options, 'body') ? options.body : body, stats, bytes };
}

async function execute(options = {}) {
  const response = options.response ?? mockResponse();
  const calls = [];
  const logs = [];
  const timers = new Set();
  const delays = [];
  const localProcess = { env: Object.defineProperties({ ...ENV, ...options.env }, options.envDescriptors ?? {}), exitCode: undefined };
  const sandbox = {
    process: localProcess,
    // No current-day clock is permitted; dates only validate server calendars.
    Date: options.Date ?? class extends Date {
      constructor(...args) {
        assert.ok(args.length > 0, 'no automatic local Date mode selector');
        super(...args);
      }
      static now() { throw new Error('No automatic wall clock'); }
    },
    console: Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map(level => [level,
      (...args) => logs.push({ level, args })])),
    fetch: (...args) => {
      calls.push(args);
      return options.fetch ? options.fetch(...args) : Promise.resolve(response);
    },
    AbortController, TextDecoder, Uint8Array,
    performance: options.performance ?? { now: () => 0 },
    setTimeout(callback, ms) {
      delays.push(ms);
      let handle;
      handle = setTimeout(() => { timers.delete(handle); callback(); }, options.timeoutMs ?? ms);
      timers.add(handle);
      return handle;
    },
    clearTimeout(handle) { timers.delete(handle); clearTimeout(handle); },
  };
  let watchdog;
  try {
    const completion = compiled.runInContext(vm.createContext(sandbox), { timeout: 1000 });
    assert.equal(typeof completion?.then, 'function', 'unchanged runtime returns main().catch() promise');
    await Promise.race([completion, new Promise((_, reject) => {
      watchdog = setTimeout(() => reject(new Error('Synthetic runner did not settle locally')), 2000);
    })]);
    assert.equal(timers.size, 0, 'deadline timer cleared on every outcome');
  } finally {
    clearTimeout(watchdog);
    for (const handle of timers) clearTimeout(handle);
  }
  assert.equal(logs.length, 1, 'exactly one technical summary; no extra logs');
  assert.equal(logs[0].level, 'log');
  assert.equal(logs[0].args.length, 1);
  assert.equal(typeof logs[0].args[0], 'string');
  const output = logs[0].args[0];
  const summary = JSON.parse(output);
  const marked = Object.hasOwn(summary, 'completion') || Object.hasOwn(summary, 'warningSources');
  assert.deepEqual(Object.keys(summary), marked
    ? [...SUMMARY_KEYS, 'completion', 'warningSources'] : SUMMARY_KEYS, 'exact log allowlist');
  assert.equal(summary.invocation, 'RAILWAY_FUNCTION');
  assert.equal(summary.environment, 'production');
  for (const forbidden of [SECRET, PRIVATE, URL, 'Authorization', 'Bearer ', 'content-type', 'stack']) {
    assert.equal(output.includes(forbidden), false, `summary must not contain ${forbidden}`);
  }
  assert.ok(calls.length <= 1, 'no retry or second fetch');
  return { code: localProcess.exitCode, summary, output, calls, response, delays };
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
  assert.deepEqual(result.delays, [315000], 'one total fixed deadline, never restarted');
}

function assertFailure(result, status = 200, requestDurationMs = result.calls.length === 0 ? null : 0) {
  assert.equal(result.code, 1);
  assert.deepEqual(result.summary, { invocation: 'RAILWAY_FUNCTION', environment: 'production',
    httpStatus: status, state: 'error', runId: null, counts: null, updatedAt: null,
    equivalence: null, elapsedMs: null, requestDurationMs });
}

function assertPartial(result, dto) {
  assert.equal(result.code, 0);
  assert.equal(dto.result.state, 'error');
  assert.equal(result.summary.state, 'error', 'never rewrite original state to ready or partial');
  assert.equal(result.summary.completion, 'partial');
  assert.ok(Array.isArray(result.summary.warningSources));
  assert.equal(new Set(result.summary.warningSources).size, result.summary.warningSources.length);
  assert.deepEqual([...result.summary.warningSources].sort(), [...dto.warningSources].sort(),
    'warning set equality, not runner/server order equality');
  const { completion, warningSources, ...original } = result.summary;
  assert.deepEqual(original, originalSummary(dto, 200), 'all original result fields remain exact');
  inspectRequest(result);
}

async function rejectDto(dto, status = 200) {
  const result = await execute({ response: mockResponse({ dto, status }) });
  assertFailure(result, status);
  inspectRequest(result);
  return result;
}

// The real receipt's synthetic copy: seven CRM persons, only Margen failed.
test('partial: real receipt facts 42 checked / 35 matched, Margen 0/1 and CRM 7/0', async () => {
  const dto = partialFixture();
  assert.deepEqual(dto.result.counts.rentabilidad, { ready: 0, error: 1 });
  assert.deepEqual(dto.result.counts.crm, { ready: 7, error: 0 });
  assert.deepEqual(dto.result.equivalence, { checked: 42, matched: 35, differences: ['rentabilidad'] });
  assert.deepEqual(dto.warningSources, ['rentabilidad']);
  const result = await execute({ response: mockResponse({ dto }) });
  assertPartial(result, dto);
  assert.deepEqual(result.response.stats, { reads: 2, cancels: 0, releases: 1, locks: 1 });
});

for (const [label, options] of [
  ['multiple failed globals', { failedGlobals: ['finance', 'contracts', 'rentabilidad'] }],
  ['CRM subset is the only failed source', { failedGlobals: [], crmReady: 3 }],
  ['CRM subset plus failed globals', { failedGlobals: ['rentabilidad', 'decisions'], crmReady: 3 }],
  ['no CRM ready but globals ready', { crmReady: 0 }],
  ['all globals failed but one CRM ready', { failedGlobals: GLOBALS, crmReady: 1 }],
  ['population one', { population: 1 }],
  ['largest safe checked product', { population: Math.floor(Number.MAX_SAFE_INTEGER / SOURCES.length) }],
]) {
  test(`partial valid: ${label}`, async () => {
    const dto = partialFixture(options);
    assertPartial(await execute({ response: mockResponse({ dto }) }), dto);
  });
}

// Exhaust the five binary global publications and all CRM subsets for P=3.
// Only all-ready (no warning) and all-failed (no matched publication) are invalid.
for (let mask = 0; mask < 2 ** GLOBALS.length; mask++) {
  for (let crmReady = 0; crmReady <= 3; crmReady++) {
    const failedGlobals = GLOBALS.filter((_, index) => (mask & (1 << index)) !== 0);
    test(`strict proof global-mask=${mask} CRM=${crmReady}/3`, async () => {
      const dto = partialFixture({ population: 3, crmReady, failedGlobals });
      if (dto.result.equivalence.matched === 0 || dto.warningSources.length === 0) await rejectDto(dto);
      else assertPartial(await execute({ response: mockResponse({ dto }) }), dto);
    });
  }
}

for (const [label, reorder] of [
  ['server order', names => names],
  ['reverse server order', names => [...names].reverse()],
  ['runner order', names => SOURCES.filter(name => names.includes(name))],
  ['different warning/difference order', names => [...names].reverse()],
]) {
  test(`warning exact set accepts ${label}, no order constraint`, async () => {
    const dto = partialFixture({ crmReady: 2, failedGlobals: ['rentabilidad', 'decisions'] });
    assert.deepEqual(dto.warningSources, ['crm', 'rentabilidad', 'decisions']);
    dto.warningSources = reorder(dto.warningSources);
    if (label !== 'different warning/difference order') dto.result.equivalence.differences = [...dto.warningSources];
    assertPartial(await execute({ response: mockResponse({ dto }) }), dto);
  });
}

test('partial invalid: no ready, all six sources failed', async () => {
  const dto = partialFixture({ failedGlobals: GLOBALS, crmReady: 0 });
  assert.equal(dto.result.equivalence.matched, 0);
  assert.equal(dto.warningSources.length, 6);
  await rejectDto(dto);
});
test('partial invalid: all ready cannot advertise a warning-free partial', async () => {
  await rejectDto(partialFixture({ failedGlobals: [] }));
});

const invalidDtos = [
  ['version missing', dto => { delete dto.version; }],
  ['version string', dto => { dto.version = '1'; }],
  ['version unsupported', dto => { dto.version = 2; }],
  ['operation missing', dto => { delete dto.operation; }],
  ['operation private', dto => { dto.operation = PRIVATE; }],
  ['environment missing', dto => { delete dto.environment; }],
  ['environment Stage', dto => { dto.environment = 'staging'; }],
  ['runId missing', dto => { delete dto.runId; }],
  ['runId wrong prefix', dto => { dto.runId = 'railway_m2_staging_night_2026-12-29'; }],
  ['runId impossible date', dto => { dto.runId = 'railway_m2_production_night_2026-02-30'; }],
  ['runId invalid leap day', dto => { dto.runId = 'railway_m2_production_night_2025-02-29'; }],
  ['runId private suffix', dto => { dto.runId += PRIVATE; }],
  ['result missing', dto => { delete dto.result; }],
  ['result null', dto => { dto.result = null; }],
  ['result array', dto => { dto.result = []; }],
  ['state missing', dto => { delete dto.result.state; }],
  ['state partial is not an original state', dto => { dto.result.state = 'partial'; }],
  ['state private', dto => { dto.result.state = PRIVATE; }],
  ['state array', dto => { dto.result.state = ['error']; }],
  ['state inherited property name', dto => { dto.result.state = 'toString'; }],
  ['state object', dto => { dto.result.state = {}; }],
  ['counts missing', dto => { delete dto.result.counts; }],
  ['counts null', dto => { dto.result.counts = null; }],
  ['counts array', dto => { dto.result.counts = []; }],
  ['timestamp missing', dto => { delete dto.result.updatedAt; }],
  ['timestamp null cannot prove publication', dto => { dto.result.updatedAt = null; }],
  ['equivalence missing', dto => { delete dto.result.equivalence; }],
  ['equivalence null', dto => { dto.result.equivalence = null; }],
  ['equivalence array', dto => { dto.result.equivalence = []; }],
  ['checked missing', dto => { delete dto.result.equivalence.checked; }],
  ['matched missing', dto => { delete dto.result.equivalence.matched; }],
  ['checked wrong population', dto => { dto.result.equivalence.checked--; }],
  ['checked plausible but wrong population', dto => { dto.result.equivalence.checked += 6; }],
  ['matched plausible but wrong proof', dto => { dto.result.equivalence.matched--; }],
  ['matched plausible higher than proof', dto => { dto.result.equivalence.matched++; }],
  ['matched exceeds checked', dto => { dto.result.equivalence.matched = dto.result.equivalence.checked + 1; }],
  ['CRM zero population', dto => { dto.result.counts.crm = { ready: 0, error: 0 }; dto.result.equivalence.checked = 0; dto.result.equivalence.matched = 0; }],
  ['CRM population changed without proof', dto => { dto.result.counts.crm.ready++; }],
  ['elapsedMs missing', dto => { delete dto.result.elapsedMs; }],
  ['differences missing', dto => { delete dto.result.equivalence.differences; }],
  ['differences not array', dto => { dto.result.equivalence.differences = {}; }],
  ['differences empty despite failure', dto => { dto.result.equivalence.differences = []; }],
  ['differences missing failed source', dto => { dto.result.equivalence.differences = ['finance']; }],
  ['differences extra ready source', dto => { dto.result.equivalence.differences.push('finance'); }],
  ['differences duplicate', dto => { dto.result.equivalence.differences.push('rentabilidad'); }],
  ['differences unknown/private source', dto => { dto.result.equivalence.differences = [PRIVATE]; }],
  ['differences non-string', dto => { dto.result.equivalence.differences = [1]; }],
  ['completion missing, warning-only marker', dto => { delete dto.completion; }],
  ['warnings missing, completion-only marker', dto => { delete dto.warningSources; }],
  ['completion nested in result is not envelope marker', dto => { dto.result.completion = dto.completion; delete dto.completion; }],
  ['warnings nested in result are not envelope marker', dto => { dto.result.warningSources = dto.warningSources; delete dto.warningSources; }],
  ['warnings empty', dto => { dto.warningSources = []; }],
  ['warnings duplicate', dto => { dto.warningSources.push('rentabilidad'); }],
  ['warnings incorrect equal-size set', dto => { dto.warningSources = ['finance']; }],
  ['warnings extra ready source', dto => { dto.warningSources.push('finance'); }],
  ['warnings private', dto => { dto.warningSources = [PRIVATE]; }],
  ['warnings secret', dto => { dto.warningSources = [SECRET]; }],
  ['warnings number entry', dto => { dto.warningSources = [1]; }],
  ['warnings object entry', dto => { dto.warningSources = [{ source: 'rentabilidad', raw: PRIVATE }]; }],
  ['warnings array entry', dto => { dto.warningSources = [['rentabilidad']]; }],
  ['warnings case mismatch', dto => { dto.warningSources = ['Rentabilidad']; }],
];
for (const value of ['ready', 'complete', 'PARTIAL', '', null, false, 1, {}, ['partial'], SECRET]) {
  invalidDtos.push([`unexpected completion marker ${JSON.stringify(value)}`, dto => { dto.completion = value; }]);
}
for (const value of [null, false, 1, 'rentabilidad', {}, { rentabilidad: true }]) {
  invalidDtos.push([`warnings invalid container ${JSON.stringify(value)}`, dto => { dto.warningSources = value; }]);
}
for (const value of [123, PRIVATE, '', '2026-02-30T00:00:00.000Z', '2026-12-29T25:00:00.000Z',
  '2026-12-29T00:01:00Z', '2026-12-29T00:01:00.00Z', '2026-12-29T00:01:00.000+00:00',
  '2026-12-29t00:01:00.000z', '2026-12-29', '2026-12-29T00:01:00.000Z ',
  '2026-12-29T00:01:60.000Z', {}, []]) {
  invalidDtos.push([`timestamp noncanonical ${JSON.stringify(value)}`, dto => { dto.result.updatedAt = value; }]);
}
for (const name of SOURCES) {
  invalidDtos.push([`source missing ${name}`, dto => { delete dto.result.counts[name]; }]);
  for (const value of [null, [], 1]) {
    invalidDtos.push([`counter invalid ${name}/${JSON.stringify(value)}`, dto => { dto.result.counts[name] = value; }]);
  }
  for (const field of ['ready', 'error']) {
    invalidDtos.push([`counter field missing ${name}.${field}`, dto => { delete dto.result.counts[name][field]; }]);
  }
}
for (const name of GLOBALS) {
  for (const count of [{ ready: 0, error: 0 }, { ready: 1, error: 1 },
    { ready: 2, error: 0 }, { ready: 0, error: 2 }]) {
    invalidDtos.push([`global sum must be one ${name}/${JSON.stringify(count)}`, dto => { dto.result.counts[name] = count; }]);
  }
}
for (const [label, value] of [['negative', -1], ['fraction', 1.5], ['string', '1'],
  ['boolean', true], ['null', null], ['unsafe', Number.MAX_SAFE_INTEGER + 1],
  ['NaN becomes null', NaN], ['Infinity becomes null', Infinity]]) {
  for (const field of ['elapsedMs', 'checked', 'matched', 'ready', 'error']) {
    invalidDtos.push([`${field} ${label}`, dto => {
      if (field === 'elapsedMs') dto.result.elapsedMs = value;
      else if (field === 'checked' || field === 'matched') dto.result.equivalence[field] = value;
      else dto.result.counts.crm[field] = value;
    }]);
  }
}
for (const [label, mutate] of invalidDtos) {
  test(`partial contract fail-closed: ${label}`, async () => {
    const dto = partialFixture();
    mutate(dto);
    await rejectDto(dto);
  });
}

for (const [label, mutate] of [
  ['unsafe CRM population from individually safe operands', dto => {
    dto.result.counts.crm = { ready: Number.MAX_SAFE_INTEGER, error: 1 };
    dto.result.equivalence.checked = Number.MAX_SAFE_INTEGER;
    dto.result.equivalence.matched = Number.MAX_SAFE_INTEGER;
    dto.result.equivalence.differences = ['rentabilidad', 'crm'];
    dto.warningSources = ['crm', 'rentabilidad'];
  }],
  ['safe population but unsafe checked product', dto => {
    dto.result.counts.crm = { ready: Math.floor(Number.MAX_SAFE_INTEGER / 6) + 1, error: 0 };
    dto.result.equivalence.checked = Number.MAX_SAFE_INTEGER;
    dto.result.equivalence.matched = Number.MAX_SAFE_INTEGER - 1;
  }],
  ['unsafe matched product cannot be rounded into success', dto => {
    dto.result.counts.crm = { ready: Number.MAX_SAFE_INTEGER, error: 0 };
    dto.result.equivalence.checked = Number.MAX_SAFE_INTEGER;
    dto.result.equivalence.matched = Number.MAX_SAFE_INTEGER;
  }],
]) {
  test(`partial unsafe arithmetic: ${label}`, async () => {
    const dto = partialFixture();
    mutate(dto);
    await rejectDto(dto);
  });
}

for (const [label, mutate] of [
  ['missing one failed difference', dto => { dto.result.equivalence.differences.pop(); }],
  ['missing one warning', dto => { dto.warningSources.pop(); }],
  ['equal length duplicate differences hide another failure', dto => { dto.result.equivalence.differences = ['crm', 'crm', 'decisions']; }],
  ['equal length duplicate warnings hide another failure', dto => { dto.warningSources = ['crm', 'crm', 'decisions']; }],
  ['equal length warning swaps failed for ready', dto => { dto.warningSources = ['crm', 'finance', 'decisions']; }],
  ['both sets agree but omit actual CRM failure', dto => { dto.warningSources = ['rentabilidad', 'decisions']; dto.result.equivalence.differences = [...dto.warningSources]; }],
  ['both sets agree but include ready finance', dto => { dto.warningSources = ['crm', 'rentabilidad', 'decisions', 'finance']; dto.result.equivalence.differences = [...dto.warningSources]; }],
]) {
  test(`multiple failures exact sets: ${label}`, async () => {
    const dto = partialFixture({ failedGlobals: ['rentabilidad', 'decisions'], crmReady: 2 });
    mutate(dto);
    await rejectDto(dto);
  });
}

for (const state of ['ready', 'busy', 'forbidden', 'pending']) {
  for (const status of [200, { ready: 200, busy: 409, forbidden: 403, pending: 503 }[state]]) {
    test(`partial markers wrong original state/status ${state}/${status}`, async () => {
      const dto = partialFixture();
      dto.result.state = state;
      await rejectDto(dto, status);
    });
  }
}
for (const status of [201, 204, 301, 302, 303, 304, 307, 308, 400, 401, 403, 404, 409, 418,
  429, 500, 502, 503, 504]) {
  test(`partial HTTP ${status} never authorizes exit zero or retry`, async () => {
    const response = mockResponse({ status });
    const result = await execute({ response });
    assertFailure(result, status);
    inspectRequest(result);
    if (![403, 409, 503].includes(status)) {
      assert.equal(response.stats.reads, 0);
      assert.equal(response.stats.cancels, 1);
    }
    assert.equal(result.calls[0][1].signal.aborted, true);
  });
}
for (const status of [undefined, '200', 0, 600, 200.5]) {
  test(`partial invalid response status ${String(status)}`, async () => {
    const response = mockResponse();
    response.status = status;
    assertFailure(await execute({ response }), null);
  });
}

test('legacy same partial facts at 503 without markers remain exit 2 and exact old summary', async () => {
  const dto = partialFixture();
  delete dto.completion;
  delete dto.warningSources;
  const result = await execute({ response: mockResponse({ status: 503, dto }) });
  assert.equal(result.code, 2);
  assert.deepEqual(result.summary, originalSummary(dto, 503));
  assert.equal(result.output, JSON.stringify(originalSummary(dto, 503)));
  inspectRequest(result);
});
test('same partial facts at 200 without markers are invalid, not inferred completion', async () => {
  const dto = partialFixture();
  delete dto.completion;
  delete dto.warningSources;
  await rejectDto(dto);
});
test('legacy loose error proof remains legacy exit 2, not tightened by partial proof rules', async () => {
  const dto = partialFixture();
  delete dto.completion;
  delete dto.warningSources;
  dto.result.equivalence.matched--;
  dto.result.equivalence.differences = ['crm', 'decisions'];
  const result = await execute({ response: mockResponse({ status: 503, dto }) });
  assert.equal(result.code, 2);
  assert.deepEqual(result.summary, originalSummary(dto, 503));
});
test('legacy ready 200 preserves the exact original summary and exit 0', async () => {
  const dto = fixture();
  const result = await execute({ response: mockResponse({ dto }) });
  assert.equal(result.code, 0);
  assert.equal(result.output, JSON.stringify(originalSummary(dto, 200)));
  inspectRequest(result);
});
const mappedStatus = { ready: 200, error: 503, busy: 409, forbidden: 403, pending: 503 };
for (const state of Object.keys(mappedStatus)) {
  for (const status of [200, 409, 403, 503]) {
    test(`legacy status/state mapping unchanged ${status}/${state}`, async () => {
      const dto = fixture(state);
      const result = await execute({ response: mockResponse({ dto, status }) });
      if (mappedStatus[state] === status) {
        assert.equal(result.code, state === 'ready' ? 0 : 2);
        assert.deepEqual(result.summary, originalSummary(dto, status));
      } else assertFailure(result, status);
      inspectRequest(result);
    });
  }
}
for (const state of ['error', 'busy', 'forbidden', 'pending']) {
  test(`legacy incomplete ${state} remains exit 2 with null timestamp`, async () => {
    const dto = fixture(state);
    for (const name of SOURCES) dto.result.counts[name] = { ready: 0, error: 0 };
    dto.result.updatedAt = null;
    dto.result.equivalence = { checked: 0, matched: 0, differences: [] };
    const result = await execute({ response: mockResponse({ dto, status: mappedStatus[state] }) });
    assert.equal(result.code, 2);
    assert.deepEqual(result.summary, originalSummary(dto, mappedStatus[state]));
  });
}
for (const marker of ['completion', 'warningSources']) {
  test(`legacy ready rejects unexpected ${marker} marker even null`, async () => {
    const dto = fixture();
    dto[marker] = null;
    await rejectDto(dto);
  });
}

for (const key of Object.keys(ENV).filter(key => key !== 'M2_PRODUCTION_CRON_SECRET')) {
  for (const value of [undefined, 'wrong', `${ENV[key]} `]) {
    test(`partial pre-network guard ${key}/${String(value)}`, async () => {
      const result = await execute({ env: { [key]: value } });
      assertFailure(result, null);
      assert.equal(result.calls.length, 0);
      assert.deepEqual(result.delays, []);
    });
  }
}
for (const [label, secret] of [['missing', undefined], ['empty', ''], ['short', 'a'.repeat(15)],
  ['number', 1234567890123456], ['CR', `${SECRET}\r`], ['LF', `${SECRET}\n`],
  ['embedded CRLF', 'aaaaaaaa\r\nbbbbbbbb']]) {
  test(`partial pre-network secret ${label}`, async () => {
    const result = await execute({ env: { M2_PRODUCTION_CRON_SECRET: secret } });
    assertFailure(result, null);
    assert.equal(result.calls.length, 0);
    assert.deepEqual(result.delays, []);
  });
}
test('partial has no Stage or legacy secret fallback', async () => {
  const result = await execute({ env: { M2_PRODUCTION_CRON_SECRET: undefined,
    M2_STAGING_CRON_SECRET: SECRET, M18_CRON_SECRET: SECRET,
    CRON_SECRET: SECRET, RENTABILIDAD_STAGING_CRON_SECRET: SECRET } });
  assertFailure(result, null);
  assert.equal(result.calls.length, 0);
});
test('partial accepts exactly 16 secret characters and never logs them', async () => {
  const secret = 'a'.repeat(16);
  const dto = partialFixture();
  const result = await execute({ env: { M2_PRODUCTION_CRON_SECRET: secret }, response: mockResponse({ dto }) });
  assert.equal(result.code, 0);
  inspectRequest(result, secret);
  assert.equal(result.output.includes(secret), false);
});
test('partial ignores env attempts to override fixed endpoint/method/deadline/size/retry/runId', async () => {
  const dto = partialFixture();
  const result = await execute({ response: mockResponse({ dto }), env: {
    M2_DASHBOARD_NIGHT_URL: 'https://example.invalid', URL: 'https://example.invalid',
    M2_DASHBOARD_NIGHT_METHOD: 'GET', M2_DASHBOARD_NIGHT_TIMEOUT_MS: '1',
    M2_DASHBOARD_NIGHT_MAX_BYTES: '9999999', M2_DASHBOARD_NIGHT_RETRIES: '10',
    RUN_ID: PRIVATE, TZ: 'Pacific/Auckland', RAILWAY_FUNCTION: PRIVATE,
  } });
  assertPartial(result, dto);
});

test('partial privacy: extras at every DTO depth are omitted, only original fields plus markers logged', async () => {
  const dto = partialFixture({ crmReady: 2, failedGlobals: ['rentabilidad', 'decisions'] });
  const expected = structuredClone(dto);
  dto.error = { message: `${PRIVATE} ${SECRET}`, stack: PRIVATE };
  dto.headers = { Authorization: SECRET };
  dto.url = URL;
  dto.result.raw = PRIVATE;
  dto.result.completion = PRIVATE;
  dto.result.warningSources = [SECRET];
  dto.result.counts.extra = { ready: PRIVATE, error: SECRET };
  for (const name of SOURCES) dto.result.counts[name].errorMessage = PRIVATE;
  dto.result.equivalence.raw = PRIVATE;
  assertPartial(await execute({ response: mockResponse({ dto }) }), expected);
});
test('partial canonical historical leap-day metadata is preserved, not regenerated', async () => {
  const dto = partialFixture();
  dto.runId = 'railway_m2_production_night_2024-02-29';
  dto.result.updatedAt = '2024-02-29T00:01:00.000Z';
  dto.result.elapsedMs = 0;
  assertPartial(await execute({ response: mockResponse({ dto }) }), dto);
});

for (const contentType of ['application/json', 'Application/JSON', 'application/json; charset=utf-8',
  'application/problem+json', 'application/vnd.m2+json; profile="technical;v1"; charset="UTF-8"']) {
  test(`partial JSON content type accepts ${contentType}`, async () => {
    const dto = partialFixture();
    assertPartial(await execute({ response: mockResponse({ dto, headers: { 'content-type': contentType } }) }), dto);
  });
}
for (const contentType of [null, '', 'text/html', 'application/jsonp',
  'application/json; charset=latin1', 'application/json; charset=utf-8; charset=utf-8']) {
  test(`partial invalid content type ${String(contentType)} is exit 1 before read`, async () => {
    const response = mockResponse({ headers: contentType === null ? {} : { 'content-type': contentType } });
    assertFailure(await execute({ response }));
    assert.equal(response.stats.reads, 0);
    assert.equal(response.stats.cancels, 1);
  });
}
for (const length of ['-1', '1.5', '1e3', '+600', 'NaN', 'Infinity', '12,12', '',
  '32769', '9007199254740992']) {
  test(`partial invalid Content-Length ${JSON.stringify(length)}`, async () => {
    const response = mockResponse({ headers: { 'content-type': 'application/json', 'content-length': length } });
    assertFailure(await execute({ response }));
    assert.equal(response.stats.reads, 0);
    assert.equal(response.stats.cancels, 1);
  });
}
for (const delta of [-1, 0, 1]) {
  test(`partial Content-Length byte match delta=${delta}`, async () => {
    const dto = partialFixture();
    const bytes = encoder.encode(JSON.stringify(dto));
    const result = await execute({ response: mockResponse({ bytes,
      headers: { 'content-type': 'application/json', 'content-length': String(bytes.length + delta) } }) });
    if (delta === 0) assertPartial(result, dto);
    else assertFailure(result);
  });
}
for (const advertise of [false, true]) {
  test(`partial exactly 32768 bytes requires EOF (length header=${advertise})`, async () => {
    const dto = partialFixture();
    const bytes = encoder.encode(JSON.stringify(dto).padEnd(32768, ' '));
    assert.equal(bytes.length, 32768);
    const headers = { 'content-type': 'application/json' };
    if (advertise) headers['content-length'] = '32768';
    const response = mockResponse({ chunks: [bytes.subarray(0, 100), bytes.subarray(100)], headers });
    assertPartial(await execute({ response }), dto);
    assert.equal(response.stats.reads, 3);
  });
}
for (const split of [false, true]) {
  test(`partial 32769 bytes rejects overflow (split=${split})`, async () => {
    const bytes = encoder.encode(JSON.stringify(partialFixture()).padEnd(32769, ' '));
    const response = mockResponse({ chunks: split ? [bytes.subarray(0, 32768), bytes.subarray(32768)] : [bytes] });
    const result = await execute({ response });
    assertFailure(result);
    inspectRequest(result);
    assert.equal(response.stats.cancels, 1);
    assert.equal(response.stats.releases, 1);
    assert.equal(result.calls[0][1].signal.aborted, true);
  });
}
test('partial byte cap counts UTF-8 bytes, not character count', async () => {
  const text = JSON.stringify({ ...partialFixture(), extra: 'é'.repeat(17000) });
  assert.ok(text.length < 32768);
  assert.ok(encoder.encode(text).length > 32768);
  assertFailure(await execute({ response: mockResponse({ text }) }));
});
test('partial split multibyte UTF-8 extras are decoded but never logged', async () => {
  const dto = partialFixture();
  const bytes = encoder.encode(JSON.stringify({ ...dto, extra: `${PRIVATE} é💡` }));
  const position = bytes.indexOf(0xc3);
  const response = mockResponse({ chunks: [bytes.subarray(0, position + 1), bytes.subarray(position + 1)] });
  assertPartial(await execute({ response }), dto);
});
for (const [label, bytes] of [['invalid continuation', Uint8Array.of(0x7b, 0x22, 0xc3, 0x28)],
  ['truncated EOF', Uint8Array.of(0xe2, 0x82)], ['overlong', Uint8Array.of(0xc0, 0xaf)]]) {
  test(`partial fatal UTF-8 ${label}`, async () => {
    assertFailure(await execute({ response: mockResponse({ bytes }) }));
  });
}
for (const text of ['', ' ', '{', 'null', '[]', 'true', '123',
  JSON.stringify({ completion: 'partial', warningSources: ['rentabilidad'], error: PRIVATE, stack: SECRET }),
  `${JSON.stringify(partialFixture())} trailing`, `${JSON.stringify(partialFixture())}${JSON.stringify(partialFixture())}`]) {
  test(`partial malformed/raw JSON (${text.slice(0, 28)}) cannot succeed`, async () => {
    assertFailure(await execute({ response: mockResponse({ text }) }));
  });
}
for (const body of [null, {}, { getReader: undefined }]) {
  test(`partial missing readable stream ${String(body)}`, async () => {
    assertFailure(await execute({ response: mockResponse({ body }) }));
  });
}
for (const chunk of [null, {}, { done: 1 }, { done: false, value: 'not bytes' },
  { done: false, value: new Uint16Array([1]) }]) {
  test(`partial invalid reader result ${JSON.stringify(chunk)}`, async () => {
    assertFailure(await execute({ response: mockResponse({ read: async () => chunk }) }));
  });
}
test('partial complete JSON then invalid later byte cannot succeed before EOF', async () => {
  const response = mockResponse({ chunks: [encoder.encode(JSON.stringify(partialFixture())), Uint8Array.of(0xff)] });
  assertFailure(await execute({ response }));
  assert.equal(response.stats.reads, 2);
});
test('partial complete JSON followed by valid whitespace still consumes EOF', async () => {
  const dto = partialFixture();
  const response = mockResponse({ chunks: [new Uint8Array(), encoder.encode(JSON.stringify(dto)), encoder.encode(' \n'), new Uint8Array()] });
  assertPartial(await execute({ response }), dto);
  assert.equal(response.stats.reads, 5);
});
test('partial read rejection is sanitized and cleaned up', async () => {
  const response = mockResponse({ read: async () => { throw new Error(`${PRIVATE} ${SECRET} ${URL}`); } });
  assertFailure(await execute({ response }));
  assert.equal(response.stats.cancels, 1);
  assert.equal(response.stats.releases, 1);
});
test('partial transport rejection is exit 1, sanitized, no retry', async () => {
  const result = await execute({ fetch: async () => { throw new Error(`${PRIVATE} ${SECRET} ${URL}`); } });
  assertFailure(result, null);
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
});
test('partial transport ignores abort forever: total deadline settles locally', async () => {
  const result = await execute({ timeoutMs: 10, fetch: () => new Promise(() => {}) });
  assertFailure(result, null);
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
});
test('partial stalled reader and remote cancel cannot block total deadline', async () => {
  const response = mockResponse({ read: () => new Promise(() => {}), cancel: () => new Promise(() => {}) });
  const result = await execute({ timeoutMs: 10, response });
  assertFailure(result);
  inspectRequest(result);
  assert.equal(response.stats.cancels, 1);
  assert.equal(response.stats.releases, 1);
});
for (const size of ['normal', 32768]) {
  test(`partial complete valid JSON without EOF (${size}) never exits zero`, async () => {
    const json = JSON.stringify(partialFixture());
    const bytes = encoder.encode(size === 'normal' ? json : json.padEnd(size, ' '));
    const response = mockResponse({ read: count => count === 1
      ? Promise.resolve({ done: false, value: bytes }) : new Promise(() => {}) });
    const result = await execute({ response, timeoutMs: 10 });
    assertFailure(result);
    inspectRequest(result);
    assert.equal(response.stats.reads, 2);
    assert.equal(response.stats.cancels, 1);
  });
}
test('partial one monotonic deadline spans fetch and stream reading', async () => {
  let now = 0;
  const response = mockResponse({ read: async count => {
    now += 160000;
    return count === 1 ? { done: false, value: encoder.encode(JSON.stringify(partialFixture())) } : { done: true };
  } });
  const result = await execute({ response, performance: { now: () => now }, fetch: async () => {
    now = 160000;
    return response;
  } });
  assertFailure(result, 200, 320000);
  inspectRequest(result);
  assert.equal(response.stats.reads, 1);
});
test('partial deadline reached exactly at EOF is exit 1', async () => {
  let now = 0;
  const response = mockResponse({ read: async count => {
    if (count === 1) return { done: false, value: encoder.encode(JSON.stringify(partialFixture())) };
    now = 315000;
    return { done: true };
  } });
  const result = await execute({ response, performance: { now: () => now } });
  assertFailure(result, 200, 315000);
  assert.equal(result.calls[0][1].signal.aborted, true);
});
test('partial response after timeout is disposed, no late success or retry', async () => {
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
for (const [label, cancel] of [['rejects', () => Promise.reject(new Error(`${PRIVATE} ${SECRET}`))],
  ['throws', () => { throw new Error(`${PRIVATE} ${SECRET}`); }]]) {
  test(`partial cleanup cancel ${label} cannot leak or replace sanitized failure`, async () => {
    const response = mockResponse({ status: 302, cancel });
    assertFailure(await execute({ response }), 302);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(response.stats.cancels, 1);
  });
}
test('partial releaseLock error cannot leak or change valid publication summary', async () => {
  const dto = partialFixture();
  assertPartial(await execute({ response: mockResponse({ dto, releaseThrows: true }) }), dto);
});
test('partial native WHATWG Response/ReadableStream interop with no network', async () => {
  const dto = partialFixture();
  const bytes = encoder.encode(JSON.stringify(dto));
  const response = new Response(new ReadableStream({ start(controller) {
    controller.enqueue(bytes.subarray(0, 12));
    controller.enqueue(bytes.subarray(12));
    controller.close();
  } }), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(bytes.length) } });
  assertPartial(await execute({ response }), dto);
});


// Production-only additions. These tests still execute the unchanged file above;
// all credentials, clocks, responses and fn731 identifiers here are synthetic.
const FORBIDDEN_SECRET_KEYS = ['M2_STAGING_CRON_SECRET', 'M18_CRON_SECRET',
  'M18_STAGING_CRON_SECRET', 'M18_PRODUCTION_CRON_SECRET', 'CRON_SECRET',
  'RENTABILIDAD_STAGING_CRON_SECRET', 'RENTABILIDAD_CRON_SECRET'];

for (const [label, env] of [
  ...Object.keys(ENV).filter(key => key !== 'M2_PRODUCTION_CRON_SECRET')
    .map(key => [`pin ${key}`, { [key]: 'wrong' }]),
  ...[undefined, '', 'a'.repeat(15), 1234567890123456, `${SECRET}\r`, `${SECRET}\n`, 'aaaaaaaa\r\nbbbbbbbb']
    .map((value, index) => [`invalid Production secret ${index}`, { M2_PRODUCTION_CRON_SECRET: value }]),
  ['M18 fn731 service identity', { RAILWAY_SERVICE_NAME: 'm18-soporte-remoto-staging',
    RAILWAY_SERVICE_ID: '73100000-0000-4000-8000-000000000000', M18_CRON_SECRET: SECRET }],
  ['fn731 even with copied fn36 service name', { RAILWAY_SERVICE_ID: '73100000-0000-4000-8000-000000000000' }],
  ['Stage Bearer cannot substitute Production', { M2_PRODUCTION_CRON_SECRET: undefined,
    M2_STAGING_CRON_SECRET: SECRET, M18_CRON_SECRET: SECRET, CRON_SECRET: SECRET }],
]) {
  test(`Production config fails before every clock/fetch/Stage getter: ${label}`, async () => {
    const reads = { wall: 0, monotonic: 0, forbiddenSecret: 0 };
    const failWall = () => { reads.wall++; throw new Error(PRIVATE); };
    class NoWallClock {
      constructor() { failWall(); }
      static now() { return failWall(); }
      static parse() { return failWall(); }
    }
    const envDescriptors = Object.fromEntries(FORBIDDEN_SECRET_KEYS.map(key => [key, {
      get() { reads.forbiddenSecret++; throw new Error(PRIVATE); },
    }]));
    const result = await execute({ env, envDescriptors, Date: NoWallClock,
      performance: { now() { reads.monotonic++; throw new Error(PRIVATE); } },
      fetch() { assert.fail('configuration must fail before fetch'); } });
    assertFailure(result, null, null);
    assert.deepEqual(reads, { wall: 0, monotonic: 0, forbiddenSecret: 0 });
    assert.equal(result.calls.length, 0);
    assert.deepEqual(result.delays, []);
  });
}

test('Production success never reads any Stage/M18/legacy secret getter', async () => {
  let forbiddenReads = 0;
  const envDescriptors = Object.fromEntries(FORBIDDEN_SECRET_KEYS.map(key => [key, {
    get() { forbiddenReads++; throw new Error(PRIVATE); },
  }]));
  const result = await execute({ envDescriptors, response: mockResponse({ dto: fixture() }) });
  assert.equal(result.code, 0);
  assert.equal(forbiddenReads, 0);
  inspectRequest(result);
});

for (const key of ['invocation', 'requestedAt', 'manualFresh']) {
  for (const value of [null, false, 'manual-fresh', '2026-12-30T12:00:00.000Z']) {
    test(`Production DTO rejects Stage extra ${key}=${JSON.stringify(value)}`, async () => {
      const dto = fixture();
      dto[key] = value;
      const result = await execute({ response: mockResponse({ dto }) });
      assertFailure(result);
      inspectRequest(result);
    });
  }
}

test('Production rejects complete Stage manual30 envelope', async () => {
  const dto = fixture();
  dto.environment = 'staging';
  dto.runId = 'railway_m2_staging_night_manual_2026-12-30_margin_v1';
  dto.invocation = 'manual-fresh';
  dto.requestedAt = '2026-12-30T12:00:00.000Z';
  dto.manualFresh = true;
  dto.result.updatedAt = dto.requestedAt;
  assertFailure(await execute({ response: mockResponse({ dto }) }));
});
test('Production cannot accept manual30 runId by relabeling the environment', async () => {
  const dto = fixture();
  dto.runId = 'railway_m2_production_night_manual_2026-12-30_margin_v1';
  assertFailure(await execute({ response: mockResponse({ dto }) }));
});
test('December 30 is daily too: no mode/header selector and no automatic Date', async () => {
  const dto = fixture();
  dto.runId = 'railway_m2_production_night_2026-12-30';
  dto.result.updatedAt = '2026-12-30T12:00:00.000Z';
  const result = await execute({ response: mockResponse({ dto }), env: {
    MANUAL_DAY: '2026-12-30', MANUAL_SELECTOR: 'manual-fresh-2026-12-30-margin-v1',
    M2_NIGHT_INVOCATION: 'manual-fresh-2026-12-30-margin-v1',
  } });
  assert.equal(result.code, 0);
  assert.equal(result.summary.runId, dto.runId);
  assert.equal(Object.hasOwn(result.summary, 'invocationMode'), false);
  assert.equal(Object.hasOwn(result.summary, 'requestedAt'), false);
  inspectRequest(result);
});

test('requestDurationMs spans fetch, all bytes, EOF AND DTO validation, not engine elapsedMs', async () => {
  let now = 100;
  let validations = 0;
  let postValidationClockReads = 0;
  class ValidationDate extends Date {
    constructor(...args) {
      assert.ok(args.length > 0, 'no automatic date');
      super(...args);
    }
    toISOString() {
      now += 11;
      validations++;
      return super.toISOString();
    }
    static now() { assert.fail('no wall clock selector'); }
  }
  const dto = fixture();
  dto.result.elapsedMs = 9999;
  const bytes = encoder.encode(JSON.stringify(dto));
  const response = mockResponse({ read: async count => {
    now += count === 1 ? 23 : 31;
    return count === 1 ? { done: false, value: bytes } : { done: true };
  } });
  const result = await execute({ response, Date: ValidationDate,
    performance: { now() {
      if (validations === 2) postValidationClockReads++;
      return now;
    } },
    fetch: async () => { now += 17; return response; } });
  assert.equal(result.code, 0);
  assert.equal(validations, 2, 'runId and timestamp validated before measurement');
  assert.equal(result.summary.requestDurationMs, 17 + 23 + 31 + 11 * validations);
  assert.equal(result.summary.elapsedMs, 9999, 'native engine elapsed preserved separately');
  assert.notEqual(result.summary.requestDurationMs, result.summary.elapsedMs);
  assert.equal(postValidationClockReads, 3,
    'post-validation deadline + single measurement + outer deadline; no finally remeasurement');
  inspectRequest(result);
  assert.deepEqual(response.stats, { reads: 2, cancels: 0, releases: 1, locks: 1 });
});

test('failed DTO still measures through EOF and rejected validation', async () => {
  let now = 0;
  const dto = fixture();
  dto.result.counts.crm.ready = -1;
  const bytes = encoder.encode(JSON.stringify(dto));
  const response = mockResponse({ read: async count => {
    now += 19;
    return count === 1 ? { done: false, value: bytes } : { done: true };
  } });
  const result = await execute({ response, performance: { now: () => now },
    fetch: async () => { now += 13; return response; } });
  assertFailure(result, 200, 13 + 19 * 2);
  assert.deepEqual(response.stats, { reads: 2, cancels: 0, releases: 1, locks: 1 });
  assert.equal(result.calls[0][1].signal.aborted, true);
});

test('request duration is captured once even when fetch rejects', async () => {
  let now = 0;
  let clockReads = 0;
  const result = await execute({ performance: { now() { clockReads++; return now; } },
    fetch: async () => { now = 47; throw new Error(`${PRIVATE} ${SECRET} ${URL}`); } });
  assertFailure(result, null, 47);
  assert.equal(clockReads, 4, 'start, pre-fetch deadline, fetch start, single failure measurement');
  inspectRequest(result);
  assert.equal(result.calls[0][1].signal.aborted, true);
});

for (const measurement of ['throws', 'negative', 'NaN', 'unsafe']) {
  test(`measurement failure ${measurement} is sanitized, measured once, cleanup still runs`, async () => {
    let clockReads = 0;
    const response = mockResponse({ status: 302 });
    const result = await execute({ response, performance: { now() {
      clockReads++;
      // start, pre-fetch deadline, fetch start, post-fetch deadline, measurement
      if (clockReads !== 5) return 0;
      if (measurement === 'throws') throw new Error(`${PRIVATE} ${SECRET}`);
      if (measurement === 'negative') return -1;
      if (measurement === 'NaN') return NaN;
      return Number.MAX_SAFE_INTEGER + 1;
    } } });
    assertFailure(result, 302, null);
    assert.equal(clockReads, 5, 'failed measurement is never retried');
    assert.equal(response.stats.cancels, 1);
    assert.equal(response.stats.reads, 0);
    assert.equal(result.calls[0][1].signal.aborted, true);
    inspectRequest(result);
  });
}


test('Margen 1/1 is not a binary global publication, never ready or partial success', async () => {
  const dto = partialFixture();
  dto.result.counts.rentabilidad = { ready: 1, error: 1 };
  await rejectDto(dto);
  const ready = fixture();
  ready.result.counts.rentabilidad = { ready: 1, error: 1 };
  await rejectDto(ready);
});
for (const population of [2, 11, 29]) {
  test(`Production partial proof is population-derived, not fixed 7/42: P=${population}`, async () => {
    const dto = partialFixture({ population, crmReady: population - 1,
      failedGlobals: ['rentabilidad', 'decisions'] });
    assert.equal(dto.result.equivalence.checked, 6 * population);
    assert.notEqual(dto.result.equivalence.checked, 42);
    assertPartial(await execute({ response: mockResponse({ dto }) }), dto);
  });
}
for (const key of ['invocation', 'requestedAt', 'manualFresh']) {
  test(`Production partial rejects even null Stage-only envelope field ${key}`, async () => {
    const dto = partialFixture();
    dto[key] = null;
    await rejectDto(dto);
  });
}
test('partial request duration remains separate from engine, state:error and proof are preserved', async () => {
  let now = 0;
  const dto = partialFixture({ population: 11, crmReady: 4,
    failedGlobals: ['rentabilidad', 'decisions'] });
  dto.result.elapsedMs = 12345;
  const bytes = encoder.encode(JSON.stringify(dto));
  const response = mockResponse({ read: async count => {
    now += 41;
    return count === 1 ? { done: false, value: bytes } : { done: true };
  } });
  const result = await execute({ response, performance: { now: () => now },
    fetch: async () => { now += 29; return response; } });
  assert.equal(result.code, 0);
  assert.equal(result.summary.state, 'error');
  assert.deepEqual(result.summary, { ...originalSummary(dto, 200),
    requestDurationMs: 29 + 41 * 2, completion: 'partial', warningSources: dto.warningSources });
  assert.notEqual(result.summary.requestDurationMs, result.summary.elapsedMs);
  inspectRequest(result);
});
