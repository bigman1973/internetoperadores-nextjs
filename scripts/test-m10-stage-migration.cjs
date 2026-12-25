#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { Client } = require('pg');

async function main() {
  assert.equal(process.env.M10_DEPLOYMENT_TARGET, 'staging');
  assert.notEqual(process.env.VERCEL_ENV, 'production');
  const url = new URL(process.env.STAGING_DATABASE_URL || '');
  assert.equal(url.pathname, '/io_staging_finanzas');
  assert.equal(decodeURIComponent(url.username), 'io_staging_finanzas');
  const client = new Client({ connectionString:url.toString(), statement_timeout:30000, connectionTimeoutMillis:15000 });
  const migration = readFileSync(resolve(__dirname,'../prisma/migrations/20261225000500_m10_cierre_mes/migration.sql'),'utf8');
  let tests = 0;
  await client.connect();
  try {
    await client.query('BEGIN');
    const identity = (await client.query('SELECT current_database() AS db,current_user AS usuario LIMIT 1')).rows[0];
    assert.deepEqual(identity, { db:'io_staging_finanzas',usuario:'io_staging_finanzas' });
    const before = (await client.query("SELECT to_regclass('public.m10_cierres_mensuales') IS NULL AND to_regclass('public.m10_cierre_auditoria') IS NULL AS absent LIMIT 1")).rows[0];
    assert.equal(before.absent,true,'Probe only before installation; never tests on a real installed ledger.');
    await client.query(migration); tests++;
    const triggerCount = (await client.query("SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('m10_cierres_mensuales'::regclass,'m10_cierre_auditoria'::regclass) LIMIT 1")).rows[0].n;
    assert.equal(triggerCount,6); tests++;
    const payload = { schema:'M10_CIERRE_MENSUAL_V1',state:'BORRADOR',period:'2099-12',sourceFingerprint:'b'.repeat(64),preparedMail:{enabled:false},syntheticRolledBack:true };
    const id = randomUUID();
    const insert = 'INSERT INTO m10_cierres_mensuales(id,period,version,snapshot_hash,source_fingerprint,payload,actor_id,origin) VALUES($1::uuid,$2,$3,$4,$5,$6::jsonb,$7,$8)';
    const args = [id,'2099-12',1,'a'.repeat(64),'b'.repeat(64),JSON.stringify(payload),3,'MANUAL'];
    await client.query(insert,args); tests++;
    async function rejected(sql,args,codeOrMessage) {
      await client.query('SAVEPOINT m10_negative');
      let caught;
      try { await client.query(sql,args); } catch(error) { caught=error; }
      await client.query('ROLLBACK TO SAVEPOINT m10_negative');
      assert.ok(caught,'Expected rejection');
      assert.ok(caught.code===codeOrMessage || caught.message===codeOrMessage,'Unexpected rejection category'); tests++;
    }
    await rejected(insert,[randomUUID(),...args.slice(1)],'M10_SNAPSHOT_CONFLICT');
    await rejected(insert,[randomUUID(),'2099-12',2,'a'.repeat(64),'b'.repeat(64),JSON.stringify(payload),0,'MANUAL'],'M10_OWNER_STAGE_REQUIRED');
    for (const table of ['m10_cierres_mensuales','m10_cierre_auditoria']) {
      if(table==='m10_cierre_auditoria') await client.query('INSERT INTO m10_cierre_auditoria(id,cierre_id,period,snapshot_version,snapshot_hash,action,actor_id) VALUES($1::uuid,$2::uuid,$3,1,$4,$5,3)',[randomUUID(),id,'2099-12','a'.repeat(64),'GENERADO']);
      const field = table==='m10_cierres_mensuales' ? 'version=version' : 'action=action';
      await rejected(`UPDATE ${table} SET ${field}`,[],'M10_IMMUTABLE');
      await rejected(`DELETE FROM ${table}`,[],'M10_IMMUTABLE');
      await rejected(`TRUNCATE ${table} CASCADE`,[],'M10_IMMUTABLE');
    }
    await rejected('INSERT INTO m10_cierre_auditoria(id,cierre_id,period,snapshot_version,snapshot_hash,action,actor_id) VALUES($1::uuid,$2::uuid,$3,2,$4,$5,3)',[randomUUID(),id,'2099-12','a'.repeat(64),'REVISADO'],'M10_SNAPSHOT_CONFLICT');
    await client.query('ROLLBACK');
    const after = (await client.query("SELECT to_regclass('public.m10_cierres_mensuales') IS NULL AND to_regclass('public.m10_cierre_auditoria') IS NULL AS absent LIMIT 1")).rows[0];
    assert.equal(after.absent,true); tests++;
    console.log(JSON.stringify({pass:true,tests,target:'staging',mode:'SYNTHETIC_TRANSACTION_ALWAYS_ROLLED_BACK',persistedSnapshots:0,persistedReviews:0,migrationSha256:createHash('sha256').update(migration).digest('hex')}));
  } finally { await client.query('ROLLBACK').catch(()=>{}); await client.end(); }
}
main().catch(error=>{console.error(JSON.stringify({pass:false,error:typeof error.message==='string'&&/^[A-Z_]+$/.test(error.message)?error.message:'M10_MIGRATION_PROBE_FAILED',code:error.code}));process.exitCode=1;});
