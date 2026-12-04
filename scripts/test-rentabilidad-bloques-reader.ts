import assert from 'node:assert/strict';
import test from 'node:test';
import { businessBlocksStageConfigured, readStagingBusinessBlocks, readBusinessBlocksSource, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';

const env = { FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', DATABASE_URL: 'postgresql://io_staging_finanzas:NOT-A-CREDENTIAL@localhost/io_staging_finanzas' };
const report = () => ({ period: '2026-11', mode: 'real', monthly: [{ month: '2026-11', products: [{ product: 'Servicios IT', income: 425.48, cost: 0, estimatedCost: 0, pending: true }], imputaciones: { totals: { poolCents: '0' }, blockPools: { ioTelecomCents: '0', draxtonGroupCents: '0' } } }], clients: [] });

test('guardia estricta valida nombre DB, usuario, rama y entorno, nunca NODE_ENV sólo', () => {
  assert.equal(businessBlocksStageConfigured(env), true);
  for (const patch of [{ DATABASE_URL: 'postgresql://production@localhost/io_staging_finanzas' }, { DATABASE_URL: 'postgresql://io_staging_finanzas@localhost/production' }, { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }, { DATABASE_URL: 'not-url' }, { VERCEL_ENV: undefined }]) assert.equal(businessBlocksStageConfigured({ ...env, ...patch }), false);
  assert.equal(businessBlocksStageConfigured({ NODE_ENV: 'development' }), false);
});

test('fuera STAGING attachment devuelve null sin inicializar Prisma o SQL', async () => {
  const keys = Object.keys(env), saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try { delete process.env.FINANCE_STAGING_SANDBOX; assert.equal(await readStagingBusinessBlocks(report()), null); }
  finally { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
});

test('lector rechaza target runtime antes del primer SELECT de negocio', async () => {
  const sql: string[] = [];
  await assert.rejects(() => readBusinessBlocksSource(async q => { sql.push(q); return [{ db: 'production', usuario: 'io_staging_finanzas', readonly: 'on' }]; }, report()), /STAGING_REQUIRED/);
  assert.equal(sql.length, 1); assert.ok(sql[0].includes('current_database()'));
});

test('conexión no READ ONLY y usuario no aislado fallan cerrado', async () => {
  for (const identity of [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'off' }, { db: 'io_staging_finanzas', usuario: 'root', readonly: 'on' }]) {
    let queries = 0; await assert.rejects(() => readBusinessBlocksSource(async () => { queries++; return [identity]; }, report()), /STAGING_REQUIRED/); assert.equal(queries, 1);
  }
});

test('lector pagina SELECT de columnas mínimas y usa contratos del mismo mes', async () => {
  const queries: string[] = [];
  const q = async (sql: string) => {
    queries.push(sql); assertBusinessBlocksSelect(sql);
    assert.ok(!/empleados|nominas|usuarios_admin|datos_ocr_raw|payload\s*,|SELECT\s+\*/i.test(sql));
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.includes('FROM facturas f')) return /OFFSET 0$/.test(sql) ? Array.from({ length: 500 }, (_, i) => ({ native_id: i + 1, issued_id: `issued-${i}`, number: `INST26/${i}`, series: 'INST', date: '2026-11-05', client_name: 'Cliente sintético', base: '1.00', state: 'EMITIDA' })) : [{ native_id: 501, issued_id: 'issued-501', number: 'INST26/501', series: 'INST', date: '2026-11-05', client_name: 'Cliente sintético', base: '1.00', state: 'EMITIDA' }];
    if (sql.includes('FROM rentabilidad_snapshots')) return [{ id: 'snapshot-synth', month: '2026-11', version: 12, contracts: [{ product: 'Servicios IT', contractCode: '2585', ggccId: null, income: 425.48 }], draxton: null }];
    return [];
  };
  const result = await readBusinessBlocksSource(q, report());
  assert.equal(result.source.bookCount, 501); assert.equal(result.documents.length, 501);
  assert.equal(result.selected.blocks.find(b => b.id === 'IT_EXTERNO')!.income, 425.48);
  assert.equal(result.selected.reconciliation.analyticalDifference, 0);
  assert.ok(queries.some(q => q.includes('FROM facturas f') && q.endsWith('OFFSET 500')));
  assert.equal(result.source.relationshipCount, 0); assert.equal(result.selected.total.income, null);
});

test('SQL no admite mutaciones, select estrella ni LIMIT omitido', () => {
  for (const sql of ['UPDATE facturas SET base=0', 'SELECT id FROM facturas', 'SELECT * FROM facturas LIMIT 1', 'SELECT id FROM facturas LIMIT 1; DELETE FROM facturas']) assert.throws(() => assertBusinessBlocksSelect(sql), /SELECT_ONLY/);
  assertBusinessBlocksSelect('SELECT id FROM facturas ORDER BY id LIMIT 500 OFFSET 0');
});
