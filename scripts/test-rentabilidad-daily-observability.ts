import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import {
  createDailyObservation, dailyCorrelationId, classifyDailyError,
  DAILY_CORRELATION_HEADER, DAILY_SERVER_PHASES, DAILY_OBSERVATION_CODES,
} from '../lib/rentabilidad/daily-observability';

// This suite only evaluates the client inside an isolated VM. It never launches
// the real invoker, loads .env files, reaches a network or imports application DB code.
const source = readFileSync(new URL('./run-rentabilidad-staging-daily.cjs', import.meta.url), 'utf8');
const URL_FIXED = 'https://staging.internetoperadores.com/api/cron/rentabilidad-daily';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SECRET = 'SYNTHETIC_ONLY_SECRET_NEVER_LOG';
const LEAK = 'SYNTHETIC_SENSITIVE_UPSTREAM_TOKEN';
const LEAK_URL = 'https://private.invalid/?token=SYNTHETIC_SENSITIVE_UPSTREAM_TOKEN';
const baseData = () => ({
  month: '2026-11', currentMonth: '2026-12', projection: { version: 14 },
  currentProjection: { version: 10 }, close: { version: 1 },
  isp: { estado: 'COMPLETADO', rows: 0 }, alerts: 3,
});

type Harness = {
  env?: Record<string, string | undefined>;
  data?: unknown;
  text?: unknown;
  status?: unknown;
  contentType?: unknown;
  fetchError?: unknown;
  headerError?: unknown;
  bodyError?: unknown;
};
async function invoke(options: Harness = {}) {
  const stdout: string[] = [], stderr: string[] = [];
  const calls: { url: string; options: any }[] = [];
  const timeouts: number[] = [];
  const signal = Object.freeze({ syntheticSignal: true });
  const process = { env: {
    RENTABILIDAD_SCHEDULER_TARGET: 'staging', RENTABILIDAD_STAGING_CRON_SECRET: SECRET,
    ...options.env,
  }, exitCode: 0 };
  let bodyReads = 0, headerReads = 0;
  const own = (key: keyof Harness) => Object.hasOwn(options, key);
  const context = vm.createContext({
    process, URL, Buffer, Date,
    require(id: string) {
      assert.equal(id, 'node:crypto', 'no other client dependencies may be loaded');
      return { randomUUID };
    },
    AbortSignal: { timeout(ms: number) { timeouts.push(ms); return signal; } },
    console: {
      log(line: string) { assert.equal(typeof line, 'string'); stdout.push(line); },
      error(line: string) { assert.equal(typeof line, 'string'); stderr.push(line); },
    },
    async fetch(url: unknown, request: any) {
      calls.push({ url: String(url), options: request });
      if (own('fetchError')) throw options.fetchError;
      return {
        status: own('status') ? options.status : 200,
        headers: { get(name: string) {
          headerReads++;
          assert.equal(name, 'content-type', 'no raw or correlation response headers are read');
          if (own('headerError')) throw options.headerError;
          return own('contentType') ? options.contentType : 'application/json; charset=utf-8';
        } },
        async text() {
          bodyReads++;
          if (own('bodyError')) throw options.bodyError;
          return own('text') ? options.text : JSON.stringify(own('data') ? options.data : baseData());
        },
      };
    },
  });
  await vm.runInContext(source, context, { filename: 'synthetic-staging-daily.cjs', timeout: 1000 });
  const lines = [...stdout, ...stderr];
  assert.equal(lines.length, 1, 'exactly one terminal JSON record, not retries or raw console errors');
  const records = lines.map(line => JSON.parse(line));
  const serialized = lines.join('\n');
  for (const forbidden of [SECRET, LEAK, LEAK_URL, URL_FIXED, 'Authorization', 'Bearer ', 'stack', 'message']) {
    assert.equal(serialized.includes(forbidden), false, `logs must not include ${forbidden}`);
  }
  for (const record of records) {
    assert.match(record.correlationId, UUID);
    assert.ok(['fetch', 'headers', 'body', 'parse', 'validate'].includes(record.phase));
    assert.ok(Number.isFinite(record.durationMs) && record.durationMs >= 0);
    assert.equal(record.event, 'rentabilidad_daily');
    assert.equal(record.side, 'client');
  }
  assert.ok(calls.length <= 1, 'never retries');
  return { stdout, stderr, records, calls, timeouts, signal, code: process.exitCode, bodyReads, headerReads };
}

function failed(result: Awaited<ReturnType<typeof invoke>>, phase: string, code: string) {
  assert.equal(result.code, 1);
  assert.equal(result.stdout.length, 0);
  assert.equal(result.stderr.length, 1);
  assert.equal(result.records[0].result, 'failed');
  assert.equal(result.records[0].phase, phase);
  assert.equal(result.records[0].code, code);
}

