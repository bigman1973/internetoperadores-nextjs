import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  createDerivedPublicationObservation, classifyDerivedPublicationObservationError,
  DERIVED_PUBLICATION_OBSERVATION_EVENT, DERIVED_PUBLICATION_OBSERVATION_STAGES,
  DERIVED_PUBLICATION_OBSERVATION_PHASES, DERIVED_PUBLICATION_OBSERVATION_ERROR_CLASSES,
  DERIVED_PUBLICATION_OBSERVATION_ERROR_CODES,
  type DerivedPublicationObservationRecord,
} from '../lib/rentabilidad/derived-publication-observability';

// Synthetic data only. No worker/application imports, env reads, network, DB or timers.
const LEAK = 'SYNTHETIC_PRIVATE_SENTINEL_NEVER_LOG';
const PRIVATE_URL = `https://synthetic.invalid/?token=${LEAK}`;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const KEYS = ['event', 'correlationId', 'stage', 'phase', 'durationMs', 'rssBytes',
  'heapUsedBytes', 'heapTotalBytes', 'result', 'errorClass', 'errorCode'].sort();
const memory = () => ({ rss: 1024, heapUsed: 256, heapTotal: 512 });

function harness() {
  let time = 100;
  const records: DerivedPublicationObservationRecord[] = [];
  const observation = createDerivedPublicationObservation({
    now: () => time, memoryUsage: memory,
    sink: (record: DerivedPublicationObservationRecord) => { records.push(record); },
  });
  return { observation, records, setTime(value: number) { time = value; } };
}

function privacy(records: readonly DerivedPublicationObservationRecord[]) {
  for (const record of records) {
    assert.deepEqual(Object.keys(record).sort(), KEYS);
    assert.equal(record.event, DERIVED_PUBLICATION_OBSERVATION_EVENT);
    assert.ok(Object.isFrozen(record));
    assert.ok(Object.values(record).every(value => value === null
      || typeof value === 'number' || typeof value === 'string'));
    assert.ok(Object.values(record).every(value => typeof value !== 'number' || Number.isFinite(value)));
  }
  const serialized = JSON.stringify(records);
  for (const forbidden of [LEAK, PRIVATE_URL, 'leaseId', 'jobId', 'revision', 'principal',
    'actorId', 'message', 'stack', 'cause', 'query', 'body', 'token', 'cost', 'sql']) {
    assert.equal(serialized.includes(forbidden), false, `closed records exclude ${forbidden}`);
  }
}

function throwsIdentity(work: () => unknown, expected: unknown) {
  let caught = false;
  try { work(); }
  catch (error) { caught = true; assert.equal(error, expected); }
  assert.equal(caught, true);
}

async function rejectsIdentity(work: () => Promise<unknown>, expected: unknown) {
  let caught = false;
  try { await work(); }
  catch (error) { caught = true; assert.equal(error, expected); }
  assert.equal(caught, true);
}

test('factory: UUID opaco por invocación, sin ID/revisión de opciones ni log por defecto', () => {
  const a = createDerivedPublicationObservation({ correlationId: LEAK, leaseId: LEAK, jobId: LEAK, revision: LEAK });
  const b = createDerivedPublicationObservation();
  assert.equal(typeof a.correlationId, 'string');
  assert.equal(typeof b.correlationId, 'string');
  assert.match(a.correlationId ?? '', UUID);
  assert.match(b.correlationId ?? '', UUID);
  assert.notEqual(a.correlationId, b.correlationId);
  assert.ok(Object.isFrozen(a));
  privacy([a.start('CLAIM').finish()]);
});

test('CLAIM antes/después, fase terminal segura y RESULT IDLE sin trabajo inventado', () => {
  const h = harness();
  const overall = h.observation.start('RESULT');
  const claim = h.observation.start('CLAIM');
  assert.equal(h.records.length, 2, 'started is emitted before calling claim');
  h.setTime(106.4);
  const claimed = claim.finish('DETAIL');
  assert.equal(claimed.durationMs, 6);
  assert.equal(claimed.phase, 'DETAIL');
  assert.equal(h.records[1].phase, 'UNKNOWN');
  h.setTime(109.8);
  overall.finish('DETAIL');
  assert.deepEqual(h.records.map(record => [record.stage, record.result]), [
    ['RESULT', 'started'], ['CLAIM', 'started'], ['CLAIM', 'ok'], ['RESULT', 'ok'],
  ]);
  assert.equal(h.records[3].durationMs, 10);
  assert.ok(h.records.every(record => record.correlationId === h.observation.correlationId));
  privacy(h.records);

  const idle = harness();
  const idleOverall = idle.observation.start('RESULT');
  const idleClaim = idle.observation.start('CLAIM');
  const lease = null;
  idle.setTime(101);
  idleClaim.finish(lease);
  const status = { status: 'IDLE', pending: false };
  idleOverall.finish();
  assert.deepEqual(status, { status: 'IDLE', pending: false });
  assert.ok(idle.records.every(record => record.phase === 'UNKNOWN'));
  assert.equal(idle.records.some(record => ['PREPARATION', 'PUBLICATION'].includes(record.stage)), false);
  privacy(idle.records);
});

