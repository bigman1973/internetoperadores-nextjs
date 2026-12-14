import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalJson, RentabilidadError, sourceHash } from '../lib/rentabilidad/types';

// Independent legacy oracle. No DB, environment files, network or corpus reads.
const legacy = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
const same = (value: unknown) => assert.equal(sourceHash(value), legacy(value));

test('streamed hash preserves every supported scalar, sorted key and sparse-array byte', () => {
  const sparse = new Array(7); sparse[2] = 'sí'; sparse[6] = BigInt(-2);
  for (const value of [null, true, false, '', 'á漢字🙂', '\ud800', '\udc00', 0, -0, 1e-8, 1e25, Number.MAX_SAFE_INTEGER, BigInt('12345678901234567890'), [], {}, sparse,
    { z: null, a: { '\ud800': '\udc00', nested: [false, 2, 'quoted"\\\n'] }, '10': 10, '2': 2 }]) same(value);
  assert.equal(sourceHash({ b: 2, a: 1 }), sourceHash({ a: 1, b: 2 }));
});

test('Unicode and large scalar tokens preserve UTF-8 across buffer boundaries', () => {
  for (const size of [65530, 65533, 65534, 65535, 65536, 65537, 131072]) {
    same({ a: 'a'.repeat(size) + '🙂', b: ['漢字🙂'.repeat(20000), '\ud800'] });
    same({ ['x'.repeat(size) + '🙂']: '🙂' });
  }
});

test('same INVALID_JSON rejection, including explicit undefined rather than an array hole', () => {
  for (const value of [undefined, NaN, Infinity, -Infinity, new Date(0), Object.create(null), /x/, () => 1, Symbol('x'), [undefined], { a: undefined }]) {
    assert.throws(() => legacy(value), (error: unknown) => error instanceof RentabilidadError && error.code === 'INVALID_JSON');
    assert.throws(() => sourceHash(value), (error: unknown) => error instanceof RentabilidadError && error.code === 'INVALID_JSON');
  }
});

test('deterministic generated financial DTOs have identical source/seal hashes', () => {
  let state = 101;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const value = (depth: number): unknown => {
    const n = next();
    if (depth === 0 || n % 4 === 0) return [null, true, false, n / 100, `céntimos:${n}:🙂`, BigInt(n)][n % 6];
    if (n % 4 === 1) return Array.from({ length: n % 8 }, () => value(depth - 1));
    return Object.fromEntries(Array.from({ length: n % 7 }, (_, index) => [`k${next() % 100}_${index}`, value(depth - 1)]));
  };
  for (let index = 0; index < 500; index++) same(value(5));
  const report = { period: '2026-11', mode: 'real', clients: Array.from({ length: 20000 }, (_, index) => ({ clientCode: String(index), contractCode: '4744', income: 100, cost: 256.10, pending: false, margin: null, source: 'factura:copy:linea:0' })) };
  same(report);
  same({ schema: 'PR25_PRODUCTION_RUNTIME_PREPARED_V1', rows: [{ report, sourceHash: sourceHash(report) }] });
});
