import assert from 'node:assert/strict';
import test from 'node:test';
import { saveReviewedDraxtonBillingSupplement } from '../lib/rentabilidad/store';

const approved = {
  DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  RENTABILIDAD_ENABLED: '1', IO_PRODUCTION_READ_ONLY: '0',
};
async function withEnv(patch: Record<string, string>, run: () => Promise<void>) {
  const values = { ...approved, ...patch }, previous = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  Object.assign(process.env, values);
  try { await run(); } finally { for (const [k, v] of Object.entries(previous)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
for (const [name, patch] of [
  ['Production', { VERCEL_ENV: 'production' }],
  ['otra rama preview', { VERCEL_GIT_COMMIT_REF: 'otra-rama' }],
  ['sandbox apagado', { FINANCE_STAGING_SANDBOX: '0' }],
  ['Rentabilidad apagada', { RENTABILIDAD_ENABLED: '0' }],
  ['usuario de BD distinto', { DATABASE_URL: 'postgresql://postgres:fixture@127.0.0.1:9/io_staging_finanzas' }],
  ['base distinta', { DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/otra_base' }],
  ['barrera de producción', { IO_PRODUCTION_READ_ONLY: '1' }],
] as Array<[string, Record<string, string>]>) {
  test(`complemento rechaza ${name} antes de validar o conectar`, async () => {
    await withEnv(patch, async () => {
      await assert.rejects(saveReviewedDraxtonBillingSupplement({}, 'a'.repeat(64), 3), (error: any) => error.code === 'RENTABILIDAD_STAGING_REQUIRED');
    });
  });
}
test('staging permitido aún rechaza una fuente inválida antes de cualquier conexión', async () => {
  await withEnv({}, async () => {
    await assert.rejects(saveReviewedDraxtonBillingSupplement({}, 'a'.repeat(64), 3), (error: any) => error.code === 'DRAXTON_BILLING_SUPPLEMENT_INVALID');
  });
});