test('CLI: un único GET Bearer a URL exacta, redirect manual, timeout 330000 y UUID opaco', async () => {
  const result = await invoke();
  assert.equal(result.code, 0);
  assert.equal(result.calls.length, 1);
  assert.deepEqual(result.timeouts, [330_000]);
  const call = result.calls[0];
  assert.equal(call.url, URL_FIXED);
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.redirect, 'manual');
  assert.equal(call.options.signal, result.signal);
  assert.equal(call.options.headers.Authorization, `Bearer ${SECRET}`);
  assert.equal(call.options.headers.Accept, 'application/json');
  assert.equal(call.options.headers[DAILY_CORRELATION_HEADER], result.records[0].correlationId);
  assert.deepEqual(Object.keys(call.options.headers).sort(), ['Accept', 'Authorization', DAILY_CORRELATION_HEADER].sort());
  assert.equal(result.bodyReads, 1);
  assert.equal(result.stderr.length, 0);
  assert.equal(result.records[0].code, 'STAGING_DAILY_OK');
  assert.equal(result.records[0].phase, 'validate');
  assert.equal(result.records[0].previousVersion, 14);
  assert.equal(result.records[0].currentVersion, 10);
  assert.equal(result.records[0].closeVersion, 1);
  assert.equal(result.records[0].scheduler, 'MANUS_SCHEDULE');
  assert.equal(result.records[0].notifications, 'PANEL_ONLY');
  assert.equal(result.records[0].errorClass, null);
  assert.equal(result.records[0].causeCode, null);
  const second = await invoke();
  assert.notEqual(result.records[0].correlationId, second.records[0].correlationId);
});

test('CLI: exits 0 para COMPLETADO/PROVISIONAL y 2 para origen bloqueado, parcial o desconocido', async () => {
  for (const state of ['COMPLETADO', 'PROVISIONAL', 'BLOQUEADO', 'PARCIAL', 'ERROR', 'REVISION', LEAK, null]) {
    const data = { ...baseData(), isp: { estado: state, rows: 0 }, sensitive: LEAK };
    const result = await invoke({ data });
    const ok = state === 'COMPLETADO' || state === 'PROVISIONAL';
    assert.equal(result.code, ok ? 0 : 2);
    assert.equal(result.stderr.length, 0);
    assert.equal(result.records[0].result, ok ? 'ok' : 'blocked');
    assert.equal(result.records[0].code, ok ? 'STAGING_DAILY_OK' : 'STAGING_DAILY_SOURCE_BLOCKED');
  }
});

test('CLI: target/secreto maliciosos rechazados sin HTTP y con códigos genéricos de configuración', async () => {
  for (const target of [undefined, 'production', LEAK_URL, `staging\n${LEAK}`]) {
    const result = await invoke({ env: { RENTABILIDAD_SCHEDULER_TARGET: target } });
    failed(result, 'validate', 'STAGING_TARGET_REQUIRED');
    assert.equal(result.calls.length, 0);
  }
  for (const secret of [undefined, '', 'short', `${SECRET}\r\nX-Injected: ${LEAK}`]) {
    const result = await invoke({ env: { RENTABILIDAD_STAGING_CRON_SECRET: secret } });
    failed(result, 'validate', 'CRON_ENV_REQUIRED');
    assert.equal(result.calls.length, 0);
  }
});

test('CLI: errores fetch sanitizan clase/causa sin usar mensajes ni stacks, tampoco tokens uppercase', async () => {
  const cases = [
    { error: Object.assign(new TypeError(LEAK_URL), { cause: { code: 'ECONNRESET', message: LEAK } }), name: 'TypeError', cause: 'ECONNRESET' },
    { error: Object.assign(new Error(LEAK), { name: 'TimeoutError', cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }), name: 'TimeoutError', cause: 'UND_ERR_HEADERS_TIMEOUT' },
    { error: Object.assign(new Error(LEAK), { name: 'AbortError', code: 'ABORT_ERR' }), name: 'AbortError', cause: 'ABORT_ERR' },
    { error: Object.assign(new TypeError(LEAK), { code: 'ERR_INVALID_CHAR' }), name: 'TypeError', cause: 'ERR_INVALID_CHAR' },
    { error: Object.assign(new Error(LEAK), { name: LEAK, code: LEAK, cause: { code: LEAK } }), name: 'UnknownError', cause: null },
    { error: new Error('STAGING_DAILY_HTTP_401'), name: 'Error', cause: null },
    { error: LEAK, name: 'UnknownError', cause: null },
    { error: null, name: 'UnknownError', cause: null },
    { error: undefined, name: null, cause: null },
    { error: new Proxy({}, { get() { throw new Error(LEAK); } }), name: 'UnknownError', cause: null },
  ];
  for (const item of cases) {
    const result = await invoke({ fetchError: item.error });
    failed(result, 'fetch', 'STAGING_DAILY_REQUEST_FAILED');
    assert.equal(result.calls.length, 1);
    assert.equal(result.records[0].errorClass, item.name);
    assert.equal(result.records[0].causeCode, item.cause);
    assert.equal(result.bodyReads, 0);
  }
});

