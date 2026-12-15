import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as detailTransport from '../lib/rentabilidad/detail-cache';
import * as rentabilidadTypes from '../lib/rentabilidad/types';
import type { DerivedPublicationStatus } from '../lib/rentabilidad/derived-publication-status';
import { BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import { sourceHash } from '../lib/rentabilidad/types';
import { DETAIL_CACHE_PACKAGE, assertDetailCacheContext, assertPublicDetailReport, detailCacheReport,
  detailCacheScope, projectPublicDetailReport, sealDetailReport, validateDetailCacheRow, validatePreparedDetailCacheYear } from '../lib/rentabilidad/detail-cache';
const root=path.resolve(__dirname,'..'),native=createRequire(path.join(root,'package.json'));
const h={revision:'12',id:'00000000-0000-4000-8000-000000000001',version:2,hash:'a'.repeat(64)};
const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false};
const env={DATABASE_URL:'postgresql://io_staging_finanzas@yamANOTE.proxy.rlwy.net:34880/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',AREA4_OWNER_USER_ID:'3'};
const fixture=(period='2026-11',mode='real')=>({period,mode,generatedAt:'2026-12-06T14:00:00.000Z',snapshot:{id:h.id,month:period,kind:'PROYECCION',version:h.version,sourceHash:h.hash,createdAt:'2026-12-01T00:00:00.000Z'},snapshots:[],
  summary:{month:{income:12.34,cost:null,margin:null,pending:true},ytd:{income:-5.45,marginPct:-0.7}},products:[{product:'Zoom',income:12.34,cost:null,sources:[{amount:-1.234567,source:'invoice:1'}]}],
  clients:[{clientCode:'C1',income:-5.45,contracts:[{contractCode:'A',income:1.00000000003,cost:0}]}],contracts:[{contractCode:'A'}],
  monthly:[{month:period,products:[{product:'Zoom',income:12.34,cost:null,sources:[{duplicate:'SOURCE'}]}]}],notices:['Pending is not zero'],runs:[{newStatus:true}]});
const seal=(raw:any=fixture(),environment:'STAGING'|'PRODUCTION'='STAGING')=>sealDetailReport(raw,{environment,period:raw.period,mode:raw.mode,head:h,sourcePin:'b'.repeat(64),preparedAt:'2026-12-06T14:00:00.000Z'});
function loader(mocks:Record<string,any>={},environment:any=env) {
 const cache=new Map<string,any>();
 const entrypoints=new Set(['lib/rentabilidad/detail-cache-store.ts','app/api/admin/rentabilidad/_shared.ts']);
 function load(file:string):any {assert.ok(entrypoints.has(file),`UNEXPECTED_ENTRYPOINT:${file}`);const abs=path.resolve(root,file);if(cache.has(abs))return cache.get(abs).exports;
  const module={exports:{} as any};cache.set(abs,module);
  const code=ts.transpileModule(fs.readFileSync(abs,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2017,esModuleInterop:true}}).outputText;
  vm.runInNewContext(code,{module,exports:module.exports,require(name:string){if(Object.prototype.hasOwnProperty.call(mocks,name))return mocks[name];
   assert.equal(name,'zod',`UNEXPECTED_IMPORT:${file}:${name}`);
   return native(name);},Buffer,URL,structuredClone,process:{env:environment},console});return module.exports;
 }return load;
}
const modules=()=>({'./bloques-reader':{businessBlocksStageConfigured:(e:any)=>e.FINANCE_STAGING_SANDBOX==='1'&&e.VERCEL_ENV==='preview'&&e.VERCEL_GIT_COMMIT_REF==='staging'&&e.IO_PRODUCTION_READ_ONLY!=='1'&&new URL(e.DATABASE_URL).pathname==='/io_staging_finanzas',assertBusinessBlocksSelect:(s:string)=>assert.match(s,/^SELECT/),readBusinessBlocksSource:async()=>({})},
 './bloques':{BUSINESS_BLOCKS_ENGINE},'./detail-cache':detailTransport,
 './types':{...rentabilidadTypes,sourceHash:(v:unknown)=>sourceHash(JSON.parse(JSON.stringify(v)))},
 './detail-cache-stage':{GET_DEPENDENCIES:['source_a'],FAST_HEAD_SQL:'SELECT detail_head LIMIT 1'},'./fast-summary':{GET_GRAPH:'graph',PRODUCTION_GET_GRAPH:'prodgraph',memoizeSnapshotQueries:(q:any)=>q}});