test('PREPARATION/PUBLICATION por DETAIL/SUMMARY/RUNTIME, duración local y memoria por frontera', async () => {
  let time = 0;
  let sample = 0;
  const records: DerivedPublicationObservationRecord[] = [];
  const observation = createDerivedPublicationObservation({
    now: () => time,
    memoryUsage: () => ({ rss: ++sample * 100, heapUsed: sample * 10, heapTotal: sample * 20,
      external: LEAK, arrayBuffers: LEAK, token: LEAK }),
    sink: (record: DerivedPublicationObservationRecord) => { records.push(record); },
  });
  for (const phase of ['DETAIL', 'SUMMARY', 'RUNTIME']) {
    const prepared = Object.freeze({ privateGraph: LEAK, phase });
    assert.equal(await observation.observeAsync('PREPARATION', phase, async () => {
      assert.equal(records[records.length - 1].result, 'started');
      time += 12.4;
      return prepared;
    }), prepared);
    const published = Object.freeze({ privateBody: LEAK });
    assert.equal(observation.observeSync('PUBLICATION', phase, () => {
      time += 7.6;
      return published;
    }), published);
  }
  assert.equal(records.length, 12);
  assert.deepEqual(records.filter(record => record.result === 'ok').map(record => record.durationMs), [12, 8, 12, 8, 12, 8]);
  assert.deepEqual(records.map(record => record.rssBytes), Array.from({ length: 12 }, (_, i) => (i + 1) * 100));
  assert.ok(records.filter(record => record.result === 'started').every(record => record.durationMs === 0));
  privacy(records);
});

test('sync: mantiene identidad de objetos, primitivas, Promise y then getter sin inspección', () => {
  const h = harness();
  const withThen = Object.freeze({ get then(): never { return assert.fail('sync must never inspect then'); } });
  const promise = Promise.resolve(Object.freeze({ privateBody: LEAK }));
  for (const value of [undefined, null, false, 0, -0, NaN, BigInt(7), LEAK, Symbol(LEAK), {}, withThen, promise]) {
    const actual = h.observation.observeSync('PREPARATION', 'DETAIL', () => value);
    assert.ok(Object.is(actual, value));
  }
  assert.ok(h.records.every(record => record.result !== 'failed'));
  privacy(h.records);
});

test('async: mantiene valor resuelto exacto y rechazo exacto; incluye throws síncronos', async () => {
  const h = harness();
  const object = Object.freeze({ principal: LEAK, revision: LEAK });
  for (const value of [object, undefined, null, false, 0, NaN, LEAK]) {
    assert.ok(Object.is(await h.observation.observeAsync('PUBLICATION', 'SUMMARY', () => Promise.resolve(value)), value));
  }
  const error = Object.freeze({ name: 'TypeError', code: 'P2028', privateToken: LEAK });
  await rejectsIdentity(() => h.observation.observeAsync('PUBLICATION', 'RUNTIME', () => Promise.reject(error)), error);
  await rejectsIdentity(() => h.observation.observeAsync('PREPARATION', 'RUNTIME', () => { throw error; }), error);
  const thenError = Object.freeze({ name: 'RangeError', privateBody: LEAK });
  const malformedThenable = { get then(): never { throw thenError; } };
  await rejectsIdentity(() => h.observation.observeAsync('PREPARATION', 'DETAIL', () => malformedThenable), thenError);
  assert.equal(h.records[h.records.length - 1].errorClass, 'RangeError');
  privacy(h.records);
});