test('CLI: fallos de cabeceras y body conservan fase y causa allowlisted sin contenido sensible', async () => {
  for (const [key, phase, cause] of [
    ['headerError', 'headers', 'UND_ERR_HEADERS_TIMEOUT'], ['bodyError', 'body', 'UND_ERR_BODY_TIMEOUT'],
  ] as const) {
    const result = await invoke({ [key]: Object.assign(new TypeError(LEAK_URL), { cause: { code: cause } }) });
    failed(result, phase, 'STAGING_DAILY_REQUEST_FAILED');
    assert.equal(result.records[0].causeCode, cause);
  }
});

test('CLI: redirecciones y HTTP 4xx/5xx no leen body, no siguen Location ni reintentan', async () => {
  for (const status of [301, 302, 303, 307, 308, 401, 403, 404, 429, 500, 503, 504]) {
    const result = await invoke({ status, text: LEAK_URL });
    failed(result, 'headers', `STAGING_DAILY_HTTP_${status}`);
    assert.equal(result.calls.length, 1);
    assert.equal(result.bodyReads, 0);
    assert.equal(result.headerReads, 0);
  }
  for (const status of [LEAK, '302', 600, -1, { toString() { throw new Error(LEAK); } }]) {
    failed(await invoke({ status }), 'headers', 'STAGING_DAILY_REQUEST_FAILED');
  }
});

test('CLI: rechaza MIME no JSON, body excesivo y JSON inválido sin publicar respuesta', async () => {
  for (const contentType of ['text/html', LEAK_URL, 'text/application/json', '', null]) {
    const result = await invoke({ contentType, text: LEAK });
    failed(result, 'headers', 'STAGING_DAILY_NOT_JSON');
    assert.equal(result.bodyReads, 0);
  }
  failed(await invoke({ text: LEAK + 'x'.repeat(65_537) }), 'body', 'STAGING_DAILY_RESPONSE_TOO_LARGE');
  const invalid = await invoke({ text: `{"token":"${LEAK}",` });
  failed(invalid, 'parse', 'STAGING_DAILY_REQUEST_FAILED');
  assert.equal(invalid.records[0].errorClass, 'SyntaxError');
  failed(await invoke({ text: { sensitive: LEAK } }), 'body', 'STAGING_DAILY_REQUEST_FAILED');
});

test('CLI: datos maliciosos/incompletos jamás atraviesan month/version/metadata', async () => {
  for (const data of [
    null, [], true, LEAK,
    { ...baseData(), month: LEAK },
    { ...baseData(), currentMonth: LEAK_URL },
    { ...baseData(), month: '2026-11\n' },
    { ...baseData(), month: '2026-13' },
    { ...baseData(), projection: { version: LEAK } },
    { ...baseData(), currentProjection: null },
    { ...baseData(), currentProjection: { version: {} } },
    { ...baseData(), projection: { version: -1 } },
    { ...baseData(), close: { version: LEAK_URL } },
  ]) failed(await invoke({ data }), 'validate', 'STAGING_DAILY_RESULT_INCOMPLETE');
  const result = await invoke({ data: {
    ...baseData(), isp: { estado: 'PROVISIONAL', rows: LEAK }, alerts: LEAK,
    scheduler: LEAK, notifications: LEAK, correlationId: LEAK, causeCode: LEAK, sensitive: LEAK,
  } });
  assert.equal(result.code, 0);
  assert.equal(result.records[0].rows, null);
  assert.equal(result.records[0].alerts, null);
});

test('servidor: preserva UUID v4 válido y reemplaza cabeceras ausentes o maliciosas por UUID nuevo', () => {
  const id = randomUUID();
  assert.equal(dailyCorrelationId(id.toUpperCase()), id);
  const rejected = [
    undefined, null, 123, [], [id], {}, '', LEAK, LEAK_URL, '00000000-0000-0000-0000-000000000000',
    `${id}\r\nAuthorization: Bearer ${LEAK}`, `${id}\n`, ` ${id}`, `${id} `, `${id},${id}`,
  ];
  for (const header of rejected) {
    const value = dailyCorrelationId(header);
    assert.match(value, UUID);
    assert.notEqual(value, id);
    assert.equal(value.includes(LEAK), false);
  }
  const a = createDailyObservation(), b = createDailyObservation();
  assert.notEqual(a.correlationId, b.correlationId);
  assert.deepEqual(a.headers, { [DAILY_CORRELATION_HEADER]: a.correlationId });
});

