import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { canonicalJson, RentabilidadError, sourceHash } from '../lib/rentabilidad/types';

// Read only the pinned Git blob, never environment files, DB, network or real data.
// Compile in memory (no temporary files); Module uses this realm's Object.prototype.
const baselineCommit = '0ef80c167d7e8a825ad014049aa19a2d165f67b0';
const root = resolve(__dirname, '..');
const baselineText = execFileSync('git', ['show', `${baselineCommit}:lib/rentabilidad/types.ts`], {
  cwd: root, encoding: 'utf8', maxBuffer: 128 * 1024,
});
type Oracle = { sourceHash: (value: unknown) => string; canonicalJson: (value: unknown) => string };
function loadOracle(text: string, updates?: string[]): Oracle {
  const filename = resolve(root, 'lib/rentabilidad/types.ts');
  const compiled = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const localRequire = createRequire(filename);
  const mod = new Module(filename);
  mod.filename = filename;
  mod.require = ((name: string) => {
    if (name === 'node:crypto' && updates) {
      return { createHash: (algorithm: string) => {
        const real = createHash(algorithm);
        const tracked = {
          update: (chunk: string) => { updates.push(chunk); real.update(chunk); return tracked; },
          digest: (encoding: 'hex') => real.digest(encoding),
        };
        return tracked;
      } };
    }
    return localRequire(name);
  }) as typeof mod.require;
  (mod as Module & { _compile: (code: string, filename: string) => void })._compile(compiled, filename);
  return mod.exports as Oracle;
}
const baseline = loadOracle(baselineText);
const currentText = readFileSync(resolve(root, 'lib/rentabilidad/types.ts'), 'utf8');
const currentCompiled = loadOracle(currentText);
const canonicalHash = (value: unknown) => createHash('sha256').update(baseline.canonicalJson(value)).digest('hex');
function same(value: unknown): void {
  const expected = canonicalHash(value);
  assert.equal(canonicalJson(value), baseline.canonicalJson(value));
  assert.equal(baseline.sourceHash(value), expected);
  assert.equal(sourceHash(value), expected);
  assert.equal(currentCompiled.sourceHash(value), expected);
}
function outcome(fn: () => unknown): unknown {
  try { return { value: fn() }; }
  catch (error) {
    const e = error as Error & { code?: string; status?: number };
    return { name: e.name, message: e.message, code: e.code, status: e.status };
  }
}
function syntheticReport(size: number) {
  return {
    schema: 'PR25_STAGING_SYNTHETIC_ONLY', period: '2026-11', mode: 'real',
    clients: Array.from({ length: size }, (_, index) => ({
      clientCode: `synthetic-${index}`, contractCode: `synthetic-contract-${index % 100}`,
      income: '10000', cost: '25610', pending: false, margin: null,
      source: `synthetic:línea:${index}:漢字🙂`,
      products: [{ key: 'SYNTHETIC', cents: String(index - 100), active: true }],
    })),
  };
}

test('pinned streaming and canonical oracles: scalars, sorted keys and sparse/inherited slots', () => {
  const sparse = new Array(9); sparse[2] = 'sí'; sparse[6] = BigInt(-2);
  const inherited = new Array(4);
  const proto = Object.create(Array.prototype); proto[1] = 'inherited:🙂';
  Object.setPrototypeOf(inherited, proto); inherited[3] = 'own';
  const nonEnumerable = { z: 1, a: 2 };
  Object.defineProperty(nonEnumerable, 'ignored', { value: undefined });
  for (const value of [null, true, false, '', 'á漢字🙂', '\ud800', '\udc00', '\ud800\ud800\udc00\udc00',
    0, -0, 1e-8, 1e25, Number.MIN_VALUE, Number.MAX_VALUE, Number.MAX_SAFE_INTEGER,
    BigInt('12345678901234567890'), [], {}, sparse, new Array(5), inherited, nonEnumerable,
    { z: null, a: { '\ud800': '\udc00', nested: [false, 2, 'quoted"\\\n\t\u0000'] }, '10': 10, '2': 2 },
    { toJSON: 'ordinary-property', value: 'é' }]) same(value);
  assert.equal(sourceHash({ b: 2, a: 1 }), sourceHash({ a: 1, b: 2 }));
  assert.notEqual(sourceHash('é'), sourceHash('e\u0301')); // No normalization.
});

