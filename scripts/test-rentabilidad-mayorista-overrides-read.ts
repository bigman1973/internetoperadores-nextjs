import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readMayoristaOverrides } from '../lib/rentabilidad/mayorista-overrides-read';
import { MAYORISTA_SCHEMA, MAYORISTA_MANUAL_LABEL } from '../lib/rentabilidad/mayorista';
import { sourceHash } from '../lib/rentabilidad/types';

const payload = (saleId = 'factura:1') => ({ schema: MAYORISTA_SCHEMA, saleId, mode: 'ON', manualCost: { supplier: 'ARROW', amountCents: 8000, date: '2026-11-05', evidence: 'SYNTHETIC_EVIDENCE' }, reason: 'SYNTHETIC_REASON', actorId: 1, actorLabel: 'Víctor', label: MAYORISTA_MANUAL_LABEL, recordedAt: '2026-12-05T12:00:00.000Z', invoiceFingerprint: 'a'.repeat(64) });
const head = () => { const p = payload(); return { key: 'mayorista:factura:1', version: 3, hash: sourceHash(p), actorId: 1, recordedAt: p.recordedAt, payload: p }; };
test('reader extraído sólo consulta el head reference con keys parametrizadas y lotes de 100', async () => {
  const calls: { sql: string; keys: string[] }[] = [];
  const result = await readMayoristaOverrides({ $queryRawUnsafe: async (sql: string, keys: string[]) => {
    assert.match(sql, /^SELECT DISTINCT ON \(stable_key\)/); assert.match(sql, /kind='reference'/);
    assert.match(sql, /stable_key=ANY\(\$1::text\[\]\)/); assert.match(sql, /ORDER BY stable_key,version DESC LIMIT 100$/);
    assert.doesNotMatch(sql, /INSERT|UPDATE|DELETE|usuarios_admin|empleados|nominas/);
    calls.push({ sql, keys }); return keys.includes('mayorista:factura:1') ? [head()] : [];
  } }, [...Array.from({ length: 205 }, (_, i) => `factura:${i + 1}`), 'factura:1']);
  assert.deepEqual(calls.map(c => c.keys.length), [100, 100, 5]);
  assert.equal(result.length, 1); assert.equal(result[0].version, 3); assert.equal(result[0].manualCost?.amountCents, 8000);
});
test('override vacío es válido y no requiere una conexión nueva', async () => {
  assert.deepEqual(await readMayoristaOverrides({ $queryRawUnsafe: async () => [] }, ['factura:1']), []);
  assert.deepEqual(await readMayoristaOverrides({ $queryRawUnsafe: async () => assert.fail('No SQL for empty selection') }, []), []);
});
test('hash, clave, versión, actor, fecha, fingerprint o payload corruptos se ponen en cuarentena, no AUTO', async () => {
  for (const patch of [{ hash: 'b'.repeat(64) }, { key: 'mayorista:factura:2' }, { version: 0 }, { version: 1.5 }, { actorId: 2 }, { recordedAt: 'not-a-date' }, { recordedAt: '2026-12-04T12:00:00.000Z' }]) await assert.rejects(() => readMayoristaOverrides({ $queryRawUnsafe: async () => [{ ...head(), ...patch }] }, ['factura:1']), /MAYORISTA_HISTORY_QUARANTINED/);
  for (const patch of [{ invoiceFingerprint: 'bad' }, { mode: 'OFF' }, { employeeId: 'PRIVATE_PERSON' }, { manualCost: { ...payload().manualCost, extra: 'unexpected' } }]) {
    const p = { ...payload(), ...patch };
    await assert.rejects(() => readMayoristaOverrides({ $queryRawUnsafe: async () => [{ ...head(), payload: p, hash: sourceHash(p) }] }, ['factura:1']), /MAYORISTA_HISTORY_QUARANTINED/);
  }
});
test('identificadores inválidos fallan antes del SQL; módulo no importa writer/runtime/client', async () => {
  await assert.rejects(() => readMayoristaOverrides({ $queryRawUnsafe: async () => assert.fail('SQL before ID validation') }, ['factura:0']));
  const code = readFileSync('lib/rentabilidad/mayorista-overrides-read.ts', 'utf8');
  assert.doesNotMatch(code, /from ['"].*(?:prisma|store)|import\(['"]|saveMayoristaOverride|assertMayoristaRuntime|INSERT INTO|\$executeRaw|usuarios_admin/);
});