test('servidor: API por fases produce exclusivamente objetos sanitizados inmutables listos para emitir', () => {
  const id = randomUUID();
  const observation = createDailyObservation(id);
  assert.equal(observation.phase, 'received');
  assert.deepEqual(DAILY_SERVER_PHASES, ['received', 'guard', 'auth', 'actor', 'diagnostic', 'daily', 'response']);
  const keys = ['event', 'side', 'correlationId', 'phase', 'durationMs', 'result', 'code', 'errorClass', 'causeCode', 'httpStatus'].sort();
  for (const phase of DAILY_SERVER_PHASES) {
    const record = observation.mark(phase);
    assert.equal(observation.phase, phase);
    assert.equal(record.phase, phase);
    assert.equal(record.correlationId, id);
    assert.equal(record.side, 'server');
    assert.equal(record.result, 'started');
    assert.ok(record.durationMs >= 0);
    assert.ok(Object.isFrozen(record));
    assert.deepEqual(Object.keys(record).sort(), keys);
  }
  const success = observation.finish('ok', 200);
  assert.equal(success.result, 'ok');
  assert.equal(success.code, 'RENTABILIDAD_DAILY_OK');
  assert.equal(success.httpStatus, 200);
  const blocked = observation.finish('blocked');
  assert.equal(blocked.result, 'blocked');
  assert.equal(blocked.code, 'RENTABILIDAD_DAILY_SOURCE_BLOCKED');
  const rejected = observation.event({ result: 'rejected', code: 'CRON_UNAUTHORIZED', httpStatus: 401 });
  assert.equal(rejected.result, 'rejected');
  assert.equal(rejected.httpStatus, 401);
});

test('servidor: fail mantiene la fase fallida, clasifica códigos cerrados y nunca lee message/stack', () => {
  const o = createDailyObservation();
  o.mark('daily');
  const error = {
    name: 'PrismaClientKnownRequestError', code: 'P2028',
    cause: { code: LEAK }, meta: { query: LEAK_URL },
    get message(): never { return assert.fail('message must never be read'); },
    get stack(): never { return assert.fail('stack must never be read'); },
  };
  const record = o.fail(error);
  assert.equal(record.phase, 'daily');
  assert.equal(record.errorClass, 'PrismaClientKnownRequestError');
  assert.equal(record.causeCode, 'P2028');
  assert.equal(record.code, 'RENTABILIDAD_DAILY_FAILED');
  assert.equal(record.httpStatus, 500);
  assert.equal(JSON.stringify(record).includes(LEAK), false);
  for (const name of ['TypeError', 'TimeoutError', 'AbortError', 'RentabilidadError']) {
    assert.equal(classifyDailyError({ name, cause: { code: 'ECONNRESET' } }).errorClass, name);
  }
  assert.deepEqual(classifyDailyError({ name: LEAK, code: LEAK, cause: { code: LEAK } }), { errorClass: 'UnknownError', causeCode: null });
  assert.deepEqual(classifyDailyError(new Proxy({}, { get() { throw new Error(LEAK); } })), { errorClass: 'UnknownError', causeCode: null });
});

test('servidor: validaciones runtime rechazan fase/resultado/código/status libres sin loggear objetos raw', () => {
  const o = createDailyObservation(`${randomUUID()}\n${LEAK}`);
  const mark = o.mark(LEAK as any);
  assert.equal(mark.phase, 'received');
  const record = o.event({ result: LEAK, code: LEAK, httpStatus: LEAK, error: { name: LEAK, code: LEAK, stack: LEAK_URL } } as any);
  assert.equal(record.result, 'failed');
  assert.equal(record.code, 'RENTABILIDAD_DAILY_FAILED');
  assert.equal(record.httpStatus, null);
  assert.equal(record.errorClass, 'UnknownError');
  assert.equal(record.causeCode, null);
  assert.equal(JSON.stringify(record).includes(LEAK), false);
  assert.equal(o.fail(new Error(LEAK), LEAK as any, Infinity).httpStatus, null);
  assert.equal(o.fail(new Error(LEAK), LEAK as any).code, 'RENTABILIDAD_DAILY_FAILED');
  for (const code of DAILY_OBSERVATION_CODES) {
    assert.equal(o.event({ result: 'rejected', code, httpStatus: 403 }).code, code);
  }
});