test('UTF-8 is exact at buffer thresholds for keys, values, pairs and lone surrogates', () => {
  for (const size of [0, 1, 65520, 65529, 65530, 65531, 65532, 65533, 65534, 65535, 65536, 65537, 131072]) {
    for (const suffix of ['🙂', '\ud800', '\udc00', '\ud800\ud800\udc00', '漢字é\u0000"\\']) {
      same({ a: 'a'.repeat(size) + suffix, b: ['漢字🙂'.repeat(17000), '\ud800'] });
      same({ ['k'.repeat(size) + suffix]: suffix, z: 'tail' });
      same(['a'.repeat(size), suffix, { [suffix]: suffix }]);
    }
  }
  // A surrogate pair at every nearby offset in a large scalar, and many writes.
  for (let offset = 65528; offset <= 65540; offset++) {
    same(['x'.repeat(offset) + '🙂' + 'x'.repeat(65540 - offset)]);
  }
  same(Array.from({ length: 12000 }, (_, index) => ({ [`🙂${index}`]: '\ud800漢字🙂\udc00' })));
});

test('quote/number fast paths preserve all UTF-16 code units and generated finite doubles', () => {
  const everyCodeUnit = Array.from({ length: 65536 }, (_, index) => String.fromCharCode(index)).join('');
  same(everyCodeUnit);
  same({ [everyCodeUnit]: everyCodeUnit });
  for (let code = 0; code < 128; code++) same({ [String.fromCharCode(code)]: String.fromCharCode(code) });
  same({ '\u2028\u2029': '\u2028\u2029', 'e\u0301': 'é', '__proto__': 'ordinary' });
  same(JSON.parse('{"__proto__":"own-key","constructor":"ordinary","prototype":"ordinary"}'));
  let state = 7654321;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const view = new DataView(new ArrayBuffer(8));
  for (let index = 0; index < 2000; index++) {
    view.setUint32(0, next()); view.setUint32(4, next());
    const number = view.getFloat64(0);
    if (Number.isFinite(number)) same(number);
  }
  for (let index = 0; index < 200; index++) {
    const text = Array.from({ length: 100 }, () => String.fromCharCode(next() % 65536)).join('');
    same({ [text]: text });
  }
});

test('exact rejection name/message/code/status, including nested invalids after a flush', () => {
  class Unsupported {}
  const invalids = [undefined, NaN, Infinity, -Infinity, new Date(0), Object.create(null),
    /x/, () => 1, Symbol('synthetic'), new Unsupported(), new Map(), new Set(),
    new Number(1), new String('x'), new Boolean(false), Buffer.from('synthetic'),
    [undefined], { a: undefined }, { a: [null, { b: NaN }] },
    { a: 'x'.repeat(70000), z: undefined }, [new Array(2), undefined],
    { toJSON: () => 'not-supported' }];
  for (const value of invalids) {
    const expected = outcome(() => baseline.sourceHash(value));
    assert.deepEqual(expected, { name: 'RentabilidadError', message: 'INVALID_JSON', code: 'INVALID_JSON', status: 400 });
    assert.deepEqual(outcome(() => sourceHash(value)), expected);
    assert.deepEqual(outcome(() => baseline.canonicalJson(value)), expected);
    assert.throws(() => sourceHash(value), (error: unknown) => error instanceof RentabilidadError);
  }
  const getter = Object.defineProperty({}, 'a', { enumerable: true, get() { throw new TypeError('synthetic-getter'); } });
  assert.deepEqual(outcome(() => sourceHash(getter)), outcome(() => baseline.sourceHash(getter)));
  const cycle: unknown[] = []; cycle.push(cycle);
  assert.deepEqual(outcome(() => sourceHash(cycle)), outcome(() => baseline.sourceHash(cycle)));
  // Rejection cannot poison a later operation's buffer.
  same({ valid: 'after-rejection:🙂' });
});

test('deterministic generated corpus and a 20k-client synthetic report/seal are unchanged', () => {
  let state = 101;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const value = (depth: number): unknown => {
    const n = next();
    if (depth === 0 || n % 4 === 0) return [null, true, false, n / 100, `synthetic:céntimos:${n}:🙂`, BigInt(n), '\ud800'][n % 7];
    if (n % 4 === 1) {
      const items = new Array(n % 8);
      for (let index = 0; index < items.length; index++) if (next() % 3) items[index] = value(depth - 1);
      return items;
    }
    return Object.fromEntries(Array.from({ length: n % 7 }, (_, index) => [`k${next() % 100}_${index}:漢字🙂`, value(depth - 1)]));
  };
  for (let index = 0; index < 1000; index++) same(value(5));
  const report = syntheticReport(20000);
  same(report);
  same({ schema: 'PR25_STAGING_SYNTHETIC_SEAL', rows: [{ report, sourceHash: sourceHash(report) }] });
});

