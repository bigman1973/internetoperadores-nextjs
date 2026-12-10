import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const path='prisma/migrations/20261209_190000_area3_reconciliation_staging/migration.sql';
const original=readFileSync(path,'utf8');
const migration=readFileSync('scripts/test-rentabilidad-pr25-destinations-migration.sql','utf8');
const rollback=readFileSync('scripts/test-rentabilidad-pr25-destinations-rollback.sql','utf8');
test('consumed migration is unchanged byte for byte and does not support shared',()=>{
 assert.equal(createHash('sha256').update(original).digest('hex'),'12ce0d3cb0145b30911570a89ac570ec1499e9fdc5670bcdd59e885c3c1fd641');
 assert.doesNotMatch(original,/WHEN 'shared'/);
});
test('new SQL extends only target validator, leaves ALWAYS append-only actor and source trigger untouched',()=>{
 assert.match(migration,/CREATE OR REPLACE FUNCTION public\.rentabilidad_reconciliation_target_valid/);
 assert.match(migration,/WHEN 'shared' THEN public\.rentabilidad_reconciliation_shared_valid/);
 assert.doesNotMatch(migration,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\s+(?:INTO|FROM|public\.)/i);
 assert.doesNotMatch(migration,/ALTER TABLE|CREATE TRIGGER|DISABLE TRIGGER|rentabilidad_reconciliation_append_only/);
 for(const sql of [migration,rollback])for(const guard of ["current_database()<>'io_staging_finanzas'","current_user<>'io_staging_finanzas'","current_setting('transaction_read_only')<>'off'","current_setting('session_replication_role')<>'origin'"])assert(sql.includes(guard));
});
test('SQL shared mirrors bounded strict shape, duplicate memberships, provenance and groups',()=>{
 for(const word of ['clientCodes','contractCode','provenanceContractCodes','groupKey','groupName','BETWEEN 1 AND 200','code=ANY(clients)','group_key=ANY(groups)','code=ANY(provenance)','code=ANY(contracts)'])assert(migration.includes(word));
 assert.match(migration,/provider NOT IN \('CLOUD_101','ACENS','GOOGLE_WORKSPACE'\)/);
 assert.match(migration,/jsonb_typeof\(target->'recipients'\) IS DISTINCT FROM 'array'/);
 assert.match(migration,/jsonb_typeof\(recipient->'clientCodes'\) IS DISTINCT FROM 'array'/);
});
test('rollback restores exact prior target validator and fails closed with any shared event',()=>{
 const fn=(sql:string)=>sql.slice(sql.indexOf('FUNCTION public.rentabilidad_reconciliation_target_valid'),sql.indexOf('$$;',sql.indexOf('FUNCTION public.rentabilidad_reconciliation_target_valid'))+3);
 assert.equal(fn(rollback),fn(original));
 assert.match(rollback,/RECONCILIATION_SHARED_ROLLBACK_BLOCKED/);assert.match(rollback,/LIMIT 1/);assert.doesNotMatch(rollback,/DELETE FROM/);
});
