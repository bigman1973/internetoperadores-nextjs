import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertRedComponentesRuntime,findRedComponentesReplay,redComponentesRequestHash,signRedComponentesToken,saveRedComponentes,redComponentesSimulation} from '../lib/rentabilidad/red-componentes-store';
import {defaultRedComponentesConfig} from '../lib/rentabilidad/red-componentes';
const config=defaultRedComponentesConfig('2026-01');
const env={DATABASE_URL:'postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',RENTABILIDAD_ENABLED:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging'};
test('solo staging exacto; hostname, puerto, usuario, database, entorno y rama no intercambiables',()=>{
  assert.doesNotThrow(()=>assertRedComponentesRuntime(env));
  for(const change of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{RENTABILIDAD_ENABLED:'0'},{FINANCE_STAGING_SANDBOX:'0'},{IO_PRODUCTION_READ_ONLY:'1'},{DATABASE_URL:env.DATABASE_URL.replace('34880','5432')},{DATABASE_URL:env.DATABASE_URL.replace('/io_staging_finanzas','/railway')},{DATABASE_URL:env.DATABASE_URL.replace('yamanote.proxy.rlwy.net','fixture.invalid')}])assert.throws(()=>assertRedComponentesRuntime({...env,...change}),/RENTABILIDAD_STAGING_REQUIRED/);
});
test('token cambia con actor, matriz, revisión, foto y cabeza; hash canónico estable',()=>{
  const secret='x'.repeat(40),basis={actorId:3,config,revision:'30',photo:'a',head:1};
  const first=signRedComponentesToken(basis,secret);assert.match(first,/^[a-f0-9]{64}$/);
  assert.equal(first,signRedComponentesToken({...basis},secret));
  for(const change of [{actorId:4},{revision:'31'},{photo:'b'},{head:2},{config:{...config,effectiveFrom:'2026-02'}}])assert.notEqual(first,signRedComponentesToken({...basis,...change},secret));
  assert.notEqual(first,signRedComponentesToken(basis,'z'.repeat(40)));assert.throws(()=>signRedComponentesToken(basis,'short'),/TOKEN_UNAVAILABLE/);
});
test('repetición exacta devuelve versión anterior; reutilización con otro payload rechazada',()=>{
  const hash=redComponentesRequestHash('2026-11',config,3),row={version:1,payload:{simulationToken:'a'.repeat(64),requestHash:hash}};
  assert.equal(findRedComponentesReplay([row],'a'.repeat(64),hash),row);
  assert.equal(findRedComponentesReplay([row],'b'.repeat(64),hash),null);
  assert.throws(()=>findRedComponentesReplay([row],'a'.repeat(64),redComponentesRequestHash('2026-11',config,4)),/TOKEN_CONFLICT/);
});
test('readonly impide guardar antes de importar el cliente de base de datos',async()=>{
  const changes={...env,FINANCE_DEPLOYMENT_READ_ONLY:'1',IO_PRODUCTION_READ_ONLY:undefined};const before=Object.fromEntries(Object.keys(changes).map(k=>[k,process.env[k]]));
  try{for(const[k,v]of Object.entries(changes)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await assert.rejects(()=>saveRedComponentes('2026-11',config,'a'.repeat(64),'GUARDAR_RED_COMPONENTES',3),(e:any)=>e.code==='RENTABILIDAD_READ_ONLY');}
  finally{for(const[k,v]of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
test('API mantiene origen/JSON/límite, SUPER_ADMIN nativo y prohibición de cabeceras de identidad',()=>{
  const api=readFileSync('app/api/admin/rentabilidad/red-componentes/route.ts','utf8');
  assert.match(api,/requireRentabilidadAdmin/);assert.match(api,/readJson\(req\)/);assert.match(api,/\.strict\(\)/);assert.match(api,/x-io-actor-id/);assert.match(api,/gate\(req\).*requireRedComponentesAdmin/);
  const store=readFileSync('lib/rentabilidad/red-componentes-store.ts','utf8');
  assert.match(store,/rentabilidad:writer:v1/);assert.match(store,/Serializable/);assert.match(store,/SET TRANSACTION READ ONLY/);assert.match(store,/rol::text='SUPER_ADMIN'/);assert.match(store,/INSERT INTO rentabilidad_versiones/);assert.doesNotMatch(store,/UPDATE rentabilidad_versiones|DELETE FROM|rentabilidad_versiones_privadas/);
});
test('simulación agrupa tarifas con espacios en una sola fila y nunca transporta identidades de cliente',()=>{
  const report={period:'2026-11',products:[{product:'Red propia',income:10,sources:[{source:'external',provider:'Templus (housing)',payer:'Vola',status:'ESTIMADO',amount:2}]}],contracts:[{contractCode:'x',clientCode:'private',clientName:'PRIVATE CLIENT',product:'Red propia',tariff:'PERDIU 1',active:true,income:10,rawIncome:10,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,costSources:[]}]};
  const result=redComponentesSimulation(report,config);assert.equal(result.tariffs.filter(r=>r.tariff==='PERDIU1').length,1);assert.equal(result.tariffs.find(r=>r.tariff==='PERDIU1')?.incomeCents,'1000');assert.doesNotMatch(JSON.stringify(result),/PRIVATE CLIENT|clientCode|contractCode|monthlyCostCents/);
});
test('simulación no llama sin repartir al coste asignado a otra clasificación canónica',()=>{
  const row={active:true,income:10,rawIncome:10,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,costSources:[]};
  const report={period:'2026-11',products:[{product:'Red propia',income:10,sources:[{source:'external',provider:'Templus (housing)',payer:'Vola',status:'ESTIMADO',amount:2}]}],contracts:[{...row,contractCode:'red',product:'Red propia',tariff:'PERDIU 1'},{...row,contractCode:'hosting',product:'Cloud 101',tariff:'SERVIDOR VIRTUAL'}]};
  const result=redComponentesSimulation(report,config),templus=result.components.find(c=>c.component==='TEMPLUS')!;
  assert.equal(templus.costCents,'200');assert.equal(templus.allocatedCents,'200');assert.equal(templus.unallocatedCents,'0');
  assert.equal(result.totals.allocatedCents,'200');assert.equal(result.totals.unallocatedCents,'0');
  assert.equal(result.tariffs.find(t=>t.tariff==='PERDIU1')?.costCents,'33');
  assert.equal(result.tariffs.find(t=>t.tariff==='SERVIDORVIRTUAL')?.contracts,0);
  assert.equal(report.contracts[1].product,'Cloud 101');assert.match(result.notes.join(' '),/otra clasificación/);
});
test('ejecución asistida inválida rechazada antes de abrir una transacción',async()=>{
  for(const execution of [{method:'ASSISTED_USER_INSTRUCTION',executor:'Otro',requestedAt:'2026-12-08T18:05:51+01:00'},{method:'ASSISTED_USER_INSTRUCTION',executor:'Manus',requestedAt:'no-date'}])
    await assert.rejects(()=>saveRedComponentes('2026-11',config,'a'.repeat(64),'GUARDAR_RED_COMPONENTES',3,execution as any),(e:any)=>e.code==='RED_COMPONENTES_EXECUTION_INVALID');
});
test('simulación une alias RDS y APP BBDD con sus filas validadas sin duplicar tarifas',()=>{
  const report={period:'2026-11',products:[{product:'Red propia',income:20,sources:[]}],contracts:['RDS','APP BBDD'].map((tariff,i)=>({contractCode:String(i),product:'Red propia',tariff,active:true,income:10,rawIncome:10,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,costSources:[]}))};
  const result=redComponentesSimulation(report,config);
  for(const tariff of ['SERVIDORRDS','SERVIDORAPPBBDD'])assert.equal(result.tariffs.find(r=>r.tariff===tariff)?.contracts,1);
  assert(!result.tariffs.some(r=>r.tariff==='RDS'||r.tariff==='APPBBDD'));
});
