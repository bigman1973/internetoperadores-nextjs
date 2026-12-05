// OFFLINE ONLY: preinstalled ephemeral PostgreSQL on loopback 55445; NEVER .env/Stage.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Client}=require('pg');
const deps=['facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas','componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton','empresas_grupo_draxton','clientes_web','contratos_proveedor_draxton','rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas','historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton','imputaciones_coste_cliente','repartos_coste_cliente','documentos_coste_operadora','fuentes_coste_operadora'];
const config={host:'127.0.0.1',port:55445,user:'ubuntu',database:'postgres'};
async function run(){const admin=new Client(config);await admin.connect();await admin.query('CREATE ROLE io_staging_finanzas LOGIN');await admin.query('CREATE DATABASE io_staging_finanzas OWNER io_staging_finanzas');await admin.end();
 const cfg={...config,user:'io_staging_finanzas',database:'io_staging_finanzas'},c=new Client(cfg);await c.connect();
 for(const d of deps)await c.query(`CREATE TABLE ${d}(id integer PRIMARY KEY,value text)`);
 let sql=fs.readFileSync(path.join(__dirname,'../prisma/migrations/20261205_143000_area3_rentabilidad_fast_summary/migration.sql'),'utf8');
 // Only the local test fixture changes the local server-port assertion. Identity remains checked.
 sql=sql.replace('inet_server_port()<>5432','inet_server_port()<>55445');await c.query(sql);
 const revision=async()=>Number((await c.query('SELECT revision FROM rentabilidad_get_revisions ORDER BY revision DESC LIMIT 1')).rows[0].revision);
 let current=await revision();assert.equal(current,1);
 const advanced=async()=>{const next=await revision();assert.ok(next>current,'committed revision must increase, not necessarily be consecutive');current=next;};
 for(const d of deps){for(const op of [`INSERT INTO ${d} VALUES(1,'a')`,`UPDATE ${d} SET value='b' WHERE id=1`,`DELETE FROM ${d} WHERE id=1`,`TRUNCATE ${d}`]){await c.query(op);await advanced();}}
 for(const d of deps){await c.query('BEGIN');await c.query(`INSERT INTO ${d} VALUES(2,'rollback')`);assert.ok(await revision()>current);await c.query('ROLLBACK');assert.equal(await revision(),current);}
 const reader=new Client(cfg);await reader.connect();await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const frozen=Number((await reader.query('SELECT max(revision) AS n FROM rentabilidad_get_revisions LIMIT 1')).rows[0].n);await c.query("INSERT INTO facturas VALUES(7,'concurrent')");await advanced();assert.equal(Number((await reader.query('SELECT max(revision) AS n FROM rentabilidad_get_revisions LIMIT 1')).rows[0].n),frozen);await reader.query('ROLLBACK');
 // An old RR source snapshot must not create a MAX(revision)+1 collision.
 await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
 const oldWriterRevision=Number((await reader.query('SELECT max(revision) AS n FROM rentabilidad_get_revisions LIMIT 1')).rows[0].n);
 await c.query("INSERT INTO facturas VALUES(8,'newer-committed-writer')");await advanced();assert.ok(current>oldWriterRevision);
 await reader.query("INSERT INTO facturas_emitidas VALUES(9,'older-snapshot-writer')");await reader.query('COMMIT');await advanced();
 // Cache writes do not auto-invalidate; no foreign source/payload is stored here.
 const args=['a'.repeat(64),current,'2026-11','00000000-0000-4000-8000-000000000001',1,'b'.repeat(64),'test','io-stage-fast-summary-20261205-v1','c'.repeat(64),'{}',new Date()];
 await c.query('INSERT INTO rentabilidad_public_month_summaries VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',args);assert.equal(await revision(),current);
 for(const table of ['rentabilidad_get_revisions','rentabilidad_public_month_summaries'])for(const q of [`UPDATE ${table} SET ${table==='rentabilidad_get_revisions'?'graph=graph':'engine=engine'}`,`DELETE FROM ${table}`,`TRUNCATE ${table}`])await assert.rejects(()=>c.query(q),/APPEND_ONLY|cannot truncate a table referenced/);
 await c.query("SET session_replication_role='replica'").then(()=>assert.fail('non-superuser must not bypass ALWAYS invalidation'),()=>{});
 await reader.end();await c.end();console.log(JSON.stringify({ok:true,localOnly:true,dependencies:deps.length,mutations:deps.length*4,rollbacks:deps.length,rrSnapshot:true,oldRRWriterDoesNotFail:true,monotonicSequenceGapsSafe:true,cacheSelfInvalidation:false,immutableCacheAndLedger:true,stageWrites:0}));}
run().catch(e=>{console.error(e);process.exitCode=1});
