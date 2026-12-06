import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceHash } from '../lib/rentabilidad/types';
import { readInstallationRules, INSTALLATION_RULE_POLICY } from '../lib/rentabilidad/instalaciones-estimacion-read';
import { INSTALLATION_ESTIMATE_KEY, VICTOR_INSTALLATION_PROPOSAL } from '../lib/rentabilidad/instalaciones-estimacion';
import { nativeBaseKey, NATIVE_INSTALLATION_BASE_POLICY, readNativeInstallationBase, readNativeInstallationBaseHistory, nativeInstallationManual, nativeInstallationCostProof } from '../lib/rentabilidad/instalaciones-native-base';
import { installationVersionConflict, type InstallationVersionRow } from '../lib/rentabilidad/instalaciones-persistencia';
const sha='a'.repeat(64), date='2026-12-06T10:34:00.000Z';
function rows(kind:'rule'|'base',count:number,saleId='factura:1'):InstallationVersionRow[] {
  const result:InstallationVersionRow[]=[];
  for(let version=1;version<=count;version++) {
    const payload:any=kind==='rule'
      ? {policy:INSTALLATION_RULE_POLICY,config:VICTOR_INSTALLATION_PROPOSAL,actorId:3,actorLabel:'Víctor',simulationToken:sha,sourceFingerprint:sha,simulation:{month:'2026-11',installation:{id:'INSTALACIONES_PROYECTOS'},consolidated:{}}}
      : {policy:NATIVE_INSTALLATION_BASE_POLICY,saleId,coverage:null,reason:'Retirar cobertura sintética conservando historial',sourceFingerprint:sha,actorId:3,actorLabel:'Víctor',simulationToken:sha};
    payload.previousHash=result.at(-1)?.hash??null;
    result.push({key:kind==='rule'?INSTALLATION_ESTIMATE_KEY:nativeBaseKey(saleId),version,payload,hash:sourceHash(payload),actorId:3,createdAt:date});
  }
  return result.reverse();
}
const copy=(r:InstallationVersionRow[])=>structuredClone(r);
function queryFor(data:InstallationVersionRow[],kind:'rule'|'base',calls:string[]=[]) {
  return async(sql:string,args?:unknown[])=>{
    calls.push(sql);
    assert.match(sql,/^SELECT stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",payload FROM rentabilidad_instalaciones_versiones /);
    assert.doesNotMatch(sql,/SELECT \*|DISTINCT ON|UPDATE|INSERT|DELETE|TRUNCATE|rentabilidad_versiones\b/);
    assert.match(sql,/LIMIT 500 OFFSET \d+$/);
    if(kind==='rule')assert.deepEqual(args,[INSTALLATION_ESTIMATE_KEY]);
    else assert.match(sql,/left\(stable_key,17\)='inst-native-base:'/);
    const offset=Number(sql.match(/OFFSET (\d+)$/)![1]);
    return data.slice(offset,offset+500);
  };
}
test('real rules reader paginates and verifies complete canonical hash + owner3 + CAS chain',async()=>{
  const data=rows('rule',501),calls:string[]=[];
  const history=await readInstallationRules(queryFor(data,'rule',calls));
  assert.equal(calls.length,2);assert.match(calls[1],/OFFSET 500$/);
  assert.equal(history.length,501);assert.equal(history[0].version,501);assert.equal(history.at(-1)?.version,1);
  assert.equal(history[0].hash,data[0].hash);assert.equal(history[0].installationMargins.INSTALACIONES_RESTO,8);
  assert.deepEqual(await readInstallationRules(queryFor([],'rule')),[]);
});
test('real rules reader rejects corruption, gaps, duplicate versions, bad actor/date/policy/key even under a valid head',async()=>{
  const original=rows('rule',3);
  const mutations:Array<(r:InstallationVersionRow[])=>void>=[
    r=>{r[1].hash='b'.repeat(64);},r=>{r.splice(1,1);},r=>{r[1].version=3;},
    r=>{r[1].actorId=4;},r=>{r[1].payload.actorId=4;r[1].hash=sourceHash(r[1].payload);},
    r=>{r[1].createdAt='not-a-date';},r=>{r[1].payload.policy='other';r[1].hash=sourceHash(r[1].payload);},
    r=>{r[1].key='other';},r=>{r[1].payload.previousHash=sha;r[1].hash=sourceHash(r[1].payload);},
    r=>{r[1].version=0;},r=>{r[1].hash='A'.repeat(64);},r=>{r[1].payload.config.installationMargins.ISP=8;r[1].hash=sourceHash(r[1].payload);},
  ];
  for(const change of mutations){const data=copy(original);change(data);await assert.rejects(()=>readInstallationRules(queryFor(data,'rule')),/INSTALLATION_ESTIMATE_HISTORY_INVALID/);}
});
test('real BASE reader validates all history before selecting latest per sale; withdrawn decision remains exportable',async()=>{
  const data=[...rows('base',3,'factura:1'),...rows('base',2,'factura:2')];
  const heads=await readNativeInstallationBase(queryFor(data,'base'));
  assert.deepEqual(heads.map(d=>[d.saleId,d.version,d.coverage]),[['factura:1',3,null],['factura:2',2,null]]);
  assert.equal((await readNativeInstallationBaseHistory(queryFor(data,'base'))).length,5);
  for(const mutation of [
    (r:InstallationVersionRow[])=>{r.splice(1,1);},
    (r:InstallationVersionRow[])=>{r[1].hash='b'.repeat(64);},
    (r:InstallationVersionRow[])=>{r[1].payload.actorId=4;r[1].hash=sourceHash(r[1].payload);},
    (r:InstallationVersionRow[])=>{r[1].payload.coverage={coveredBaseCents:1,evidence:'Material completo de prueba',scope:'MATERIAL_COMPLETE'};r[1].hash=sourceHash(r[1].payload);},
    (r:InstallationVersionRow[])=>{r[1].payload.saleId='factura:999';r[1].hash=sourceHash(r[1].payload);},
  ]){const invalid=copy(data);mutation(invalid);await assert.rejects(()=>readNativeInstallationBase(queryFor(invalid,'base')),/INSTALLATION_NATIVE_BASE_HISTORY_INVALID/);}
});
test('legacy unchanged payload hash remains readable only in STAGING; Production requires every CAS field',async()=>{
  for(const kind of ['rule','base'] as const){
    const legacy=rows(kind,2);for(const row of legacy){delete row.payload.previousHash;if(kind==='rule')delete row.payload.sourceFingerprint;row.hash=sourceHash(row.payload);}
    const reader=kind==='rule'?readInstallationRules:readNativeInstallationBaseHistory;
    const stageQuery=async(sql:string)=>{assert.match(sql,/FROM rentabilidad_versiones /);return legacy;};
    assert.equal((await reader(stageQuery,'STAGING')).length,2);
    await assert.rejects(()=>reader(queryFor(legacy,kind),'PRODUCTION'),/HISTORY_INVALID/);
  }
});
test('BASE proof cannot create links, infer ALL_COSTS from material completeness, or reuse stale source',()=>{
  const sale:any={id:'factura:1',nativeId:1,issuedId:'e1',number:'INST/1',series:'INST',date:'2026-11-10',base:'100',total:null,clientName:'SYNTHETIC',state:'EMITIDA'};
  const source={sales:[sale],purchases:[],links:[]};
  assert.equal(nativeInstallationCostProof(sale,[],[]).valid,false);
  const d:any={...rows('base',1)[0].payload,coverage:{coveredBaseCents:10000,evidence:'Todos los costes de la venta revisados',scope:'ALL_COSTS_OF_SALE_SLICE'},hash:sha,version:1,createdAt:date};
  const before=structuredClone(source);
  assert.equal(nativeInstallationManual(source,[d])[sale.id].valid,false);
  assert.deepEqual(source,before);assert.deepEqual(nativeInstallationManual(source,[{...d,coverage:null}]),{});
});
test('native CAS SQL error maps to conflict but payload/owner failures do not',()=>{
  for(const e of [{code:'40001'},{code:'23505'},{code:'P2034'},{code:'P2010',meta:{code:'23514',message:'INSTALLATION_VERSION_CONFLICT'}},{code:'23514',message:'INSTALLATION_VERSION_CONFLICT'}])assert.equal(installationVersionConflict(e),true);
  for(const e of [{code:'P2010',meta:{code:'42501',message:'INSTALLATION_LIVE_OWNER_REQUIRED'}},{code:'P2010',meta:{code:'23514',message:'INSTALLATION_PAYLOAD_INVALID'}}])assert.equal(installationVersionConflict(e),false);
});
test('DDL exact contract: isolated additive table, live owner/CAS/hash-shape and independent truncate guard; preserving rollback',()=>{
  const sql=readFileSync('prisma/migrations/20261206_113400_area3_instalaciones_versiones/migration.sql','utf8');
  assert.match(sql,/kind text NOT NULL DEFAULT 'reference' CHECK \(kind='reference'\)/);
  assert.match(sql,/created_at timestamptz NOT NULL/);assert.match(sql,/REFERENCES public\.usuarios_admin\(id\)/);
  assert.match(sql,/NEW\.actor_id<>3/);assert.match(sql,/id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE/);
  assert.match(sql,/BEFORE INSERT OR UPDATE OR DELETE ON public\.rentabilidad_instalaciones_versiones/);
  assert.match(sql,/BEFORE UPDATE OR DELETE OR TRUNCATE ON public\.rentabilidad_instalaciones_versiones\nFOR EACH STATEMENT/);
  assert.match(sql,/INSTALLATION_LEGACY_HISTORY_EXPLICIT_REVIEW_REQUIRED/);assert.doesNotMatch(sql,/INSERT INTO|legacy boolean/);
  assert.match(sql,/NEW\.payload->'previousHash' IS DISTINCT FROM/);assert.match(sql,/INSTALLATION_VERSION_CONFLICT/);
  assert.match(sql,/ALL_COSTS_OF_SALE_SLICE/);
  for(const trigger of ['rentabilidad_instalaciones_versiones_append_only','rentabilidad_instalaciones_versiones_no_truncate'])assert.match(sql,new RegExp('ALTER TABLE public\\.rentabilidad_instalaciones_versiones\\s+ENABLE ALWAYS TRIGGER '+trigger+';'));
  const additiveOnly=sql.replace(/^--.*$/gm,'').replace(/ALTER TABLE public\.rentabilidad_instalaciones_versiones\s+ENABLE ALWAYS TRIGGER rentabilidad_instalaciones_versiones_(append_only|no_truncate);/g,'');
  assert.doesNotMatch(additiveOnly,/\bDROP\b|ALTER TABLE|DISABLE TRIGGER|CREATE OR REPLACE|\bdigest\(/);
  const rollback=readFileSync('docs/areas/sql/20261206-instalaciones-versiones-rollback.sql','utf8');
  assert.match(rollback,/INSTALLATION_ROLLBACK_EXPORT_CHANGED/);assert.match(rollback,/INSTALLATION_ROLLBACK_CACHE_DEPENDENCY_STILL_PRESENT/);
  assert.match(rollback,/inst_rollback_export_sha256/);assert.match(rollback,/inst_rollback_export_hashes_verified/);
  assert.ok(rollback.indexOf('INSTALLATION_ROLLBACK_EXPORT_CHANGED')<rollback.indexOf('DROP TABLE public.rentabilidad_instalaciones_versiones RESTRICT'));
  assert.doesNotMatch(rollback.replace(/^--.*$/gm,''),/\bCASCADE\b|CREATE TABLE|INSERT INTO|DROP TABLE public\.rentabilidad_versiones\b/);
});

test('explicit STAGING adapter preserves legacy owner7 history; Production never falls back to old ledger',async()=>{
  for(const kind of ['rule','base'] as const) {
    const legacy=rows(kind,1);
    legacy[0].actorId=7;legacy[0].payload.actorId=7;delete legacy[0].payload.previousHash;
    if(kind==='rule')delete legacy[0].payload.sourceFingerprint;
    legacy[0].hash=sourceHash(legacy[0].payload);
    const reader=kind==='rule'?readInstallationRules:readNativeInstallationBaseHistory;
    const calls:string[]=[];
    const query=async(sql:string)=>{calls.push(sql);assert.match(sql,/FROM rentabilidad_versiones WHERE kind='reference'/);assert.doesNotMatch(sql,/rentabilidad_instalaciones_versiones/);return legacy;};
    assert.equal((await reader(query,'STAGING'))[0].actorId,7);assert.equal(calls.length,1);
    await assert.rejects(()=>reader(queryFor(legacy,kind),'PRODUCTION'),/HISTORY_INVALID/);
    let prodCalls=0;
    await assert.rejects(()=>reader(async(sql:string)=>{prodCalls++;assert.match(sql,/FROM rentabilidad_instalaciones_versiones/);throw new Error('missing exclusive table');},'PRODUCTION'),/missing exclusive table/);
    assert.equal(prodCalls,1);
  }
});
