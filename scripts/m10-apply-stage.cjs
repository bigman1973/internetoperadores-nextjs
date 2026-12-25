#!/usr/bin/env node
'use strict';

// Applies ONLY the additive M10 migration. Never runs Prisma's unrelated backlog.
// The destination must be explicitly supplied as STAGING_DATABASE_URL.
const { Client } = require('pg');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createHash } = require('node:crypto');
const MIGRATION = resolve(__dirname, '../prisma/migrations/20261225000500_m10_cierre_mes/migration.sql');

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--check', '--apply'].includes(args[0])) throw new Error('USAGE_CHECK_OR_APPLY');
  if (process.env.M10_DEPLOYMENT_TARGET !== 'staging' || process.env.VERCEL_ENV === 'production') throw new Error('STAGING_TARGET_REQUIRED');
  let url;
  try { url = new URL(process.env.STAGING_DATABASE_URL || ''); } catch { throw new Error('STAGING_DATABASE_URL_REQUIRED'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname !== '/io_staging_finanzas'
    || decodeURIComponent(url.username) !== 'io_staging_finanzas') throw new Error('STAGING_DATABASE_IDENTITY_REQUIRED');
  const sql = readFileSync(MIGRATION, 'utf8');
  const sha256 = createHash('sha256').update(sql).digest('hex');
  const client = new Client({ connectionString: url.toString(), statement_timeout: 30_000, connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    await client.query(args[0] === '--check' ? 'BEGIN READ ONLY' : 'BEGIN');
    const identity = await client.query('SELECT current_database() AS db, current_user AS usuario LIMIT 1');
    if (identity.rows.length !== 1 || identity.rows[0].db !== 'io_staging_finanzas' || identity.rows[0].usuario !== 'io_staging_finanzas') throw new Error('STAGING_LIVE_IDENTITY_REQUIRED');
    if (args[0] === '--apply') await client.query(sql);
    const tables = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('m10_cierres_mensuales','m10_cierre_auditoria') ORDER BY tablename LIMIT 2");
    await client.query('COMMIT');
    console.log(JSON.stringify({ target: 'staging', operation: args[0].slice(2), migrationSha256: sha256, tables: tables.rows.map(r => r.tablename), production: false }));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { await client.end(); }
}
main().catch(error => {
  // Never print driver errors: they can contain rows, credentials or connection details.
  const safe = typeof error?.message === 'string' && /^[A-Z_]+$/.test(error.message) ? error.message : 'M10_STAGE_MIGRATION_FAILED';
  console.error(JSON.stringify({ target: 'staging', error: safe }));
  process.exitCode = 1;
});
