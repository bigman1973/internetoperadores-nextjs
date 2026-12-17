import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {Prisma} from '@prisma/client';
import * as core from '../lib/rentabilidad/reconciliation';
import * as types from '../lib/rentabilidad/types';
import * as dto from '../lib/rentabilidad/reconciliation-types';
import * as store from '../lib/rentabilidad/store';
import * as destinations from '../lib/rentabilidad/reconciliation-destinations';
import * as context from '../lib/rentabilidad/pr25-panel-context';
import * as zoom from '../lib/rentabilidad/reconciliation-zoom';
import * as policy from '../lib/area4/policy';
const local=createRequire(import.meta.url);
// Closed synthetic offline doubles: no real users, sessions, DB/network or process.env mutation.
const env={DATABASE_URL:'postgresql://io_staging_finanzas:synthetic@offline.invalid/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',AREA4_OWNER_USER_ID:'3'};
const month='2026-11';
const invoice={id:'SYN',provider:'DATOS101',number:'SYNTHETIC',date:month+'-04',base:'100.01',concept:'Synthetic service',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',sourceVersion:'v1',lineasDetalle:[{descripcion:'Synthetic service',importeNeto:'100.01',referencia:'SYN-REF'}]};
const target={kind:'shared',recipients:[{clientCodes:['A'],contractCode:'KA',provenanceContractCodes:['KA2']},{clientCodes:['B'],contractCode:'KB',provenanceContractCodes:[]}]};
const assignment=()=>{const l=core.reconciliationInvoiceLines(invoice,'CLOUD_101')[0];return {action:'assign',provider:'CLOUD_101',month,lineKey:l.key,sourceHash:l.sourceHash,sourceVersion:l.sourceVersion,target,requestId:'00000000-0000-4000-8000-000000000121',expectedVersion:0,expectedHash:null,reason:'Synthetic assignment'};};
function probe(patch:any={}){
 const history:any[]=[],statements:string[]=[],writes:any[]=[];let readOnly=false;
 const query=async(sql:string,...args:any[])=>{
  statements.push(sql);
  if(sql.includes('SET TRANSACTION READ ONLY')){readOnly=true;return [];}
  if(sql.includes('current_database'))return [{db:patch.wrongDb?'wrong':'io_staging_finanzas',usuario:'io_staging_finanzas',usr:'io_staging_finanzas',readOnly:readOnly?'on':'off',ro:readOnly?'on':'off'}];
  if(sql==="SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1"||sql==="SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE"){assert.deepEqual(args,[3]);return patch.actorDenied?[]:[{id:3}];}
  if(sql==="SELECT id FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1"){assert.deepEqual(args,[]);return patch.actorDenied?[]:[{id:3}];}
  if(sql.includes('pg_advisory'))return [{locked:''}];
  // Legacy shared destinations run without the derived namespace; match only the exact installation query.
  if(sql==="SELECT to_regclass('rentabilidad_derived.publication_jobs') IS NOT NULL AS derived_installed LIMIT 1")return [{derived_installed:false}];
  if(sql==="SELECT to_regclass('public.rentabilidad_reconciliation_events') IS NOT NULL AS available LIMIT 1")return [{available:!patch.tableMissing}];
  if(sql==="SELECT to_regclass('public.rentabilidad_pr25_panel_context') IS NOT NULL AS available LIMIT 1")return [{available:false}];
  if(sql.includes('FROM public.rentabilidad_reconciliation_events'))return history;
  if(sql.includes('FROM facturas_recibidas'))return patch.invoices??[invoice];
  if(sql.includes("kind='contract'"))return [['KA','A'],['KA2','A'],['KB','B']].filter(([code])=>code!==patch.missingContract).map(([code,client])=>({key:code,version:1,payload:{codigoContratoIsp:code,codigoCliente:client,nombreCliente:'Synthetic '+client,productoId:'RED_PROPIA',fechaAlta:'2026-01-01',activo:true}}));
  if(sql.includes('FROM rentabilidad_versiones'))return [];
  if(sql.includes('FROM rentabilidad_lineas'))return ['KA','KB'].map(contractCode=>({contractCode,month,amountCents:'20000'}));
  if(sql.includes('FROM facturas f')||sql.includes('FROM rentabilidad_snapshots'))return [];
  throw Error('Unexpected query: '+sql);
 };
 const execute=async(sql:any)=>{
  const text=sql.strings?.join('?')??String(sql);statements.push(text);
  if(text.includes('SET TRANSACTION READ ONLY')){readOnly=true;return 0;}
  assert(text.includes('INSERT INTO public.rentabilidad_reconciliation_events'));
  const v=sql.values,payload=JSON.parse(v[6]);writes.push(payload);history.push({id:v[0],kind:v[1],key:v[3],version:v[4],hash:v[5],payload,actorId:v[7],reason:v[8],createdAt:new Date('2026-12-10T00:00:00Z')});return 1;
 };
 const db={$transaction:async(cb:any)=>{readOnly=false;return cb({$queryRawUnsafe:query,$executeRaw:execute});}};
 const code=ts.transpileModule(readFileSync('lib/rentabilidad/reconciliation-store.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const mod={exports:{} as any};
 vm.runInNewContext(code,{module:mod,exports:mod.exports,process:{env:{...env,...patch.env}},Buffer,URL,Date,require:(name:string)=>{
  if(name==='@prisma/client')return {Prisma};if(name==='node:crypto')return local(name);
  if(name==='../area4/policy')return {...policy,configuredArea4OwnerId:()=>policy.configuredArea4OwnerId({...env,...patch.env})};
  if(name==='./store')return store;if(name==='./types')return {...types,sourceHash:(v:any)=>types.sourceHash(JSON.parse(JSON.stringify(v)))};
  if(name==='./reconciliation')return core;if(name==='./reconciliation-types')return dto;if(name==='./reconciliation-destinations')return destinations;if(name==='./pr25-panel-context')return context;if(name==='./reconciliation-zoom')return zoom;
  if(name==='./meeting-reader')return {readZoomInvoiceMonthCosts:async()=>({})};if(name==='../prisma')return {prisma:db};throw Error('Unexpected module '+name);
 }});
 return {service:mod.exports,history,statements,writes};
}
test('shared assign persisted once in existing in-memory append-only store with server cents and actor',async()=>{
 const p=probe(),input=assignment(),saved=await p.service.mutateReconciliation(input,3);
 assert.equal(saved.version,1);assert.equal(p.writes.length,1);assert.equal(p.history[0].actorId,3);assert.equal(p.history[0].payload.amountCents,'10001');assert.equal(p.history[0].payload.target.kind,'shared');
 assert.equal((await p.service.mutateReconciliation(input,3)).idempotent,true);assert.equal(p.writes.length,1);
 const response=await p.service.getReconciliation({provider:'CLOUD_101',month},3);assert.equal(response.totals.assignedCents,'10001');assert.equal(response.lines[0].shares.length,2);assert.equal(response.history.length,1);
 await assert.rejects(()=>p.service.mutateReconciliation({...input,requestId:'00000000-0000-4000-8000-000000000122'},3),/VERSION_CONFLICT/);
 await assert.rejects(()=>p.service.mutateReconciliation({...input,reason:'Different reason'},3),/IDEMPOTENCY_CONFLICT/);
});
test('shared edit versions replace principal target, retain prior events and current source budget',async()=>{
 const p=probe(),input=assignment(),first=await p.service.mutateReconciliation(input,3);
 const second=await p.service.mutateReconciliation({...input,requestId:'00000000-0000-4000-8000-000000000122',expectedVersion:first.version,expectedHash:first.hash,target:{kind:'shared',recipients:[{clientCodes:['A'],contractCode:'KA2',provenanceContractCodes:['KA']}] }},3);
 assert.equal(second.version,2);assert.equal(p.history.length,2);assert.equal(p.history[0].payload.target.recipients[0].contractCode,'KA');
 assert.equal((await p.service.getReconciliation({provider:'CLOUD_101',month},3)).lines[0].assignment.target.recipients[0].contractCode,'KA2');
});
test('shared repeat rule saves through existing rule action and signature evidence; ambiguity fails',async()=>{
 const l=core.reconciliationInvoiceLines(invoice,'CLOUD_101')[0],input={action:'rule',provider:'CLOUD_101',requestId:'00000000-0000-4000-8000-000000000123',expectedVersion:0,expectedHash:null,reason:'Synthetic exact rule',target,signature:l.signature,key:core.reconciliationRuleKey(l.signature!),effectiveFrom:month,effectiveTo:null,active:true};
 const p=probe();assert.equal((await p.service.mutateReconciliation(input,3)).version,1);assert.equal(p.history[0].kind,'rule');assert.equal((await p.service.getReconciliation({provider:'CLOUD_101',month},3)).lines[0].assignment.origin,'rule');
 const ambiguous=probe({invoices:[invoice,{...invoice,id:'SYN2'}]});await assert.rejects(()=>ambiguous.service.mutateReconciliation(input,3),/SIGNATURE_AMBIGUOUS/);assert.equal(ambiguous.writes.length,0);
});
test('shared candidate, source, ACL, staging, read-only and schema guards fail before any simulated insertion',async()=>{
 for(const patch of [{actorDenied:true},{wrongDb:true},{tableMissing:true},{missingContract:'KB'},{missingContract:'KA2'},{env:{VERCEL_ENV:'production'}},{env:{FINANCE_DEPLOYMENT_READ_ONLY:'1'}}]){
  const p=probe(patch);await assert.rejects(()=>p.service.mutateReconciliation(assignment(),3));assert.equal(p.writes.length,0);
  if(patch.env)assert.equal(p.statements.length,0);
 }
 const p=probe();await assert.rejects(()=>p.service.mutateReconciliation({...assignment(),sourceHash:'0'.repeat(64)},3),/SOURCE_CONFLICT/);assert.equal(p.writes.length,0);
});