test('errores: no muta excepción ni lee message/stack/cause/meta/errors; códigos directos cerrados', async () => {
  const h = harness();
  const reads: string[] = [];
  const error = Object.freeze({
    get name() { reads.push('name'); return 'PrismaClientKnownRequestError'; },
    get code() { reads.push('code'); return 'P2028'; },
    get message(): never { return assert.fail('never read message'); },
    get stack(): never { return assert.fail('never read stack'); },
    get cause(): never { return assert.fail('never read cause'); },
    get meta(): never { return assert.fail('never read meta'); },
    get errors(): never { return assert.fail('never read errors'); },
    leaseId: LEAK, revision: LEAK, principal: LEAK,
  });
  throwsIdentity(() => h.observation.observeSync('CLAIM', 'UNKNOWN', () => { throw error; }), error);
  await rejectsIdentity(() => h.observation.observeAsync('PREPARATION', 'SUMMARY', () => Promise.reject(error)), error);
  assert.deepEqual(reads, ['name', 'code', 'name', 'code']);
  assert.ok(h.records.filter(record => record.result === 'failed').every(record => record.errorClass === 'PrismaClientKnownRequestError'
    && record.errorCode === 'P2028'));
  privacy(h.records);

  for (const name of DERIVED_PUBLICATION_OBSERVATION_ERROR_CLASSES) {
    assert.equal(classifyDerivedPublicationObservationError({ name }).errorClass, name);
  }
  for (const code of DERIVED_PUBLICATION_OBSERVATION_ERROR_CODES) {
    assert.equal(classifyDerivedPublicationObservationError({ code }).errorCode, code);
  }
  assert.deepEqual(classifyDerivedPublicationObservationError({ name: LEAK, code: LEAK, cause: { code: 'P2028' } }),
    { errorClass: 'UnknownError', errorCode: null });
  assert.deepEqual(classifyDerivedPublicationObservationError(new Error('DERIVED_BUDGET_EXCEEDED')),
    { errorClass: 'Error', errorCode: null }, 'message-based worker codes are intentionally not observed');
});

test('throwing getters/proxies y throws primitivos no cambian excepción ni añaden texto', async () => {
  const h = harness();
  const hostile = new Proxy({}, { get() { throw new Error(LEAK); } });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const error of [hostile, revoked.proxy, LEAK, null, undefined, 42, false, Symbol(LEAK)]) {
    throwsIdentity(() => h.observation.observeSync('PUBLICATION', 'DETAIL', () => { throw error; }), error);
    await rejectsIdentity(() => h.observation.observeAsync('PREPARATION', 'SUMMARY', () => Promise.reject(error)), error);
    const last = h.records[h.records.length - 1];
    assert.equal(last.errorClass, 'UnknownError');
    assert.equal(last.errorCode, null);
  }
  privacy(h.records);
});

test('reloj/memoria malformados o throwing: null, clamps, sin coerción ni métricas arbitrarias', () => {
  const hostile = { valueOf(): never { return assert.fail('never coerce metric'); } };
  for (const value of [undefined, null, -1, NaN, Infinity, -Infinity, LEAK, hostile, Number.MAX_SAFE_INTEGER + 1]) {
    const record = createDerivedPublicationObservation({ now: () => value,
      memoryUsage: () => ({ rss: value, heapUsed: value, heapTotal: value }) }).start('PREPARATION', 'DETAIL').finish();
    assert.equal(record.durationMs, null);
    assert.equal(record.rssBytes, null);
    assert.equal(record.heapUsedBytes, null);
    assert.equal(record.heapTotalBytes, null);
    privacy([record]);
  }
  const clock = harness();
  const span = clock.observation.start('PUBLICATION', 'RUNTIME');
  clock.setTime(90);
  assert.equal(span.finish().durationMs, 0, 'backward clock is clamped');
  const zero = createDerivedPublicationObservation({ now: () => 0, memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0 }) });
  assert.equal(zero.start('RESULT').finish().durationMs, 0);
  assert.equal(zero.start('RESULT').finish().rssBytes, 0);
  const partial = createDerivedPublicationObservation({ now: () => 1.5, memoryUsage: () => ({
    get rss(): never { throw new Error(LEAK); }, heapUsed: 2, heapTotal: 3.5,
    get external(): never { return assert.fail('never read external'); },
  }) }).start('CLAIM').finish();
  assert.equal(partial.durationMs, 0);
  assert.equal(partial.rssBytes, null);
  assert.equal(partial.heapUsedBytes, 2);
  assert.equal(partial.heapTotalBytes, null);
  privacy([partial]);
});