test('full transport preserves exact numbers, nulls, signs and cost sources; compaction only removes duplicates',()=>{
 const f=fixture(),r=seal(f);assert.deepEqual(r.report.summary,f.summary);assert.deepEqual(r.report.products,f.products);assert.deepEqual(r.report.clients,f.clients);
 assert.equal(r.report.monthly[0].products[0].sources,undefined);assert.equal(r.report.contracts,undefined);assert.equal(r.report.runs,undefined);
 assert.equal(r.reportHash,sourceHash(r.report));assert.equal(r.parityHash,r.reportHash);
 const decoded=validateDetailCacheRow(JSON.parse(JSON.stringify(r)));assert.deepEqual(decoded,r);assert.deepEqual(f.contracts,[{contractCode:'A'}]);
});
test('private rows disappear as whole objects; no anonymous individual salaries, configs, assignments or sessions persist',()=>{
 const f:any=fixture();f.currentConfig={people:[{employeeId:'secret',monthlyCostCents:'99999'}]};
 f.clients[0].personalRows=[{employeeId:'secret',label:'Private person',amount:9999}];f.clients[0].assignmentIds=['secret'];
 f.products[0].sources.push({source:'aggregate',amount:2,rawOcr:'PRIVATE OCR'});
 f.imputaciones={totals:{poolCents:'1234'},people:[{employeeId:'secret',monthlyCostCents:'99999'}]};
 const r=seal(f),s=JSON.stringify(r);assert.doesNotMatch(s,/secret|PRIVATE OCR|Private person|monthlyCostCents|assignmentIds|employeeId|currentConfig/);
 assert.equal((r.report.imputaciones as any).totals.poolCents,'1234');assert.deepEqual((r.report.clients as any)[0].personalRows,[]);
 for(const k of ['employeeId','people','monthlyCostCents','salary','currentConfig','__proto__','apiKey','iban']) {
  const b=JSON.parse(`{"${k}":"PRIVATE"}`);assert.throws(()=>assertPublicDetailReport({references:[b]}));
 }
});
test('caller mutation cannot poison sealed transport, public source or next hit',()=>{
 const f=fixture(),r=seal(f),a=detailCacheReport(r);a.summary.month.income=999;assert.equal(detailCacheReport(r).summary.month.income,12.34);assert.equal(f.summary.month.income,12.34);
});
test('stale source head, mode, scope, conversion, schema, engine and serialized tampering fail closed',()=>{
 const r=seal();for(const patch of [{seal:'f'.repeat(64)},{reportHash:'f'.repeat(64)},{conversion:'old'},{schema:'old'},{engine:'old'},{mode:'contratado'},{scope:detailCacheScope('PRODUCTION')},{report:{...r.report,currentConfig:{}}}])assert.throws(()=>validateDetailCacheRow({...r,...patch}));
 for(const patch of [{mode:'contratado'},{period:'2026-12'},{environment:'PRODUCTION'},{head:{...h,revision:'13'}},{head:{...h,hash:'f'.repeat(64)}}])assert.throws(()=>assertDetailCacheContext(r,{environment:'STAGING',mode:'real',period:'2026-11',head:h,...patch} as any));
});
test('annual package strict coverage, serialization, all-or-nothing revision and mode separation',()=>{
 const rows=Array.from({length:12},(_,i)=>seal(fixture(`2026-${String(i+1).padStart(2,'0')}`)));
 const body={schema:DETAIL_CACHE_PACKAGE,environment:'STAGING',year:'2026',mode:'real',revision:'12',sourcePin:'b'.repeat(64),pins:{source:'c'.repeat(64)},rows};
 const p={...body,seal:sourceHash(body)};assert.equal(validatePreparedDetailCacheYear(p).rows.length,12);
 for(const patch of [{rows:rows.slice(1)},{rows:rows.slice().reverse()},{revision:'13'},{mode:'contratado'}]){const b={...body,...patch};assert.throws(()=>validatePreparedDetailCacheYear({...b,seal:sourceHash(b)}));}
 assert.notEqual(seal(fixture('2026-11','contratado')).reportHash,seal().reportHash);
});
test('native publisher exact owner/environment/write fences fail BEFORE connecting',async()=>{
 const load=loader(modules()),s=load('lib/rentabilidad/detail-cache-store.ts');
 assert.equal(s.detailCacheEnvironment(env),'STAGING');
 for(const e of [{...env,RENTABILIDAD_ENABLED:'0'},{...env,DATABASE_URL:'postgresql://x@localhost/railway'},{...env,VERCEL_ENV:'production'}])assert.equal(s.detailCacheEnvironment(e),null);
 for(const p of [{...principal,actorId:4},{...principal,principalId:4},{...principal,isImpersonating:true},{...principal,globalReadOnly:true}])assert.throws(()=>s.assertDetailCacheWrite('STAGING',p,env));
 for(const e of [{...env,FINANCE_DEPLOYMENT_READ_ONLY:'1'},{...env,IO_PRODUCTION_READ_ONLY:'1'},{...env,AREA4_OWNER_USER_ID:'4'}])assert.throws(()=>s.assertDetailCacheWrite('STAGING',principal,e));
 s.assertDetailCacheWrite('STAGING',principal,env);
 const prod={...env,DATABASE_URL:'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',FINANCE_STAGING_SANDBOX:'0',VERCEL_ENV:'production',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1'};
 assert.equal(s.detailCacheEnvironment(prod),'PRODUCTION');s.assertDetailCacheWrite('PRODUCTION',principal,prod);
 assert.throws(()=>s.assertDetailCacheWrite('PRODUCTION',principal,{...prod,RENTABILIDAD_PRODUCTION_READ_ONLY:'0'}));
});
test('durable HIT reads identity/install/head/ONE JSON only; MISS never builds or writes; corrupt payload fails',async()=>{
 let row:any=seal(),dirty=false;const statements:string[]=[];
 const tx={$executeRawUnsafe:async(s:string)=>{statements.push(s);assert.equal(s,'SET TRANSACTION READ ONLY');return 0;},$queryRawUnsafe:async(s:string)=>{
  statements.push(s);if(s.includes('current_database()'))return [{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'on',isolation:'repeatable read',replication:'origin'}];
  if(s.includes('count(t.oid)'))return [{count:1}];if(s.includes('to_regclass'))return [{installed:true}];
  if(s.includes('detail_head'))return [{...h,revision:dirty?'13':'12'}];if(s.includes('SELECT payload,report_hash'))return dirty?[]:[{payload:JSON.parse(JSON.stringify(row)),hash:row.reportHash,pin:row.sourcePin}];
  throw Error('UNEXPECTED_SQL');}};
const load=loader({...modules(),'../prisma':{prisma:{$transaction:async(fn:any)=>fn(tx)}}}),s=load('lib/rentabilidad/detail-cache-store.ts');
 const first=await s.readDetailCache('2026-11');assert.equal(first.hit,true);assert.equal(first.parityHash,row.reportHash);first.report.summary.month.income=999;
 assert.equal((await s.readDetailCache('2026-11')).report.summary.month.income,12.34);
 assert.equal(statements.filter(s=>s.includes('SELECT payload,report_hash')).length,2);assert.ok(statements.every(s=>!(/INSERT|DELETE|UPDATE|row_to_json/.test(s))));
 dirty=true;assert.equal(await s.readDetailCache('2026-11'),null);dirty=false;row={...row,reportHash:'f'.repeat(64)};await assert.rejects(()=>s.readDetailCache('2026-11'));
});
test('viewReport authenticates EVERY HIT before cache, preserved no-store headers and private fallback',async()=>{
 let allowed=true,missing=false,corrupt=false,calls=0,legacy=0,authCalls=0,detailCalls=0,liveCalls=0,redCalls=0;
 let environment:'STAGING'|'PRODUCTION'|null='STAGING',authReadOnly=false,liveReadOnly=false;
 const events:string[]=[],payload=seal().report,payloadHash=sourceHash(payload);
 const publicationStatus:DerivedPublicationStatus={servedRevision:'12',currentRevision:'13',sourceHash:'c'.repeat(64),pending:true,phase:'CURRENT_NATIVE_BASE_PENDING'};
 const mocks:Record<string,unknown>={...modules(),
  'next/server':{NextResponse:{json:(d:unknown)=>d}},'@/lib/rentabilidad/types':rentabilidadTypes,'@/lib/rentabilidad/detail-cache':detailTransport,
  '@/lib/rentabilidad/report':{checkedMonth:(m?:string)=>m??'2026-11',getRentabilidadReport:async(period:string,mode:string)=>{assert.equal(period,'2025-11');assert.equal(mode,'real');legacy++;events.push('legacy');return fixture(period,mode);}},
  '@/lib/rentabilidad/detail-cache-store':{detailCacheEnvironment:()=>environment,readDetailCache:async(period:string,mode:string)=>{assert.equal(environment,null,'NO_DETAIL_FALLBACK_FOR_DURABLE');assert.equal(period,'2025-11');assert.equal(mode,'real');detailCalls++;events.push('detail');return null;}},
  '@/lib/rentabilidad/durable-runtime-read':{readDurableRuntimePresentation:async(period:string,kind:string)=>{assert.equal(period,'2026-11');assert.equal(kind,'report');assert.equal(events[events.length-1],'acl');calls++;events.push('durable');if(corrupt)throw Error('DURABLE_CORRUPT_FIXTURE');return missing?null:{payload,publicationStatus};}},
  '@/lib/rentabilidad/runtime-presentation-production':{productionRuntimePresentationConfigured:()=>false,readProductionRuntimePresentation:async()=>{throw Error('UNEXPECTED_PRODUCTION_RUNTIME');}},
  '@/lib/rentabilidad/runtime-presentation-store':{readRuntimePresentation:async()=>{throw Error('UNEXPECTED_STAGING_FALLBACK');}},
  '@/lib/rentabilidad/reconciliation-report':{readReconciliationReport:async()=>{throw Error('UNEXPECTED_RECONCILIATION_PROJECTOR');}},
  '@/lib/rentabilidad/red-cost-presentation-reader':{readRedCostPresentation:async(r:unknown)=>{assert.equal(environment,null,'NO_PROJECTOR_FOR_DURABLE');redCalls++;events.push('red');return r;}},
  '@/lib/rentabilidad/annual-services-store':{readAnnualServicesRuntime:async()=>{throw Error('UNEXPECTED_ANNUAL_PROJECTOR');}},
  '@/lib/rentabilidad/status':{rentabilidadAutomationStatus:()=>({})},'@/lib/rentabilidad/detail-cache-live':{readDetailLivePresentation:async()=>{liveCalls++;events.push('live');return {runs:[],readOnly:liveReadOnly};},publicDetailLivePresentation:(v:unknown)=>v},
  '@/lib/rentabilidad/auth':{requireRentabilidadAdmin:async()=>{authCalls++;events.push('acl');return allowed?{userId:3,readOnly:authReadOnly}:{error:{status:403}};}}};
 const s=loader(mocks)('app/api/admin/rentabilidad/_shared.ts');
 for(const selected of ['STAGING','PRODUCTION'] as const) {
  environment=selected;calls=0;authCalls=0;liveCalls=0;events.length=0;
  for(let hit=0;hit<2;hit++) {
   const result=await s.viewReport('2026-11');assert.deepEqual(result.summary,payload.summary);assert.deepEqual(result.products,payload.products);
   assert.deepEqual(result.publicationStatus,publicationStatus);assert.equal(result.readOnly,selected==='PRODUCTION');assert.deepEqual(result.runs,[]);
  }
  assert.equal(authCalls,2);assert.equal(calls,2);assert.equal(legacy,0);assert.equal(detailCalls,0);assert.equal(redCalls,0);assert.equal(liveCalls,2);
  assert.deepEqual(events,['acl','durable','live','acl','durable','live']);
  allowed=false;await assert.rejects(()=>s.viewReport('2026-11'),{code:'RENTABILIDAD_ACCESS_REQUIRED',status:403});assert.equal(calls,2);assert.equal(liveCalls,2);assert.equal(authCalls,3);allowed=true;
  missing=true;events.length=0;await assert.rejects(()=>s.viewReport('2026-11'),{code:'RUNTIME_PRESENTATION_MISSING',status:503});assert.equal(calls,3);assert.equal(liveCalls,2);assert.deepEqual(events,['acl','durable']);missing=false;
  corrupt=true;events.length=0;await assert.rejects(()=>s.viewReport('2026-11'),/DURABLE_CORRUPT_FIXTURE/);assert.equal(calls,4);assert.equal(liveCalls,2);assert.deepEqual(events,['acl','durable']);corrupt=false;
  assert.equal(legacy,0);assert.equal(detailCalls,0);assert.equal(redCalls,0);assert.equal(sourceHash(payload),payloadHash);assert.equal(payload.publicationStatus,undefined);assert.equal(payload.readOnly,undefined);
 }
 environment='STAGING';authReadOnly=true;assert.equal((await s.viewReport('2026-11')).readOnly,true);authReadOnly=false;
 liveReadOnly=true;assert.equal((await s.viewReport('2026-11')).readOnly,true);liveReadOnly=false;
 environment=null;events.length=0;const fallback=await s.viewReport('2025-11');assert.equal(fallback.period,'2025-11');assert.deepEqual(fallback.summary,fixture('2025-11').summary);
 assert.equal(legacy,1);assert.equal(detailCalls,1);assert.equal(redCalls,1);assert.deepEqual(events,['acl','detail','legacy','red']);assert.equal(fallback.publicationStatus,undefined);
 assert.match(s.headers['Cache-Control'],/private, no-store/);assert.equal(s.headers['X-Content-Type-Options'],'nosniff');assert.equal(sourceHash(payload),payloadHash);
});
test('DDL never extends fast cache/schema or historical source graph; append-only and source CAS precede inserts',()=>{
 const sql=fs.readFileSync(path.join(root,'prisma/migrations/20261206_160000_area3_rentabilidad_detail_cache/migration.sql'),'utf8');
 assert.doesNotMatch(sql,/ALTER TABLE public\.(?:facturas|rentabilidad_production_fast_summaries)|CREATE OR REPLACE|DISABLE TRIGGER|SECURITY DEFINER|UPDATE public\.|DELETE FROM|TRUNCATE public\./);
 assert.match(sql,/ENABLE ALWAYS TRIGGER rentabilidad_detail_immutable/);assert.match(sql,/ENABLE ALWAYS TRIGGER rentabilidad_detail_insert_guard/);assert.match(sql,/rev IS DISTINCT FROM NEW.revision/);assert.match(sql,/actor_id integer NOT NULL CHECK\(actor_id=3\)/);
 const store=fs.readFileSync(path.join(root,'lib/rentabilidad/detail-cache-store.ts'),'utf8');const pub=store.slice(store.indexOf('export async function publishDetailCacheYear'));
 assert.ok(pub.indexOf('DETAIL_CACHE_SOURCE_CHANGED')<pub.indexOf('INSERT INTO'));assert.match(pub,/pg_advisory_xact_lock/);assert.match(pub,/ReadCommitted/);assert.doesNotMatch(store,/new PrismaClient|globalThis|process\.env\.[A-Z_]+\s*=/);
});
test('REAL full report corpus: exact accepted public serialization, no fabricated fixture parity',()=>{
 assert.ok(process.env.RENTABILIDAD_DETAIL_CACHE_CORPUS?.startsWith('/'),'EXPLICIT_PRIVATE_CORPUS_REQUIRED');
 const raw=JSON.parse(fs.readFileSync(process.env.RENTABILIDAD_DETAIL_CACHE_CORPUS!,'utf8')),reports=Array.isArray(raw)?raw:raw.reports;
 assert.ok(Array.isArray(reports)&&reports.length>=12,'Real twelve-full-report corpus required');
 for(const report of reports){const r=seal(report);assert.deepEqual(detailCacheReport(r),projectPublicDetailReport(report));}
 console.log('REAL_DETAIL_CACHE_CORPUS_VERIFIED',reports.length);
});
