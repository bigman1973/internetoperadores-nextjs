import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCommand, stagingConfigured, checkedMonth, checkedId, readCommand } from '../lib/m13/contract';
const env = { DATABASE_URL: 'postgresql://io_staging_finanzas@example.invalid:5432/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview' };
test('M13 solo admite configuración aislada; production y copias con otro usuario fallan', () => {
  assert.equal(stagingConfigured(env), true);
  for (const changed of [{ VERCEL_ENV: 'production' }, { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }, { DATABASE_URL: 'postgresql://postgres@example.invalid:5432/railway' }, { DATABASE_URL: 'postgresql://postgres@example.invalid:5432/io_staging_finanzas' }, { DATABASE_URL: 'https://example.invalid/io_staging_finanzas' }]) assert.equal(stagingConfigured({ ...env, ...changed }), false);
});
test('comandos cerrados y dos empresas distintas como mínimo', () => {
  assert.deepEqual(parseCommand({ action: 'create', name: ' Grupo Picber ', companyIds: [1, 2] }), { action: 'create', name: 'Grupo Picber', notes: '', companyIds: [1, 2] });
  for (const body of [{ action: 'create', name: 'Grupo', companyIds: [1, 1] }, { action: 'create', name: 'Grupo', companyIds: [1] }, { action: 'create', name: 'Grupo', companyIds: [1, 2], rol: 'SUPER_ADMIN' }, { action: 'update', id: 'bad', version: 0, name: 'Grupo', companyIds: [1, 2] }, { action: 'anything', companyIds: [1, 2] }]) assert.throws(() => parseCommand(body));
});
test('fecha e identidad estrictas', () => { assert.equal(checkedMonth('2026-12'), '2026-12'); assert.throws(() => checkedMonth('2026-13')); assert.throws(() => checkedMonth('2026-1')); assert.throws(() => checkedId('1')); });
test('el lector rechaza tipos y cuerpos sobredimensionados antes de procesar comandos', async () => {
  await assert.rejects(readCommand(new Request('https://example.invalid', { method: 'POST', body: '{}' })), /JSON/);
  await assert.rejects(readCommand(new Request('https://example.invalid', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ' '.repeat(16385) })), /grande/);
  await assert.rejects(readCommand(new Request('https://example.invalid', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })), /leer/);
});
test('backend vuelve a verificar identidad viva, versión, dueño, aislamiento y auditoría en transacción', () => {
  const write = readFileSync('lib/m13/write.ts', 'utf8');
  for (const marker of ['assertIdentity(tx)', 'FOR SHARE', 'isArea4Owner', 'pg_advisory_xact_lock', 'M13_VERSION_CONFLICT', 'M13_PROPOSAL_CHANGED', 'm13_grupos_auditoria', 'Serializable', 'FINANCE_DEPLOYMENT_READ_ONLY']) assert.ok(write.includes(marker), marker);
  const access = readFileSync('lib/m13/access.ts', 'utf8'); for (const marker of ['session.impersonation', 'trustedImpersonationContextResolutionFromRequest', 'verificarPermisoServer', 'isArea4Owner', 'actorId === 3', 'current_database()', 'current_user']) assert.ok(access.includes(marker), marker);
  const route = readFileSync('app/api/admin/finanzas/grupos/route.ts', 'utf8'); for (const marker of ["request.headers.get('origin')", "request.headers.get('sec-fetch-site')", 'readCommand(request)', 'private, no-store']) assert.ok(route.includes(marker), marker);
});
test('el módulo M13 no llama ISP/Graph ni genera PDF propio ni cambia usuarios', () => {
  for (const file of ['access', 'read', 'write', 'contract']) {
    const s = readFileSync(`lib/m13/${file}.ts`, 'utf8'); assert.ok(!/\.usuarioAdmin\.(create|update|delete)|fetch\(|microsoft-graph|ispgestion\/|getAccessToken|process\.env\.[A-Z_]+\s*=(?!=)/.test(s), file);
  }
  const sql = readFileSync('scripts/m13/20261225_m13_grupos_staging.sql', 'utf8'); assert.ok(sql.includes("current_database() <> 'io_staging_finanzas'")); assert.ok(sql.includes("current_user <> 'io_staging_finanzas'")); assert.equal((sql.match(/CREATE TABLE IF NOT EXISTS m13_/g) || []).length, 4); assert.ok(!/ALTER TABLE|CREATE USER|CREATE ROLE|INSERT INTO clientes_web|UPDATE facturas/.test(sql));
});
