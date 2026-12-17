import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import { AnnualServicesProjectionError, restoreAnnualServicesProjection } from '../lib/rentabilidad/annual-services-projection';
import { restoreBilledIncomeProjection } from '../lib/rentabilidad/billed-income-projection';
import { projectReconciliationReport } from '../lib/rentabilidad/reconciliation-report';

type Row = Record<string, any>;
type Restore = (value: any) => any;
// Exact pre-optimization algorithms: no native reader, DB, network or private corpus.
function legacyAnnual(value: any): any {
  if (Array.isArray(value)) return value.map(legacyAnnual);
  if (!value || typeof value !== 'object') return value;
  const { annualServicesProjectionBase: base, ...rest } = value;
  const next = Object.fromEntries(Object.entries(rest).map(([key, child]) => [key, legacyAnnual(child)]));
  if (base) {
    if (!base.values || !Array.isArray(base.absent)) throw new AnnualServicesProjectionError('ANNUAL_PROJECTION_INVERSE_INVALID');
    Object.assign(next, structuredClone(base.values));
    for (const key of base.absent) delete next[key];
  }
  return next;
}
function legacyBilled(value: any): any {
  if (Array.isArray(value)) return value.map(legacyBilled);
  if (!value || typeof value !== 'object') return value;
  const { billedIncomeProjectionBase: base, ...rest } = value;
  const next = Object.fromEntries(Object.entries(rest).map(([key, child]) => [key, legacyBilled(child)]));
  if (base) { if (!base.values || !Array.isArray(base.absent)) throw Error('BILLED_INCOME_INVERSE_INVALID'); Object.assign(next, structuredClone(base.values)); for (const key of base.absent) delete next[key]; }
  return next;
}
function legacyReconciliation(value: any): any {
  if (Array.isArray(value)) return value.map(legacyReconciliation);
  if (!value || typeof value !== 'object') return value;
  const { reconciliationBase: b, ...rest } = value;
  const next = Object.fromEntries(Object.entries(rest).map(([key, child]) => [key, legacyReconciliation(child)]));
  if (b) { Object.assign(next, b.values); for (const key of b.absent) delete next[key]; }
  return next;
}
// Extract the actual private declaration and inject a VM-only export; production API is unchanged.
const source = readFileSync(new URL('../lib/rentabilidad/reconciliation-report.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('reconciliation-report.ts', source, ts.ScriptTarget.ES2022, true);
const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'restore');
assert.ok(declaration, 'Private reconciliation restore declaration must exist');
const code = ts.transpileModule(`type Row = Record<string, any>;\n${declaration.getText(ast)}\nexport { restore };`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const injected: { restore?: Restore } = {};
runInThisContext(`(function(exports) { ${code}\n})`, { filename: 'phase1-private-restore.vm.cjs' })(injected);
const paths: { name: string; base: string; run: Restore; legacy: Restore; cloneInverse: boolean }[] = [
  { name: 'annual', base: 'annualServicesProjectionBase', run: restoreAnnualServicesProjection, legacy: legacyAnnual, cloneInverse: true },
  { name: 'billed', base: 'billedIncomeProjectionBase', run: restoreBilledIncomeProjection, legacy: legacyBilled, cloneInverse: true },
  { name: 'reconciliation-private', base: 'reconciliationBase', run: injected.restore!, legacy: legacyReconciliation, cloneInverse: false },
];
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
function assertParity(actual: any, expected: any): void {
  assert.deepStrictEqual(actual, expected);
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  assert.equal(a, b, 'Exact JSON bytes and property order');
  if (a !== undefined) assert.equal(digest(a), digest(b), 'SHA-256 of literal JSON bytes');
  function keys(a: any, b: any): void {
    if (!a || typeof a !== 'object') return;
    assert.deepStrictEqual(Reflect.ownKeys(a), Reflect.ownKeys(b));
    for (const key of Reflect.ownKeys(a)) keys(a[key], b[key]);
  }
  keys(actual, expected);
}
function outcome(run: Restore, value: any): any {
  try { return { ok: true, value: run(value) }; }
  catch (error: any) { return { ok: false, name: error.name, message: error.message, code: error.code, status: error.status, month: error.month }; }
}
function data(object: Row, key: string | symbol, value: any): void {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
}
function largeFixture(): Row {
  const monthly = Array.from({ length: 12 }, (_, monthIndex) => ({
    month: `2026-${String(monthIndex + 1).padStart(2, '0')}`,
    clients: Array.from({ length: 350 }, (_, index) => {
      const income = (monthIndex * 350 + index) / 100;
      return {
        clientCode: String(index), income, rawIncome: income, cost: 0, rawCost: 0, margin: income,
        pending: false, unknown: null, optional: undefined,
        contracts: [{ contractCode: String(index), product: 'Synthetic', income, rawIncome: income,
          annualServicesProjectionBase: index % 4 ? undefined : { values: { income: 1, annualOld: { nested: true } }, absent: ['annualTemporary'] },
          billedIncomeProjectionBase: index % 4 ? null : { values: { rawIncome: 2 }, absent: ['billedTemporary'] },
          reconciliationBase: index % 4 ? undefined : { values: { cost: 3 }, absent: ['reconciliationTemporary'] },
          annualTemporary: 10, billedTemporary: 20, reconciliationTemporary: 30,
          sources: [{ source: `synthetic:${monthIndex}:${index}`, amount: income, status: 'REAL' }],
        }],
      };
    }),
  }));
  return { mode: 'real', period: '2026-12', monthly, controls: { reconciliation: { synthetic: true }, untouched: true },
    products: [{ product: 'Synthetic', income: 0 }], clients: [], financialOpaque: { ledgerIncome: 987654.32, personalCents: '1234' } };
}
const publicLegacy: Restore = value => legacyReconciliation(legacyBilled(legacyAnnual(value)));
for (const path of paths) {
  test(`${path.name}: absent/null/undefined/falsy/present inverse, exact keys, sparse arrays and non-JSON values`, () => {
    for (const base of [undefined, null, false, 0, '', { values: { first: undefined, inserted: { keep: true } }, absent: ['removed', 'missing'] }]) {
      const sparse = new Array(7); sparse[1] = undefined; sparse[3] = null; sparse[6] = { nested: true };
      data(sparse, 'extraIgnored', { [path.base]: { invalid: true } });
      const value: Row = { z: 1, first: null, removed: 5, sparse, date: new Date('2026-01-01T00:00:00Z'), map: new Map([['k', 1]]), set: new Set([1]), number: NaN, negativeZero: -0, fn: () => 1 };
      data(value, '10', 'ten'); data(value, '2', 'two');
      data(value, '__proto__', { safe: true }); data(value, 'constructor', { safe: true }); data(value, 'toString', { safe: true });
      data(value, path.base, base);
      Object.defineProperty(value, 'hidden', { value: { invalid: true } });
      data(value, Symbol('ignored'), { [path.base]: { invalid: true } });
      const actual = path.run(value);
      assertParity(actual, path.legacy(value));
      assert.equal(Object.getPrototypeOf(actual), Object.prototype);
      assert.equal(Object.hasOwn(actual, '__proto__'), true);
      assert.deepStrictEqual(actual.date, {}); assert.deepStrictEqual(actual.map, {}); assert.deepStrictEqual(actual.set, {});
      assert.equal(actual.fn, value.fn); assert.equal(Object.hasOwn(actual.sparse, '0'), false); assert.equal(Object.hasOwn(actual.sparse, '1'), true);
      assert.equal(actual.sparse.length, 7); assert.equal(Object.hasOwn(actual.sparse, 'extraIgnored'), false);
    }
    for (const value of [undefined, null, false, 0, 1, '', 'text', BigInt(4), Symbol.for('phase1')]) assert.equal(path.run(value), path.legacy(value));
    const inherited = Object.create({ inherited: 1, [path.base]: { values: { restored: 2 }, absent: [] } });
    inherited.own = 3;
    assertParity(path.run(inherited), path.legacy(inherited));
    const noBase = Object.assign(Object.create(null), { own: 1 });
    assertParity(path.run(noBase), path.legacy(noBase));
  });
  test(`${path.name}: snapshot precedes recursion, symbol getters execute once, descriptor changes match rest`, () => {
    function fixture(log: string[]): Row {
      const row: Row = {}, child: Row = {};
      Object.defineProperty(row, path.base, { get() { log.push('base'); return null; }, enumerable: false });
      Object.defineProperty(row, 'first', { get() { log.push('first'); return child; }, enumerable: true, configurable: true });
      Object.defineProperty(row, 'second', { get() { log.push('second'); return 2; }, enumerable: true, configurable: true });
      Object.defineProperty(child, 'nested', { get() { log.push('nested'); delete row.second; return 3; }, enumerable: true });
      Object.defineProperty(row, Symbol('getter'), { get() { log.push('symbol'); return { invalid: true }; }, enumerable: true });
      return row;
    }
    const actualLog: string[] = [], expectedLog: string[] = [];
    assertParity(path.run(fixture(actualLog)), path.legacy(fixture(expectedLog)));
    assert.deepStrictEqual(actualLog, expectedLog);
    assert.deepStrictEqual(actualLog, ['base', 'first', 'second', 'symbol', 'nested']);
    function changes(log: string[]): Row {
      const row: Row = {};
      Object.defineProperty(row, 'a', { get() { log.push('a'); delete row.b; row.c = 3; return 1; }, enumerable: true });
      data(row, 'b', 2); return row;
    }
    assertParity(path.run(changes([])), path.legacy(changes([])));
    function throwing(log: string[]): Row {
      const child = Object.defineProperty({}, 'nested', { get() { log.push('nested'); throw Error('NESTED'); }, enumerable: true });
      const row: Row = { child };
      Object.defineProperty(row, Symbol('throws'), { get() { log.push('symbol'); throw Error('SYMBOL_GETTER'); }, enumerable: true });
      return row;
    }
    const a: string[] = [], b: string[] = [];
    assert.deepStrictEqual(outcome(path.run, throwing(a)), outcome(path.legacy, throwing(b)));
    assert.deepStrictEqual(a, b); assert.deepStrictEqual(a, ['symbol']);
  });
  test(`${path.name}: Proxy own-key order, descriptor/get traps and inherited setters remain literal`, () => {
    function fixture(log: string[]): any {
      const target = { '2': 2, z: 1, a: { nested: 3 }, [path.base]: null, [Symbol.for('phase1-proxy')]: 4 };
      return new Proxy(target, {
        ownKeys() { log.push('ownKeys'); return ['z', 'a', '2', path.base, Symbol.for('phase1-proxy')]; },
        getOwnPropertyDescriptor(object, key) { log.push(`descriptor:${String(key)}`); return Reflect.getOwnPropertyDescriptor(object, key); },
        get(object, key, receiver) { log.push(`get:${String(key)}`); return Reflect.get(object, key, receiver); },
      });
    }
    const a: string[] = [], b: string[] = [];
    assertParity(path.run(fixture(a)), path.legacy(fixture(b)));
    assert.deepStrictEqual(a, b);
    let setterCalls = 0;
    const key = '__phase1_inherited_setter__';
    Object.defineProperty(Object.prototype, key, { configurable: true, set() { setterCalls++; }, get() { return 'inherited'; } });
    try {
      const value: Row = {}; data(value, key, { nested: true });
      assertParity(path.run(value), path.legacy(value)); assert.equal(setterCalls, 0);
    } finally { delete (Object.prototype as Row)[key]; }
  });
  test(`${path.name}: inverse errors, cloning/reference policy, __proto__ assignment and deletes unchanged`, () => {
    for (const inverse of [true, 1, 'invalid', {}, { values: null, absent: [] }, { values: {}, absent: null }, { values: {}, absent: 'a' }, { values: {}, absent: new Array(2) }]) {
      const input = { before: 1, [path.base]: inverse };
      assert.deepStrictEqual(outcome(path.run, input), outcome(path.legacy, input));
    }
    const object = { nested: true }, date = new Date('2026-02-01T00:00:00Z'), sparse = new Array(3); sparse[2] = object;
    const input = { changed: 4, [path.base]: { values: { object, date, sparse, explicit: undefined }, absent: ['changed'] } };
    const actual = path.run(input); assertParity(actual, path.legacy(input));
    assert.equal(actual.object === object, !path.cloneInverse); assert.equal(actual.date === date, !path.cloneInverse);
    assert.equal(actual.sparse === sparse, !path.cloneInverse); assert.equal(actual.date instanceof Date, true);
    const fn = () => 1, notCloneable = { [path.base]: { values: { fn }, absent: [] } };
    assert.deepStrictEqual(outcome(path.run, notCloneable), outcome(path.legacy, notCloneable));
    if (!path.cloneInverse) assert.equal(path.run(notCloneable).fn, fn);
    // Object.assign on inverse values is intentionally retained, including its historical prototype behavior.
    const inverseValues: Row = {}; data(inverseValues, '__proto__', { marker: 'legacy-inverse-prototype' });
    const protoInput: Row = { [path.base]: { values: inverseValues, absent: [] } };
    const protoActual = path.run(protoInput), protoExpected = path.legacy(protoInput);
    assert.deepStrictEqual(Object.getPrototypeOf(protoActual), Object.getPrototypeOf(protoExpected));
    assert.equal(Object.hasOwn(protoActual, '__proto__'), false);
    data(protoInput, '__proto__', { original: true });
    assertParity(path.run(protoInput), path.legacy(protoInput));
  });
  test(`${path.name}: Array.map species, inherited sparse slots and override are unchanged`, () => {
    class CustomArray extends Array<any> {}
    const array = new CustomArray(5); array[3] = { own: 2 };
    const prototype = Object.create(CustomArray.prototype); data(prototype, '1', { inheritedSlot: true }); Object.setPrototypeOf(array, prototype);
    const actual = path.run(array); assertParity(actual, path.legacy(array));
    assert.equal(actual instanceof CustomArray, true); assert.equal(Object.hasOwn(actual, '1'), true); assert.equal(Object.hasOwn(actual, '0'), false);
    const override: any = [{ value: 1 }]; override.map = () => ['override'];
    assertParity(path.run(override), path.legacy(override));
  });
}
test('three public module paths: large 12-month fixture deep/JSON/hash parity; synthetic CPU diagnostics only', () => {
  const fixture = largeFixture(), before = JSON.stringify(fixture);
  const publicPaths = [paths[0], paths[1], { name: 'reconciliation-public', run: (value: Row) => projectReconciliationReport(value, []), legacy: publicLegacy }];
  for (const path of publicPaths) {
    path.run({ mode: 'real', controls: { reconciliation: true }, nested: { warmup: 1 } });
    const startLegacy = performance.now(), expected = path.legacy(fixture), legacyMs = performance.now() - startLegacy;
    const startCurrent = performance.now(), actual = path.run(fixture), currentMs = performance.now() - startCurrent;
    assertParity(actual, expected);
    for (let month = 0; month < 12; month++) assertParity(actual.monthly[month], expected.monthly[month]);
    assert.equal(JSON.stringify(fixture), before, 'No mutation of synthetic input');
    console.log(`phase1 restore ${path.name}: legacy=${legacyMs.toFixed(1)}ms current=${currentMs.toFixed(1)}ms JSON_SHA256=${digest(JSON.stringify(actual))}`);
  }
});
test('public reconciliation withdrawal order and existing fences do not change', () => {
  const report: Row = { mode: 'real', period: '2026-12', controls: { reconciliation: { applied: true } }, amount: 99,
    annualServicesProjectionBase: { values: { amount: 10 }, absent: [] },
    billedIncomeProjectionBase: { values: { amount: 20 }, absent: [] },
    reconciliationBase: { values: { amount: 30 }, absent: [] } };
  assertParity(projectReconciliationReport(report, []), publicLegacy(report));
  assert.equal(projectReconciliationReport(report, []).amount, 30);
  for (const mode of ['forecast', undefined]) { const fenced = { ...report, mode }; assert.equal(projectReconciliationReport(fenced, []), fenced); }
  const noOverlay = { mode: 'real', controls: {}, [paths[2].base]: { invalid: true } };
  assert.equal(projectReconciliationReport(noOverlay, []), noOverlay);
});
