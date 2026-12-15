import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import ts from 'typescript';

/** SYNTHETIC_OFFLINE_ONLY. No DB, network, env reads/mutations or native engine.
 * Closed imports and the immutable git baseline also isolate this test from an
 * independent types.ts change. Run: tsx --test scripts/test-rentabilidad-detail-normalization.ts */
const root = path.resolve(__dirname, '..');
const baseline = '0ef80c167d7e8a825ad014049aa19a2d165f67b0';
const file = 'lib/rentabilidad/detail-cache.ts';
const oldSource = (name: string) => execFileSync('git', ['show', `${baseline}:${name}`], { cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
const referenceSource = oldSource(file);
const candidateSource = fs.readFileSync(path.join(root, file), 'utf8');
type API = Record<string, any>;
function compile(source: string, filename: string, imports: API, json = JSON): API {
  const compiled = ts.transpileModule(source, { fileName: filename, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} as API };
  // The current realm is intentional: sourceHash checks Object.prototype exactly.
  // Neither module imports anything outside the explicit pure allowlist below.
  vm.compileFunction(compiled.outputText, ['module', 'exports', 'require', 'JSON'], { filename })(module, module.exports,
    (name: string) => { assert(Object.hasOwn(imports, name), `UNREVIEWED_IMPORT:${name}`); return imports[name]; }, json);
  return module.exports;
}
const types = compile(oldSource('lib/rentabilidad/types.ts'), 'baseline-types.ts', { 'node:crypto': { createHash }, zod: { z } });
const presentation = compile(oldSource('lib/rentabilidad/presentation.ts'), 'baseline-presentation.ts', {});
const engine = oldSource('lib/rentabilidad/bloques.ts').match(/export const BUSINESS_BLOCKS_ENGINE = '([^']+)'/)!;
assert(engine, 'Baseline engine literal is required');
const normalizationSource = fs.readFileSync(path.join(root, 'lib/rentabilidad/detail-package-normalization.ts'), 'utf8');
const normalization = compile(normalizationSource, 'detail-package-normalization.ts', { zod: { z } });
const imports = { zod: { z }, './types': types, './presentation': presentation, './bloques': { BUSINESS_BLOCKS_ENGINE: engine[1] },
  './detail-package-normalization': normalization };
const old = compile(referenceSource, 'baseline-detail-cache.ts', imports);
const current = compile(candidateSource, file, imports);
const hash = types.sourceHash as (value: unknown) => string;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const head = { revision: '12', id: '00000000-0000-4000-8000-000000000001', version: 2, hash: 'a'.repeat(64) };
function report(period = periods[0], mode = 'real'): any {
  return { period, mode, generatedAt: '2026-12-06T14:00:00.000Z',
    summary: { month: { income: 12.34, cost: null, margin: null, pending: true }, ytd: { income: -5.45, marginPct: -0.7 } },
    products: [{ product: 'Zoom', income: 1.00000000003, cost: null, sources: [{ amount: -1.234567, source: 'invoice:1' }] }],
    clients: [{ clientCode: '00001', income: -5.45, contracts: [{ contractCode: 'A', cost: 0, sources: [{ amount: '9007199254740993' }] }] }],
    monthly: [{ month: period, products: [{ product: 'Zoom', income: 12.34, cost: null }] }],
    controls: { nullValue: null, pending: true, amountCents: '-1234', unicode: 'á😀\ud800', nested: [{ values: [0, false, ''] }] } };
}
function signRow(r: any): any {
  const reportHash = hash(r.report);
  const { seal: _seal, ...body } = { ...r, reportHash, parityHash: reportHash };
  return { ...body, seal: hash(body) };
}
function row(period = periods[0], mode = 'real', transform: (r: any) => void = () => {}): any {
  const r = { schema: old.DETAIL_CACHE_SCHEMA, conversion: old.DETAIL_CACHE_CONVERSION,
    environment: 'STAGING', scope: old.detailCacheScope('STAGING'), engine: engine[1], period, mode,
    head: copy(head), sourcePin: 'b'.repeat(64), preparedAt: '2026-12-06T14:00:00.000Z', report: report(period, mode) };
  transform(r); return signRow(r);
}
function pack(rows = periods.map(p => row(p))): any {
  const body = { schema: old.DETAIL_CACHE_PACKAGE, environment: 'STAGING', year: '2026', mode: rows[0].mode,
    revision: '12', sourcePin: 'b'.repeat(64), pins: { source: 'c'.repeat(64) }, rows };
  return { ...body, seal: hash(body) };
}
function resignPackage(p: any): any { const { seal: _seal, ...body } = p; return { ...body, seal: hash(body) }; }
type Input = { raw: any; plain?: any };
type Case = { name: string; make: (period: string) => Input; accepted: boolean; code?: string };
const valid = (name: string, prepare: (r: any) => void = () => {}, mutate: (r: any, plain: any) => void = () => {}): Case => ({
  name, accepted: true, make(period) { const plain = row(period, 'real', prepare), raw = copy(plain); mutate(raw, plain); return { raw, plain }; },
});
const invalid = (name: string, mutate: (r: any) => any, code?: string): Case => ({ name, accepted: false, code,
  make(period) { const raw = row(period); const replacement = mutate(raw); return { raw: replacement === undefined ? raw : replacement }; },
});
const cases: Case[] = [
  valid('exact public DTO, Unicode, nulls, signs and source precision'),
  { name: 'contratado DTO without business blocks', accepted: true, make(period) { const plain = row(period, 'contratado'); return { raw: copy(plain), plain }; } },
  valid('business blocks compatible with row', r => { r.report.businessBlocks = { engine: engine[1], period: r.period, nested: [null, -5.45] }; }),
  ...[null, false, 0, ''].map(value => valid(`existing falsy business blocks: ${JSON.stringify(value)}`, r => { r.report.businessBlocks = value; })),
  valid('undefined, functions and symbols in object disappear', () => {}, r => {
    r.report.controls.absent = undefined; r.report.controls.fn = () => 1; r.report.controls.symbol = Symbol('omitted');
    r.report.controls[Symbol('key')] = 'omitted'; r.report.currentConfig = undefined;
  }),
  valid('undefined and holes in arrays become null', r => { r.report.controls.values = [null, null, null]; }, r => {
    r.report.controls.values = [undefined, , undefined];
  }),
  valid('NaN and infinities become null; negative zero becomes zero', r => { r.report.controls.values = [null, null, null, 0]; }, r => {
    r.report.controls.values = [NaN, Infinity, -Infinity, -0];
  }),
  valid('Date becomes its ISO JSON value', r => { r.report.controls.date = '2026-12-06T14:00:00.000Z'; }, r => {
    r.report.controls.date = new Date('2026-12-06T14:00:00.000Z');
  }),
  valid('boxed primitives normalize', r => { r.report.controls.values = [2, 'two', false]; }, r => {
    r.report.controls.values = [new Number(2), new String('two'), new Boolean(false)];
  }),
  valid('nested toJSON returns exact expected value', () => {}, (r, p) => { r.report.controls = { toJSON: () => p.report.controls }; }),
  valid('report toJSON returns exact expected value', () => {}, (r, p) => { r.report = { toJSON: () => p.report }; }),
  valid('row toJSON returns exact expected value', () => {}, (r, p) => { r.toJSON = () => p; }),
  valid('enumerable getters normalize', () => {}, (r, p) => {
    Object.defineProperty(r.report.controls, 'amountCents', { enumerable: true, get: () => p.report.controls.amountCents });
    Object.defineProperty(r, 'head', { enumerable: true, get: () => p.head });
  }),
  valid('non-enumerable private property disappears', () => {}, r => {
    Object.defineProperty(r.report, 'salary', { value: 'not serialized', enumerable: false });
  }),
  invalid('BigInt leaf rejected by JSON', r => { r.report.controls.value = BigInt(1); }),
  invalid('BigInt returned by toJSON rejected by JSON', r => { r.report.controls = { toJSON: () => BigInt(1) }; }),
  invalid('root BigInt rejected by JSON', () => BigInt(1)),
  { name: 'root undefined', accepted: false, make: () => ({ raw: undefined }) },
  invalid('root NaN normalizes to invalid null', () => NaN),
  invalid('missing required field after undefined normalization', r => { r.engine = undefined; }),
  invalid('cyclic leaf rejected by JSON', r => { r.report.controls.self = r.report.controls; }),
  invalid('cyclic row rejected by JSON', r => { r.report.controls.self = r; }),
  invalid('cyclic toJSON result rejected by JSON', r => { const x: any = {}; x.self = x; r.report.controls = { toJSON: () => x }; }),
  invalid('toJSON throws original error/code', r => { r.report.controls = { toJSON() { throw Object.assign(Error('TOJSON_FAILURE'), { code: 'TOJSON_FAILURE' }); } }; }, 'TOJSON_FAILURE'),
  invalid('getter throws original error/code', r => { Object.defineProperty(r.report, 'summary', { enumerable: true, get() { throw Object.assign(Error('GETTER_FAILURE'), { code: 'GETTER_FAILURE' }); } }); }, 'GETTER_FAILURE'),
  invalid('toJSON removes required report', r => { r.report = { toJSON: () => undefined }; }),
  invalid('private root rejected before hashes', r => { r.report.currentConfig = {}; }, 'DETAIL_CACHE_PRIVATE_DATA'),
  invalid('private nested salary rejected', r => { r.report.controls.salary = 1; }, 'DETAIL_CACHE_PRIVATE_DATA'),
  invalid('person identifier rejected', r => { r.report.clients[0].employeeId = 'SYNTHETIC'; }, 'DETAIL_CACHE_PRIVATE_DATA'),
  invalid('dangerous constructor rejected', r => { r.report.controls.constructor = {}; }, 'DETAIL_CACHE_PRIVATE_DATA'),
  invalid('dangerous own __proto__ rejected', r => { r.report.controls = JSON.parse('{"__proto__":{"test":1}}'); }, 'DETAIL_CACHE_PRIVATE_DATA'),
  invalid('unknown public root rejected', r => { r.report.unknownRoot = []; }, 'DETAIL_CACHE_PRIVATE_DATA'),
  invalid('invalid engine rejected by schema', r => { r.engine = 'old'; }),
  invalid('business blocks engine rejected by semantic check', r => signRow({ ...r, report: { ...r.report, businessBlocks: { engine: 'old', period: r.period } } }), 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('business blocks period rejected by semantic check', r => signRow({ ...r, report: { ...r.report, businessBlocks: { engine: engine[1], period: '2025-12' } } }), 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('contratado cannot contain truthy business blocks', r => signRow({ ...r, mode: 'contratado', report: { ...r.report, mode: 'contratado', businessBlocks: { engine: engine[1], period: r.period } } }), 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('schema, conversion and strict row fields retained', r => { r.conversion = 'old'; r.extra = 1; }),
  invalid('head strict schema retained', r => { r.head.extra = 1; }),
  invalid('invalid source pin rejected', r => { r.sourcePin = 'short'; }),
  invalid('invalid period rejected by schema', r => { r.period = '2026-13'; }),
  invalid('report period mismatch', r => signRow({ ...r, report: { ...r.report, period: '2025-12' } }), 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('report mode mismatch', r => signRow({ ...r, report: { ...r.report, mode: 'contratado' } }), 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('scope mismatch', r => { r.scope = 'd'.repeat(64); }, 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('report hash mismatch', r => { r.reportHash = 'd'.repeat(64); }, 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('parity hash mismatch', r => { r.parityHash = 'd'.repeat(64); }, 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('row seal mismatch', r => { r.seal = 'd'.repeat(64); }, 'DETAIL_CACHE_SEAL_MISMATCH'),
  invalid('preparedAt datetime retained', r => { r.preparedAt = 'invalid'; }),
  invalid('depth bound retained', r => { let x = r.report.controls; for (let i = 0; i < 42; i++) { x.next = {}; x = x.next; } }, 'DETAIL_CACHE_DEPTH_INVALID'),
  invalid('array census bound retained', r => { r.report.controls.values = Array(100_001).fill(0); }, 'DETAIL_CACHE_CENSUS_INVALID'),
  valid('array census exact boundary accepted', r => { r.report.controls.values = Array(100_000).fill(0); }),
];
function outcome(api: API, method: string, raw: any): any {
  try { return { accepted: true, json: JSON.stringify(api[method](raw)) }; }
  catch (e: any) { return { accepted: false, name: e.name, message: e.message, code: e.code, issues: e.issues && copy(e.issues) }; }
}
function equivalent(method: string, make: () => any, accepted?: boolean, code?: string): any {
  const expected = outcome(old, method, make()), actual = outcome(current, method, make());
  assert.deepEqual(actual, expected, `${method}: output/rejection differs from ${baseline}`);
  if (accepted !== undefined) assert.equal(actual.accepted, accepted);
  if (code) assert.equal(actual.code ?? actual.message, code);
  return actual;
}
function packageCase(c: Case): any {
  const input = c.make(periods[0]);
  const rows = periods.map(p => row(p, input.plain?.mode ?? 'real'));
  if (input.plain) rows[0] = input.plain;
  const p = pack(rows); p.rows[0] = input.raw;
  return p;
}

test('differential row normalization: exact JSON and identical rejection name/message/code/Zod issues', () => {
  for (const c of cases) {
    try { equivalent('validateDetailCacheRow', () => c.make(periods[0]).raw, c.accepted, c.code); }
    catch (error) { throw Error(`ROW_CASE:${c.name}`, { cause: error }); }
  }
  console.log('DETAIL_NORMALIZATION_ROW_CASES_PASS', cases.length);
});
test('same normalization matrix inside a twelve-month package; no row validation is bypassed', () => {
  for (const c of cases) {
    try { equivalent('validatePreparedDetailCacheYear', () => packageCase(c), c.accepted, c.code); }
    catch (error) { throw Error(`PACKAGE_ROW_CASE:${c.name}`, { cause: error }); }
  }
  console.log('DETAIL_NORMALIZATION_PACKAGE_ROW_CASES_PASS', cases.length);
});
test('annual package coverage, strict schema, periods, revision, source pin and package seal are unchanged', () => {
  const bad: Array<[string, (p: any) => any, string?]> = [
    ['eleven rows', p => { p.rows.pop(); }], ['thirteen rows', p => { p.rows.push(p.rows[0]); }],
    ['reverse months', p => resignPackage({ ...p, rows: p.rows.slice().reverse() }), 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['revision', p => resignPackage({ ...p, revision: '13' }), 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['source pin', p => resignPackage({ ...p, sourcePin: 'd'.repeat(64) }), 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['mode', p => resignPackage({ ...p, mode: 'contratado' }), 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['year', p => resignPackage({ ...p, year: '2025' }), 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['package seal', p => { p.seal = 'd'.repeat(64); }, 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['strict root', p => { p.extra = 1; }], ['invalid pins', p => { p.pins.source = 'short'; }],
    ['row head revision', p => { p.rows[0] = signRow({ ...p.rows[0], head: { ...p.rows[0].head, revision: '13' } }); return resignPackage(p); }, 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['row source pin', p => { p.rows[0] = signRow({ ...p.rows[0], sourcePin: 'd'.repeat(64) }); return resignPackage(p); }, 'DETAIL_CACHE_PACKAGE_MISMATCH'],
    ['private row before bad package seal', p => { p.seal = 'd'.repeat(64); p.rows[0].report.controls.salary = 1; }, 'DETAIL_CACHE_PRIVATE_DATA'],
    ['package BigInt', p => { p.pins.source = BigInt(1); }],
    ['package undefined required field', p => { p.sourcePin = undefined; }],
    ['package NaN required field', p => { p.year = NaN; }],
    ['package cycle', p => { p.pins.self = p; }],
    ['package getter throws', p => { Object.defineProperty(p, 'rows', { enumerable: true, get() { throw Error('PACKAGE_GETTER_FAILURE'); } }); }, 'PACKAGE_GETTER_FAILURE'],
    ['package toJSON throws', p => { p.toJSON = () => { throw Error('PACKAGE_TOJSON_FAILURE'); }; }, 'PACKAGE_TOJSON_FAILURE'],
  ];
  for (const [name, change, code] of bad) {
    try { equivalent('validatePreparedDetailCacheYear', () => { const p = pack(); return change(p) ?? p; }, false, code); }
    catch (error) { throw Error(`PACKAGE_CASE:${name}`, { cause: error }); }
  }
  for (let index = 0; index < 12; index++) {
    for (const [field, code] of [['salary', 'DETAIL_CACHE_PRIVATE_DATA'], ['seal', 'DETAIL_CACHE_SEAL_MISMATCH']]) {
      equivalent('validatePreparedDetailCacheYear', () => {
        const p = pack();
        if (field === 'salary') p.rows[index].report.controls.salary = 1;
        else p.rows[index].seal = 'd'.repeat(64);
        return resignPackage(p);
      }, false, code);
    }
  }
  equivalent('validatePreparedDetailCacheYear', () => { const p = pack(); return { toJSON: () => p }; }, true);
  equivalent('validatePreparedDetailCacheYear', () => { const p = pack(); p.pins.absent = undefined; return p; }, true);
  console.log('DETAIL_NORMALIZATION_PACKAGE_CASES_PASS', bad.length + 24 + 2);
});
test('getters and toJSON are invoked exactly once at the external JSON boundary', () => {
  for (const api of [old, current]) {
    let calls = 0;
    const r = row(); const controls = r.report.controls;
    r.report.controls = { toJSON() { calls++; return controls; } };
    assert.equal(JSON.stringify(api.validateDetailCacheRow(r)), JSON.stringify(old.validateDetailCacheRow(row()))); assert.equal(calls, 1);
    const p = pack(); const expected = JSON.stringify(old.validatePreparedDetailCacheYear(p)); calls = 0;
    for (const item of p.rows) {
      const reportValue = item.report;
      Object.defineProperty(item, 'report', { enumerable: true, get() { calls++; return reportValue; } });
    }
    assert.equal(JSON.stringify(api.validatePreparedDetailCacheYear(p)), expected); assert.equal(calls, 12);
    calls = 0;
    assert.equal(JSON.stringify(api.validatePreparedDetailCacheYear({ toJSON() { calls++; return p; } })), expected);
    // Twelve row getters plus the outer toJSON, with no repeat invocation.
    assert.equal(calls, 13);
  }
});
function objects(value: any, seen = new Set<object>()): Set<object> {
  if (value && typeof value === 'object' && !seen.has(value)) { seen.add(value); for (const child of Object.values(value)) objects(child, seen); }
  return seen;
}
function freeze(value: any): any { for (const item of objects(value)) Object.freeze(item); return value; }
test('all deep caller references, aliases and toJSON/getter return objects are detached in both entry points', () => {
  for (const api of [old, current]) {
    for (const method of ['validateDetailCacheRow', 'validatePreparedDetailCacheYear']) {
      const raw = method === 'validateDetailCacheRow' ? row() : pack();
      const rows = method === 'validateDetailCacheRow' ? [raw] : raw.rows;
      const shared = rows[0].report.controls;
      if (rows.length === 12) { for (const r of rows) { r.report.controls = shared; r.head = rows[0].head; } Object.assign(raw, resignPackage(raw)); }
      const before = JSON.stringify(raw), callerObjects = objects(raw);
      const expected = JSON.stringify(old[method](raw));
      const out = api[method](freeze(raw));
      for (const item of objects(out)) assert(!callerObjects.has(item), 'Caller object retained');
      const outRows = method === 'validateDetailCacheRow' ? [out] : out.rows;
      outRows[0].report.controls.nested[0].values.push('changed'); outRows[0].head.revision = '999';
      assert.equal(JSON.stringify(raw), before);
      assert.equal(JSON.stringify(api[method](raw)), expected);
      if (outRows.length === 12) assert.notEqual(outRows[0].report.controls, outRows[1].report.controls);
      const live = method === 'validateDetailCacheRow' ? row() : pack(), decoded = api[method](live), saved = JSON.stringify(decoded);
      (method === 'validateDetailCacheRow' ? live : live.rows[0]).report.controls.nested[0].values.push('caller changed');
      assert.equal(JSON.stringify(decoded), saved);
    }
    const p = pack(), shared = p.rows[0].report.controls, expected = JSON.stringify(old.validatePreparedDetailCacheYear(p));
    const raw = { toJSON: () => p }; const out = api.validatePreparedDetailCacheYear(raw);
    assert(!objects(out).has(shared)); shared.nested[0].values.push('caller changed');
    assert.equal(JSON.stringify(out), expected);
    const r = row(), value = r.report.controls;
    Object.defineProperty(r.report, 'controls', { enumerable: true, get: () => value });
    const validated = api.validateDetailCacheRow(r); assert(!objects(validated).has(value));
  }
});
test('row byte-size exact boundary is unchanged standalone and within a twelve-row package', () => {
  const empty = row(periods[0], 'real', r => { r.report.controls.padding = ''; });
  const overhead = Buffer.byteLength(JSON.stringify(empty), 'utf8');
  for (const delta of [-1, 0, 1]) {
    const make = () => row(periods[0], 'real', r => { r.report.controls.padding = 'x'.repeat(old.DETAIL_CACHE_MAX_BYTES - overhead + delta); });
    const expected = delta < 0;
    equivalent('validateDetailCacheRow', make, expected, expected ? undefined : 'DETAIL_CACHE_TOO_LARGE');
    equivalent('validatePreparedDetailCacheYear', () => { const rows = periods.map(p => row(p)); rows[0] = make(); return pack(rows); }, expected, expected ? undefined : 'DETAIL_CACHE_TOO_LARGE');
  }
  console.log('DETAIL_NORMALIZATION_SIZE_BOUNDARIES_PASS', old.DETAIL_CACHE_MAX_BYTES);
});
test('package normalizes metadata plus twelve rows, never the annual object; exported row stays 1 -> 1', () => {
  const counts: number[] = [];
  const annualCopies: number[] = [];
  for (const source of [referenceSource, candidateSource]) {
    let parses = 0, annualStrings = 0;
    const json = { ...JSON, stringify(value: any, ...args: any[]) {
      if (value?.schema === old.DETAIL_CACHE_PACKAGE && Array.isArray(value.rows)) annualStrings++;
      return JSON.stringify(value, ...args);
    }, parse(text: string, reviver?: any) { parses++; return JSON.parse(text, reviver); } };
    const countedNormalization = compile(normalizationSource, 'counted-normalization.ts', { zod: { z } }, json);
    const api = compile(source, 'normalization-count.ts', { ...imports, './detail-package-normalization': countedNormalization }, json);
    api.validatePreparedDetailCacheYear(pack()); counts.push(parses);
    annualCopies.push(annualStrings);
    parses = 0; api.validateDetailCacheRow(row()); assert.equal(parses, 1);
    assert.equal(api.validateNormalizedDetailCacheRow, undefined, 'Helper must remain private');
  }
  assert.deepEqual(counts, [13, 13]);
  assert.deepEqual(annualCopies, [1, 0]);
  console.log('DETAIL_NORMALIZATION_JSON_PARSE_COUNTS_PASS', JSON.stringify({ baseline: counts[0], candidate: counts[1], annualCopies }));
});
test('moderate offline benchmark uses the identical DTO, no native preparation and no timing threshold', () => {
  const rows = periods.map(period => row(period, 'real', r => {
    r.report.clients = Array.from({ length: 120 }, (_, i) => ({ clientCode: `SYNTH-${i}`, contracts: Array.from({ length: 4 }, (_, j) => ({
      contractCode: `C-${i}-${j}`, income: 1.00000000003, cost: null, pending: true,
      sources: Array.from({ length: 3 }, (_, k) => ({ source: `SYNTH-${k}`, amount: -1.234567, note: 'Synthetic public transport '.repeat(3) })),
    })) }));
  }));
  const dto = freeze(pack(rows)), before = JSON.stringify(dto);
  assert.equal(JSON.stringify(current.validatePreparedDetailCacheYear(dto)), JSON.stringify(old.validatePreparedDetailCacheYear(dto)));
  const times: number[][] = [[], []];
  for (let sample = 0; sample < 6; sample++) {
    // Alternate execution order; first sample warms both implementations.
    for (const index of sample % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now(); const out = [old, current][index].validatePreparedDetailCacheYear(dto);
      const elapsed = performance.now() - start; assert.equal(out.rows.length, 12);
      if (sample) times[index].push(elapsed);
    }
  }
  assert.equal(JSON.stringify(dto), before);
  const median = (values: number[]) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const referenceMs = median(times[0]), candidateMs = median(times[1]);
  console.log('DETAIL_NORMALIZATION_BENCHMARK', JSON.stringify({ syntheticOfflineOnly: true, periods: 12,
    bytes: Buffer.byteLength(before), samples: 5, baselineMedianMs: referenceMs, candidateMedianMs: candidateMs,
    ratioCandidateBaseline: candidateMs / referenceMs, nativePreparationMeasured: false }));
});