test('fallos de now/memory/sink/options no cambian valor ni error del trabajo', async () => {
  const result = Object.freeze({ privateResult: LEAK });
  const error = Object.freeze({ name: 'TypeError', privateError: LEAK });
  const throwing = () => { throw new Error(LEAK); };
  const hostileOptions = new Proxy({}, { get: throwing });
  const cases: unknown[] = [null, LEAK, hostileOptions,
    { now: throwing, memoryUsage: throwing, sink: throwing },
    { now: LEAK, memoryUsage: LEAK, sink: LEAK },
    { now: () => 1, memoryUsage: () => new Proxy({}, { get: throwing }), sink: throwing },
    { now: () => 1, memoryUsage: memory, sink: (record: DerivedPublicationObservationRecord) => {
      Reflect.set(record, 'revision', LEAK);
      assert.equal(Reflect.set(record, 'phase', LEAK), false);
      throw error;
    } },
  ];
  for (const options of cases) {
    const observation = createDerivedPublicationObservation(options);
    assert.equal(observation.observeSync('PREPARATION', 'DETAIL', () => result), result);
    assert.equal(await observation.observeAsync('PUBLICATION', 'SUMMARY', async () => result), result);
    throwsIdentity(() => observation.observeSync('CLAIM', 'UNKNOWN', () => { throw error; }), error);
    await rejectsIdentity(() => observation.observeAsync('PUBLICATION', 'RUNTIME', () => Promise.reject(error)), error);
  }
  const throwingObservation = createDerivedPublicationObservation({ now: throwing, memoryUsage: throwing, sink: throwing });
  const record = throwingObservation.start('RESULT').fail(error);
  assert.equal(record.durationMs, null);
  assert.equal(record.rssBytes, null);
  privacy([record]);
});

test('sink rechazado asíncrono o retorno con then getter no se espera ni inspecciona', async () => {
  const result = Object.freeze({ privateResult: LEAK });
  const options = {
    now: () => 0, memoryUsage: memory,
    sink: () => Promise.reject(new Error(LEAK)),
  };
  const observation = createDerivedPublicationObservation(options);
  assert.equal(observation.observeSync('PREPARATION', 'DETAIL', () => result), result);
  assert.equal(await observation.observeAsync('PUBLICATION', 'SUMMARY', async () => result), result);
  await Promise.resolve();
  const hostileReturn = createDerivedPublicationObservation({ now: () => 0, memoryUsage: memory,
    sink: () => ({ get then(): never { return assert.fail('sink return then must not be read'); } }),
  });
  assert.equal(hostileReturn.observeSync('CLAIM', 'UNKNOWN', () => result), result);
});

test('allowlist runtime de stage/phase; sin coerción, extras, estado compartido o fases inventadas', () => {
  const h = harness();
  const hostile = { toString(): never { return assert.fail('never coerce phase/stage'); } };
  for (const value of [LEAK, PRIVATE_URL, '', 'detail', ['DETAIL'], hostile, null, 1]) {
    const record = h.observation.start(value, value).finish(value);
    assert.equal(record.stage, 'RESULT');
    assert.equal(record.phase, 'UNKNOWN');
  }
  assert.deepEqual(DERIVED_PUBLICATION_OBSERVATION_STAGES, ['CLAIM', 'PREPARATION', 'PUBLICATION', 'RESULT']);
  assert.deepEqual(DERIVED_PUBLICATION_OBSERVATION_PHASES, ['DETAIL', 'SUMMARY', 'RUNTIME', 'UNKNOWN']);
  const detail = h.observation.start('PREPARATION', 'DETAIL');
  h.setTime(110);
  const summary = h.observation.start('PUBLICATION', 'SUMMARY');
  h.setTime(120);
  assert.equal(detail.finish().durationMs, 20);
  assert.equal(summary.fail(undefined).durationMs, 10);
  assert.equal(h.records[h.records.length - 1].phase, 'SUMMARY');
  assert.equal(h.records[h.records.length - 1].errorClass, 'UnknownError');
  privacy(h.records);
});

test('límite estático: única importación crypto, sin timers, IO/DB/env ni presupuesto', () => {
  const source = readFileSync(new URL('../lib/rentabilidad/derived-publication-observability.ts', import.meta.url), 'utf8');
  const imports = source.split('\n').filter(line => /^import\s/.test(line));
  assert.deepEqual(imports, ["import { randomUUID } from 'node:crypto';"]);
  for (const forbidden of [/process\.env/, /\b(?:setTimeout|setInterval|clearTimeout|clearInterval)\s*\(/,
    /\bfetch\s*\(/, /console\.(?:log|info|error)\s*\(/, /\bimport\s*\(/,
    /\$transaction\s*\(/, /\$queryRaw/, /\$executeRaw/, /\bas\s+any\b/, /:\s*any\b/]) {
    assert.equal(forbidden.test(source), false, `${forbidden} must not appear in observer code`);
  }
});
