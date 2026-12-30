'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
// Actual canonical artifact, never replaced/rewritten/imported; no real fetch/env/SQL.
const runnerPath = path.resolve(__dirname, '../scripts/m2-dashboard-night-railway.cjs');
const compiled = new vm.Script(fs.readFileSync(runnerPath, 'utf8'), { filename: runnerPath });
const SOURCES = ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions', 'crm'];
const SELECTOR = 'manual-fresh-2026-12-30-margin-v1';
const RUN_ID = 'railway_m2_staging_night_manual_2026-12-30_margin_v1';
const NOW = '2026-12-30T15:01:02.123Z';
const SECRET = 'synthetic-fresh-only-secret-DO-NOT-LOG';
const PRIVATE = 'PRIVATE_FRESH_REMOTE_MARKER';
const URL = 'https://staging.internetoperadores.com/api/cron/m2-dashboard-night';
const BASE_KEYS = ['invocation', 'environment', 'httpStatus', 'state', 'runId', 'counts', 'updatedAt', 'equivalence', 'elapsedMs'];
const ENV = Object.freeze({ RAILWAY_PROJECT_ID: 'f752149b-1951-4fca-9c88-2a3e48f7a58f',
  RAILWAY_ENVIRONMENT_ID: '4bd2e2a7-cb20-49a9-81fb-f7ec7c656c27', RAILWAY_ENVIRONMENT_NAME: 'staging-m18',
  RAILWAY_SERVICE_NAME: 'm2-dashboard-night-staging', M2_STAGING_CRON_SECRET: SECRET });
