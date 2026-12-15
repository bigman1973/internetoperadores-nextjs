import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { z } from 'zod';
import * as current from '../lib/rentabilidad/detail-cache';
import { sourceHash } from '../lib/rentabilidad/types';
import { compactReportPresentation } from '../lib/rentabilidad/presentation';
import { BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import { normalizeAndValidateDetailPackage } from '../lib/rentabilidad/detail-package-normalization';
import type { PreparedDetailCacheYear } from '../lib/rentabilidad/detail-cache';

// Offline staging oracle: no Production worktree, DB, provider, worker or session.
const root = path.resolve(__dirname, '..');
const file = 'lib/rentabilidad/detail-cache.ts';
const original = execFileSync('git', ['show', `92007e5fcb05f14bf3546719a8b1ec27e96fff0e:${file}`], { cwd: root, encoding: 'utf8' });
const compiled = ts.transpileModule(original, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} as typeof current };
const imports: Record<string, unknown> = { zod: { z }, './types': { sourceHash }, './presentation': { compactReportPresentation }, './bloques': { BUSINESS_BLOCKS_ENGINE } };
vm.compileFunction(compiled.outputText, ['module', 'exports', 'require'], { filename: 'staging-92007e5f-detail-cache.ts' })(module, module.exports,
  (name: string) => { assert(Object.hasOwn(imports, name), `UNREVIEWED_IMPORT:${name}`); return imports[name]; });