test('update calls consume the exact canonical UTF-8 bytes and stay operation-local', () => {
  const originalUpdates: string[] = [];
  const currentUpdates: string[] = [];
  const original = loadOracle(baselineText, originalUpdates);
  // Reading only the changed allowed source; no monkey-patching shared crypto.
  const current = loadOracle(currentText, currentUpdates);
  const report = syntheticReport(2000);
  const expectedBytes = Buffer.from(baseline.canonicalJson(report), 'utf8');
  assert.equal(original.sourceHash(report), current.sourceHash(report));
  assert.deepEqual(Buffer.concat(originalUpdates.map(text => Buffer.from(text, 'utf8'))), expectedBytes);
  assert.deepEqual(Buffer.concat(currentUpdates.map(text => Buffer.from(text, 'utf8'))), expectedBytes);
  assert.ok(currentUpdates.length <= originalUpdates.length + 1);
  assert.ok(currentUpdates.every(text => text.length <= 65536));
  console.log(`Synthetic update counts (2000 clients): pinned=${originalUpdates.length}; buffered=${currentUpdates.length}.`);
  currentUpdates.length = 0;
  assert.equal(current.sourceHash('🙂'), canonicalHash('🙂'));
  assert.equal(currentUpdates.length, 1);
  assert.equal(currentUpdates[0], JSON.stringify('🙂'));
  currentUpdates.length = 0;
  const large = { ['x'.repeat(65535) + '🙂']: '漢字🙂'.repeat(40000), z: '\ud800' };
  assert.equal(current.sourceHash(large), canonicalHash(large));
  assert.deepEqual(Buffer.concat(currentUpdates.map(text => Buffer.from(text, 'utf8'))), Buffer.from(baseline.canonicalJson(large), 'utf8'));
});

test('reentrant getter hashes use independent per-operation buffers', () => {
  const make = (hash: (value: unknown) => string) => ({
    a: 'synthetic:'.repeat(8000),
    get b() { return hash({ nested: '漢字🙂', number: -0 }); },
    z: 'tail',
  });
  const expected = baseline.sourceHash(make(baseline.sourceHash));
  assert.equal(sourceHash(make(sourceHash)), expected);
  assert.equal(currentCompiled.sourceHash(make(currentCompiled.sourceHash)), expected);
});

test('moderate synthetic benchmark (informational, not a native DETAIL timing claim)', () => {
  const small = syntheticReport(1).clients[0];
  const report = syntheticReport(20000);
  const scenarios = [
    { name: '10000 small DTO operations', input: small, iterations: 10000 },
    { name: '2 x 20000-client report', input: report, iterations: 2 },
  ];
  for (const scenario of scenarios) {
    const expected = baseline.sourceHash(scenario.input);
    assert.equal(currentCompiled.sourceHash(scenario.input), expected);
    // Both sides compiled with the same transpiler/options, not Git-tsc vs tsx.
    for (let index = 0; index < 100; index++) { baseline.sourceHash(small); currentCompiled.sourceHash(small); }
    const times = { pinned: [] as number[], buffered: [] as number[] };
    for (let round = 0; round < 5; round++) {
      const order = round % 2 ? ['buffered', 'pinned'] as const : ['pinned', 'buffered'] as const;
      for (const name of order) {
        const hash = name === 'pinned' ? baseline.sourceHash : currentCompiled.sourceHash;
        let last = '';
        const start = performance.now();
        for (let index = 0; index < scenario.iterations; index++) last = hash(scenario.input);
        times[name].push(performance.now() - start);
        assert.equal(last, expected);
      }
    }
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[2];
    const before = median(times.pinned); const after = median(times.buffered);
    console.log(`Synthetic benchmark ${scenario.name}: pinned median=${before.toFixed(2)}ms; buffered median=${after.toFixed(2)}ms; ratio=${(after / before).toFixed(3)}; rounds=5.`);
  }
});