const encoder = new TextEncoder();
function fixedDate(iso, stats) {
  return class extends Date {
    constructor(...args) { super(...(args.length ? args : [iso])); if (!args.length) stats.clock++; }
    static now() { stats.clock++; return Date.parse(iso); }
  };
}
function fixture({ manual = true, state = 'ready', partial = false } = {}) {
  const updatedAt = manual ? NOW : '2026-12-29T00:01:00.000Z';
  const dto = { version: 1, operation: 'm2-dashboard-night', environment: 'staging',
    runId: manual ? RUN_ID : 'railway_m2_staging_night_2026-12-29',
    result: { state: partial ? 'error' : state,
      counts: Object.fromEntries(SOURCES.map(source => [source, { ready: 1, error: 0 }])),
      updatedAt, equivalence: { checked: 6, matched: 6, differences: [] }, elapsedMs: 101 },
    ...(manual ? { invocation: 'manual-fresh', requestedAt: NOW } : {}) };
  if (partial) {
    dto.result.counts.crm = { ready: 7, error: 0 };
    dto.result.counts.rentabilidad = { ready: 0, error: 1 };
    dto.result.equivalence = { checked: 42, matched: 35, differences: ['rentabilidad'] };
    dto.completion = 'partial'; dto.warningSources = ['rentabilidad'];
  }
  return dto;
}
function response(options = {}) {
  const bytes = options.bytes ?? encoder.encode(Object.hasOwn(options, 'text') ? options.text : JSON.stringify(options.dto ?? fixture()));
  const chunks = options.chunks ?? [bytes];
  const stats = { reads: 0, cancels: 0, releases: 0 };
  let index = 0;
  const reader = { async read() { stats.reads++; if (options.read) return options.read(stats.reads);
    return index === chunks.length ? { done: true } : { done: false, value: chunks[index++] }; },
    cancel() { stats.cancels++; return options.cancel ? options.cancel() : Promise.resolve(); },
    releaseLock() { stats.releases++; } };
  return { status: options.status ?? 200,
    headers: new Headers(options.headers ?? { 'content-type': 'application/json' }),
    body: Object.hasOwn(options, 'body') ? options.body : { getReader: () => reader, cancel: reader.cancel }, stats, bytes };
}
async function execute(options = {}) {
  const remote = options.response ?? response();
  const stats = { clock: 0 }, calls = [], logs = [], timers = new Set(), delays = [];
  const proc = { env: { ...ENV, ...options.env }, exitCode: undefined };
  const sandbox = { process: proc, Date: options.Date ?? fixedDate(options.iso ?? NOW, stats),
    ...(options.Intl ? { Intl: options.Intl } : {}),
    console: Object.fromEntries(['log', 'warn', 'error', 'info', 'debug'].map(level => [level, (...args) => logs.push({ level, args })])),
    fetch: (...args) => { calls.push(args); return options.fetch ? options.fetch(...args) : Promise.resolve(remote); },
    AbortController, TextDecoder, Uint8Array, performance: options.performance ?? performance,
    setTimeout(callback, ms) { delays.push(ms); let timer; timer = setTimeout(() => { timers.delete(timer); callback(); }, options.timeoutMs ?? ms); timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); } };
  let watchdog;
  try {
    const promise = compiled.runInContext(vm.createContext(sandbox), { timeout: 1000 });
    assert.equal(typeof promise?.then, 'function');
    await Promise.race([promise, new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error('Synthetic runner stalled')), 2000); })]);
    assert.equal(timers.size, 0);
  } finally { clearTimeout(watchdog); for (const timer of timers) clearTimeout(timer); }
  assert.equal(logs.length, 1); assert.equal(logs[0].level, 'log'); assert.equal(logs[0].args.length, 1);
  const output = logs[0].args[0], summary = JSON.parse(output);
  for (const forbidden of [SECRET, PRIVATE, URL, 'Bearer ', 'Authorization', 'stack', 'content-type']) assert.equal(output.includes(forbidden), false);
  assert.ok(calls.length <= 1);
  const keys = [...BASE_KEYS, ...(Object.hasOwn(summary, 'invocationMode') ? ['invocationMode', 'requestedAt', 'requestDurationMs'] : []),
    ...(Object.hasOwn(summary, 'completion') ? ['completion', 'warningSources'] : [])];
  assert.deepEqual(Object.keys(summary).sort(), keys.sort(), 'exact technical log allowlist');
  return { code: proc.exitCode, summary, output, calls, remote, stats, delays };
}
function inspect(result, manual = true) {
  assert.equal(result.calls.length, 1);
  const [url, options] = result.calls[0];
  assert.equal(url, URL); assert.equal(options.method, 'POST'); assert.equal(options.redirect, 'manual');
  assert.equal(options.credentials, 'omit'); assert.equal(options.cache, 'no-store'); assert.ok(options.signal instanceof AbortSignal);
  assert.equal(Object.hasOwn(options, 'body'), false);
  assert.deepEqual(Object.keys(options.headers).sort(), ['Authorization', 'Accept', 'Content-Length', ...(manual ? ['X-M2-Night-Invocation'] : [])].sort());
  assert.equal(options.headers.Authorization, `Bearer ${SECRET}`); assert.equal(options.headers.Accept, 'application/json');
  assert.equal(options.headers['Content-Length'], '0');
  if (manual) assert.equal(options.headers['X-M2-Night-Invocation'], SELECTOR);
  assert.deepEqual(result.delays, [315000]);
  assert.equal(result.stats.clock, 1, 'one local mode-selection clock');
  if (manual) { assert.equal(result.summary.invocationMode, 'manual-fresh'); assert.ok(Number.isSafeInteger(result.summary.requestDurationMs)); assert.ok(result.summary.requestDurationMs >= 0); }
  else for (const key of ['invocationMode', 'requestedAt', 'requestDurationMs']) assert.equal(Object.hasOwn(result.summary, key), false);
}
function failure(result, status = 200) {
  assert.equal(result.code, 1); assert.equal(result.summary.httpStatus, status);
  for (const key of ['runId', 'counts', 'updatedAt', 'equivalence', 'elapsedMs']) assert.equal(result.summary[key], null);
  assert.equal(result.summary.state, 'error'); assert.equal(Object.hasOwn(result.summary, 'completion'), false);
}
function projected(dto, status, duration) {
  return { invocation: 'RAILWAY_FUNCTION', environment: 'staging', httpStatus: status,
    state: dto.result.state, runId: dto.runId, counts: dto.result.counts, updatedAt: dto.result.updatedAt,
    equivalence: dto.result.equivalence, elapsedMs: dto.result.elapsedMs,
    ...(dto.invocation ? { invocationMode: 'manual-fresh', requestedAt: dto.requestedAt, requestDurationMs: duration } : {}),
    ...(dto.completion ? { completion: dto.completion, warningSources: dto.warningSources } : {}) };
}
test('canonical manual source selects fixed header, fresh server id/time and engine elapsed, no raw extras', async () => {
  let tick = 999;
  const dto = fixture(); dto.raw = PRIVATE; dto.result.raw = SECRET;
  const remote = response({ dto, read: async count => { tick += count === 1 ? 10.4 : 1.9;
    return count === 1 ? { done: false, value: encoder.encode(JSON.stringify(dto)) } : { done: true }; } });
  const result = await execute({ response: remote, performance: { now: () => tick }, fetch: async () => { tick += 7.5; return remote; } });
  assert.equal(result.code, 0); inspect(result);
  assert.equal(result.summary.requestDurationMs, 19);
  assert.equal(result.summary.elapsedMs, 101, 'native engine duration must never become request duration');
  assert.deepEqual(result.summary, projected(fixture(), 200, 19));
  assert.deepEqual(remote.stats, { reads: 2, cancels: 0, releases: 1 });
});
test('genuine manual partial keeps native error 35/42 and source warning, exit 0', async () => {
  const dto = fixture({ partial: true }), result = await execute({ response: response({ dto }) });
  assert.equal(result.code, 0); inspect(result);
  assert.deepEqual(result.summary, projected(dto, 200, result.summary.requestDurationMs));
  assert.equal(result.summary.state, 'error'); assert.equal(result.summary.equivalence.checked, 42); assert.equal(result.summary.equivalence.matched, 35);
});
for (const [state, status] of [['ready', 200], ['busy', 409], ['forbidden', 403], ['pending', 503], ['error', 503]]) {
  for (const stamp of ['fresh', 'null']) test(`manual ${state} ${stamp} native timestamp status ${status}`, async () => {
    const dto = fixture({ state }); if (stamp === 'null') { dto.result.updatedAt = null; if (state === 'ready') { failure(await execute({ response: response({ dto, status }) }), status); return; } }
    const result = await execute({ response: response({ dto, status }) });
    assert.equal(result.code, state === 'ready' ? 0 : 2); inspect(result); assert.equal(result.summary.state, state); assert.equal(result.summary.requestedAt, NOW);
  });
}
for (const [label, mutate] of [
  ['daily runId', dto => { dto.runId = 'railway_m2_staging_night_2026-12-30'; }],
  ['id suffix', dto => { dto.runId += '_extra'; }], ['id wrong version', dto => { dto.runId = RUN_ID.replace('_v1', '_v2'); }],
  ['id wrong date', dto => { dto.runId = RUN_ID.replace('12-30', '12-31'); }], ['id case', dto => { dto.runId = RUN_ID.toUpperCase(); }],
  ['invocation missing', dto => { delete dto.invocation; }], ['invocation null', dto => { dto.invocation = null; }],
  ['invocation daily', dto => { dto.invocation = 'night'; }], ['invocation case', dto => { dto.invocation = 'MANUAL-FRESH'; }],
  ['requestedAt missing', dto => { delete dto.requestedAt; }], ['requestedAt null', dto => { dto.requestedAt = null; }],
  ['requestedAt noncanonical', dto => { dto.requestedAt = '2026-12-30T15:01:02Z'; }],
  ['requestedAt invalid', dto => { dto.requestedAt = '2026-02-30T15:01:02.123Z'; }],
  ['requestedAt Madrid 29', dto => { dto.requestedAt = '2026-12-29T22:59:59.999Z'; dto.result.updatedAt = dto.requestedAt; }],
  ['requestedAt Madrid 31', dto => { dto.requestedAt = '2026-12-30T23:00:00.000Z'; dto.result.updatedAt = dto.requestedAt; }],
  ['updatedAt replay 03:47', dto => { dto.result.updatedAt = '2026-12-30T03:47:00.000Z'; }],
  ['updatedAt next millisecond', dto => { dto.result.updatedAt = '2026-12-30T15:01:02.124Z'; }],
]) test(`manual strict mode validation: ${label} even HTTP200`, async () => {
  const dto = fixture(); mutate(dto); const result = await execute({ response: response({ dto }) }); failure(result); inspect(result);
  assert.equal(result.summary.requestedAt, null, 'only validated metadata may be logged');
});
for (const iso of ['2026-12-29T23:00:00.000Z', '2026-12-30T22:59:59.999Z']) test(`AUTO Madrid day30 edge ${iso}`, async () => {
  const dto = fixture(); dto.requestedAt = iso; dto.result.updatedAt = iso;
  const result = await execute({ iso, response: response({ dto }) }); assert.equal(result.code, 0); inspect(result); assert.equal(result.summary.requestedAt, iso);
});
test('requestedAt is canonical server clock, not required to equal runner clock', async () => {
  const dto = fixture(); dto.requestedAt = '2026-12-30T15:01:03.321Z'; dto.result.updatedAt = dto.requestedAt;
  const result = await execute({ response: response({ dto }) }); assert.equal(result.code, 0); inspect(result); assert.equal(result.summary.requestedAt, dto.requestedAt);
});
for (const iso of ['2026-12-29T22:59:59.999Z', '2026-12-30T23:00:00.000Z', '2026-12-31T12:00:00.000Z', '2027-01-01T00:00:00.000Z']) {
  test(`AUTO daily outside Madrid30 preserves original matcher/summary ${iso}`, async () => {
    const dto = fixture({ manual: false }), result = await execute({ iso, response: response({ dto }) }); assert.equal(result.code, 0); inspect(result, false);
    assert.deepEqual(result.summary, projected(dto, 200));
  });
}
for (const [label, mutate] of [['manual fixed id', dto => { dto.runId = RUN_ID; }],
  ['invocation only', dto => { dto.invocation = 'manual-fresh'; }], ['requestedAt only', dto => { dto.requestedAt = NOW; }],
  ['null invocation', dto => { dto.invocation = null; }], ['null requestedAt', dto => { dto.requestedAt = null; }]]) {
  test(`daily mode strictly rejects manual metadata ${label}`, async () => {
    const dto = fixture({ manual: false }); mutate(dto); const result = await execute({ iso: '2026-12-31T12:00:00.000Z', response: response({ dto }) }); failure(result); inspect(result, false);
  });
}
for (const [label, mutate] of [
  ['partial stale replay', dto => { dto.result.updatedAt = '2026-12-30T03:47:00.000Z'; }],
  ['partial unrelated mismatch', dto => { dto.result.equivalence.matched = 34; }],
  ['partial warning omitted', dto => { dto.warningSources = []; }],
  ['partial warning duplicate', dto => { dto.warningSources = ['rentabilidad', 'rentabilidad']; }],
  ['partial warning wrong', dto => { dto.warningSources = ['finance']; }],
  ['partial difference extra', dto => { dto.result.equivalence.differences.push('finance'); }],
  ['partial global duplicate', dto => { dto.result.counts.finance.ready = 2; }],
  ['partial population wrong', dto => { dto.result.counts.crm.ready = 8; }],
  ['partial no marker', dto => { delete dto.completion; delete dto.warningSources; }],
  ['partial ready false', dto => { dto.result.state = 'ready'; }],
]) test(`manual partial strict original proof: ${label}`, async () => {
  const dto = fixture({ partial: true }); mutate(dto); const result = await execute({ response: response({ dto }) }); failure(result); inspect(result);
});
for (const [key, value] of Object.entries(ENV)) for (const wrong of [undefined, 'wrong', `${value}\n`]) {
  test(`pins/secret fail before fetch and clock ${key}/${String(wrong)}`, async () => {
    const result = await execute({ env: { [key]: wrong } }); failure(result, null);
    assert.equal(result.calls.length, 0); assert.equal(result.stats.clock, 0); assert.deepEqual(result.delays, []);
  });
}
for (const iso of ['invalid', '', '2026-99-99']) test(`invalid clock fail closed before fetch ${JSON.stringify(iso)}`, async () => {
  const result = await execute({ iso }); failure(result, null); assert.equal(result.calls.length, 0); assert.deepEqual(result.delays, []);
});
test('throwing local clock fails closed before fetch', async () => {
  const result = await execute({ Date: class extends Date { constructor() { throw new Error(PRIVATE); } } }); failure(result, null); assert.equal(result.calls.length, 0);
});
for (const parts of [[], [{ type: 'year', value: '2026' }],
  [{ type: 'year', value: '2026' }, { type: 'month', value: '12' }, { type: 'day', value: '32' }],
  [{ type: 'year', value: '2026' }, { type: 'month', value: '12' }, { type: 'day', value: '30' }, { type: 'day', value: '31' }]]) {
  test(`unknown/invalid Madrid calendar is not fallback manual/daily: ${JSON.stringify(parts)}`, async () => {
    const result = await execute({ Intl: { DateTimeFormat: class { formatToParts() { return parts; } } } }); failure(result, null); assert.equal(result.calls.length, 0);
  });
}
for (const status of [301, 302, 303, 307, 308, 400, 401, 404, 500, 504]) test(`manual unsupported status ${status} no read/retry`, async () => {
  const remote = response({ status, text: `${SECRET} ${PRIVATE}`, headers: { 'content-type': 'text/html', location: URL } });
  const result = await execute({ response: remote }); failure(result, status); inspect(result); assert.equal(remote.stats.reads, 0); assert.equal(remote.stats.cancels, 1);
});
for (const contentType of ['', 'text/html', 'application/jsonp', 'application/json; charset=utf-16', 'application/json; charset=utf-8; charset=utf-8']) {
  test(`manual invalid content type ${contentType}`, async () => { const result = await execute({ response: response({ headers: { 'content-type': contentType } }) }); failure(result); inspect(result); });
}
for (const size of [32768, 32769]) test(`manual response cap size ${size}`, async () => {
  const result = await execute({ response: response({ text: JSON.stringify(fixture()).padEnd(size, ' ') }) });
  assert.equal(result.code, size === 32768 ? 0 : 1); inspect(result);
});
for (const bytes of [Uint8Array.of(0xff), Uint8Array.of(0xe2, 0x82)]) test(`manual fatal UTF8 ${Array.from(bytes)}`, async () => {
  failure(await execute({ response: response({ bytes }) }));
});
for (const length of ['-1', '1.5', '1e3', '32769', '0']) test(`manual Content-Length invalid/mismatch ${length}`, async () => {
  failure(await execute({ response: response({ headers: { 'content-type': 'application/json', 'content-length': length } }) }));
});
test('manual complete valid bytes without EOF are failure, duration includes stalled read', async () => {
  const bytes = encoder.encode(JSON.stringify(fixture()));
  const remote = response({ read: count => count === 1 ? Promise.resolve({ done: false, value: bytes }) : new Promise(() => {}), cancel: () => new Promise(() => {}) });
  const result = await execute({ response: remote, timeoutMs: 10 }); failure(result); inspect(result);
  assert.equal(remote.stats.reads, 2); assert.equal(remote.stats.cancels, 1); assert.equal(remote.stats.releases, 1);
});
test('manual JSON followed by invalid byte never publishes early success', async () => {
  failure(await execute({ response: response({ chunks: [encoder.encode(JSON.stringify(fixture())), Uint8Array.of(0xff)] }) }));
});
test('manual native transport exception sanitized, failure duration measured and no retry', async () => {
  let tick = 100;
  const result = await execute({ performance: { now: () => tick }, fetch: async () => { tick += 45.9; throw new Error(`${PRIVATE} ${SECRET}`); } });
  failure(result, null); inspect(result); assert.equal(result.summary.requestDurationMs, 45); assert.equal(result.summary.requestedAt, null);
});
test('manual ignored abort still settles at one fixed total deadline', async () => {
  const result = await execute({ timeoutMs: 10, fetch: () => new Promise(() => {}) }); failure(result, null); inspect(result); assert.equal(result.calls[0][1].signal.aborted, true);
});
test('manual deadline at EOF stays failure, no late projection or elapsed overwrite', async () => {
  let tick = 0;
  const remote = response({ read: async count => { if (count === 1) return { done: false, value: encoder.encode(JSON.stringify(fixture())) }; tick = 315000; return { done: true }; } });
  const result = await execute({ response: remote, performance: { now: () => tick } }); failure(result); inspect(result); assert.equal(result.summary.requestDurationMs, 315000);
});
test('manual late response cleanup produces no second log, retry or late success', async () => {
  let resolve;
  const result = await execute({ timeoutMs: 10, fetch: () => new Promise(value => { resolve = value; }) }); failure(result, null); inspect(result);
  const remote = response(); resolve(remote); await new Promise(done => setImmediate(done)); assert.equal(remote.stats.cancels, 1); assert.equal(remote.stats.reads, 0);
});
test('manual env has no mode/time/id/destination override authority', async () => {
  const result = await execute({ env: { TZ: 'Pacific/Auckland', RUN_ID: PRIVATE, M2_NIGHT_INVOCATION: 'daily', M2_NIGHT_DATE: '2026-12-29',
    M2_DASHBOARD_NIGHT_URL: 'https://example.invalid', M2_DASHBOARD_NIGHT_RETRIES: '10', M2_DASHBOARD_NIGHT_TIMEOUT_MS: '1' } });
  assert.equal(result.code, 0); inspect(result);
});