const prior = module.exports;
const validation = { validateNormalizedRow: prior.validateDetailCacheRow, sourceHash, nativeValidate: prior.validatePreparedDetailCacheYear };
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function fixture(): PreparedDetailCacheYear {
  const rows = Array.from({ length: 12 }, (_, i) => {
    const period = `2026-${String(i + 1).padStart(2, '0')}`;
    return prior.sealDetailReport({ period, mode: 'real', products: [{ product: 'SYNTH É ñ 漢字', income: -12.34,
      cost: null, pending: true, nested: { zero: -0, omitted: undefined, text: 'a\nb' } }] }, {
      environment: 'STAGING', mode: 'real', period,
      head: { revision: '41', id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, version: 1, hash: 'a'.repeat(64) },
      sourcePin: 'b'.repeat(64), preparedAt: '2026-12-15T20:00:00.000Z',
    });
  });
  const body = { schema: prior.DETAIL_CACHE_PACKAGE, environment: 'STAGING' as const, year: '2026',
    mode: 'real' as const, revision: '41', sourcePin: 'b'.repeat(64), pins: { detail: 'c'.repeat(64) }, rows };
  return { ...body, seal: sourceHash(body) };
}
function freeze(value: unknown): void {
  if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
}
function compare(value: unknown): void {
  const expected = prior.validatePreparedDetailCacheYear(value);
  for (const candidate of [current.validatePreparedDetailCacheYear(value), normalizeAndValidateDetailPackage(value, validation)]) {
    assert.deepEqual(candidate, expected); assert.equal(JSON.stringify(candidate), JSON.stringify(expected));
    assert.equal(sourceHash(candidate), sourceHash(expected));
  }
}
test('integrated staging and helper: twelve rows preserve JSON, hashes, Unicode, null, sign and order', () => { compare(fixture()); });
test('integrated staging retains no caller references and accepts frozen inputs', () => {
  const p = fixture(), before = JSON.stringify(p); freeze(p);
  const out = current.validatePreparedDetailCacheYear(p); out.rows[0].report.products = [];
  assert.equal(JSON.stringify(p), before); assert.notStrictEqual(out.rows, p.rows); assert.notStrictEqual(out.pins, p.pins);
});
test('caller mutation after integrated validation does not change the prepared package', () => {
  const p = fixture(), out = current.validatePreparedDetailCacheYear(p), before = JSON.stringify(out);
  p.rows[0].report.products = []; p.pins.detail = 'd'.repeat(64); assert.equal(JSON.stringify(out), before);
});
test('undefined/functions omitted from root retain native JSON semantics', () => { compare({ ...fixture(), omitted: undefined, method: () => 1 }); });
test('root toJSON keeps exactly one native fallback', () => {
  const p = fixture(); let calls = 0;
  const raw = { toJSON: () => p };
  const out = normalizeAndValidateDetailPackage(raw, { ...validation, nativeValidate(value) { calls++; return prior.validatePreparedDetailCacheYear(value); } });
  assert.deepEqual(out, prior.validatePreparedDetailCacheYear(p)); assert.equal(calls, 1); compare(raw);
});
test('index-dependent row toJSON keeps native array index and a single fallback', () => {
  const p = fixture(), row = clone(p.rows[0]); let calls = 0;
  const raw = { ...p, rows: [{ toJSON(key: string) { assert.equal(key, '0'); return row; } }, ...p.rows.slice(1)] };
  const out = normalizeAndValidateDetailPackage(raw, { ...validation, nativeValidate(value) { calls++; return prior.validatePreparedDetailCacheYear(value); } });
  assert.deepEqual(out, prior.validatePreparedDetailCacheYear(p)); assert.equal(calls, 1); compare(raw);
});
const invalid: [string, (p: PreparedDetailCacheYear) => unknown][] = [
  ['eleven rows', p => ({ ...p, rows: p.rows.slice(0, 11) })],
  ['thirteen rows', p => ({ ...p, rows: [...p.rows, p.rows[11]] })],
  ['month order', p => ({ ...p, rows: [...p.rows].reverse() })],
  ['repeated month', p => ({ ...p, rows: [p.rows[1], ...p.rows.slice(1)] })],
  ['annual seal', p => ({ ...p, seal: 'd'.repeat(64) })],
  ['different revision', p => ({ ...p, revision: '42' })],
  ['different environment', p => ({ ...p, environment: 'PRODUCTION' })],
  ['different mode', p => ({ ...p, mode: 'contratado' })],
  ['different pin', p => ({ ...p, sourcePin: 'd'.repeat(64) })],
  ['unknown metadata', p => ({ ...p, unexpected: true })],
  ['row hash', p => { p.rows[0].reportHash = 'd'.repeat(64); return p; }],
  ['privacy', p => { p.rows[0].report.password = 'SYNTH-NOT-A-SECRET'; return p; }],
  ['invalid date', p => { p.rows[0].preparedAt = 'yesterday'; return p; }],
  ['unknown row metadata', p => ({ ...p, rows: [{ ...p.rows[0], unexpected: true }, ...p.rows.slice(1)] })],
  ['cyclic JSON', p => { p.rows[0].report.cycle = p.rows[0].report; return p; }],
  ['non-JSON BigInt', p => { p.rows[0].report.big = BigInt(1); return p; }],
];
for (const [name, mutation] of invalid) test(`native rejection retained: ${name}`, () => {
  const value = mutation(fixture()); assert.throws(() => prior.validatePreparedDetailCacheYear(value));
  assert.throws(() => current.validatePreparedDetailCacheYear(value)); assert.throws(() => normalizeAndValidateDetailPackage(value, validation));
});
test('size/depth/privacy remain enforced by the private native validator for normalized rows', () => {
  const p = fixture(); let calls = 0;
  assert.throws(() => normalizeAndValidateDetailPackage(p, { ...validation,
    validateNormalizedRow(raw) { calls++; prior.validateDetailCacheRow(raw); throw Error('DETAIL_CACHE_TOO_LARGE'); } }), /DETAIL_CACHE_TOO_LARGE/);
  assert.equal(calls, 1);
});
test('later JSON errors still precede earlier private-row errors as at the annual boundary', () => {
  for (const make of [
    () => { const p = fixture(); p.rows[0].report.password = 'SYNTH'; p.rows[11].report.big = BigInt(1); return p; },
    () => { const p = fixture(); p.rows[0].report.password = 'SYNTH'; p.rows[11].report.cycle = p.rows[11].report; return p; },
  ]) {
    const error = (work: () => unknown) => { try { work(); return null; } catch (e) { assert(e instanceof Error); return { name: e.name, message: e.message }; } };
    assert.deepEqual(error(() => current.validatePreparedDetailCacheYear(make())), error(() => prior.validatePreparedDetailCacheYear(make())));
  }
});
test('root getter and array index getter each retain one invocation through the fallback', () => {
  for (const array of [false, true]) {
    const p = fixture(); let calls = 0;
    if (array) { const row = p.rows[0]; Object.defineProperty(p.rows, '0', { enumerable: true, get: () => { calls++; return row; } }); }
    else { const rows = p.rows; Object.defineProperty(p, 'rows', { enumerable: true, get: () => { calls++; return rows; } }); }
    current.validatePreparedDetailCacheYear(p); assert.equal(calls, 1);
  }
});
test('only metadata plus per-month JSON boundaries are used for ordinary prepared rows', () => {
  const source = fs.readFileSync(path.join(root, 'lib/rentabilidad/detail-package-normalization.ts'), 'utf8');
  assert.match(source, /normalizedRows\.map\(validation\.validateNormalizedRow\)/);
  assert.doesNotMatch(source, /JSON\.stringify\(raw\)|process\.env|setTimeout|setInterval|fetch\(/);
});
