import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Reader from '../lib/rentabilidad/bloques-reader';
import * as Blocks from '../lib/rentabilidad/bloques';
import * as Types from '../lib/rentabilidad/types';
import * as Projection from '../lib/rentabilidad/fast-summary-projection';
import {FAST_PRODUCTION_DEPENDENCIES,FAST_PRODUCTION_PIN_SCHEMA,productionFastSourcePin,fastSummaryProductionConfigured,assertFastSummaryProduction,validatePreparedProductionFastSummary} from '../lib/rentabilidad/fast-summary-production';
const root=path.resolve(__dirname,'..'),native=createRequire(path.join(root,'package.json'));
const pub={id:'00000000-0000-4000-8000-000000000001',version:4,manifestHash:'a'.repeat(64),payloadHash:'b'.repeat(64)};
const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const;
const env={DATABASE_URL:'postgresql://postgres:dummy@yamanote.proxy.rlwy.net:34880/railway',VERCEL_ENV:'production',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',AREA4_OWNER_USER_ID:'3',FINANCE_DEPLOYMENT_READ_ONLY:'0',IO_PRODUCTION_READ_ONLY:'0',FINANCE_STAGING_SANDBOX:'0'};
const canonical=(v:any)=>JSON.parse(JSON.stringify(v));
function fixture(period='2026-11') {return Blocks.buildBusinessBlocks({report:{period,mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[]}))},incomeBasis:'INVOICE_LEDGER_PROVISIONAL',sales:[],purchases:[],links:[],contractsByMonth:{},draxtonIds:[],source:{environment:'PRODUCTION',database:'railway',readOnly:true,bookCount:0,bookDateMax:null,relationshipCount:0}});}
function row(period='2026-11'){return Fast.prepareProductionFastSummary(fixture(period),{id:pub.id,version:pub.version,sourceHash:pub.manifestHash},'7','2026-12-05T14:00:00.000Z');}
function installations(rows='0',fingerprint='d41d8cd98f00b204e9800998ecf8427e'){return {rows,fingerprint};}
function pins(aggregate=installations(),historicalSourcePin='c'.repeat(64)){
 const installationsSourceHash=Types.sourceHash({table:'rentabilidad_instalaciones_versiones',rows:Number(aggregate.rows),fingerprint:aggregate.fingerprint});
 return {historicalSourcePin,installationsSourceHash,sourcePin:productionFastSourcePin(historicalSourcePin,installationsSourceHash)};
}
function prepared(){const body={schema:'io-production-fast-summary-prepared-installations-v2',revision:'7',head:pub,...pins(),rows:Array.from({length:12},(_,i)=>row(`2026-${String(i+1).padStart(2,'0')}`))};return {...body,seal:Types.sourceHash(body)} as any;}
function loader(mocks:Record<string,any>={}){const cache=new Map();return function load(file:string):any{const abs=path.resolve(root,file);if(cache.has(abs))return cache.get(abs).exports;const module={exports:{} as any};cache.set(abs,module);const code=ts.transpileModule(fs.readFileSync(abs,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;vm.runInNewContext(code,{module,exports:module.exports,process,console,JSON,URL,URLSearchParams,setTimeout,clearTimeout,fetch(){throw Error('OFFLINE_NO_HTTP');},require(name:string){if(name in mocks)return mocks[name];if(name==='react')return React;if(name==='react/jsx-runtime')return jsx;if(name==='next/dynamic')return {__esModule:true,default:()=>()=>null};if(name==='./fonts')return {ioFontClasses:''};if(name.endsWith('.css'))return {};const f=name.startsWith('@/')?path.join(root,name.slice(2)):name.startsWith('.')?path.resolve(path.dirname(abs),name):null;if(f){const t=[f,f+'.ts',f+'.tsx'].find(x=>fs.existsSync(x)&&fs.statSync(x).isFile());assert.ok(t,name);return load(t!);}return native(name);}});return module.exports;};}
async function runtime(op:()=>Promise<void>){const saved={...process.env};Object.assign(process.env,env);try{await op();}finally{for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}}
function store(tx:any,extra:Record<string,any>={}){return loader({'./fast-summary':{...Fast,prepareProductionFastSummary:(b:any,s:any,r:any,a:any)=>Fast.prepareProductionFastSummary(canonical(b),canonical(s),r,a)},'./bloques-reader':Reader,'./bloques':Blocks,'./types':{...Types,sourceHash:(v:any)=>Types.sourceHash(canonical(v))},'../prisma':{prisma:{$transaction:async(op:any,opts:any)=>{assert.ok(['RepeatableRead','ReadCommitted'].includes(opts.isolationLevel));return op(tx);}}},...extra})('lib/rentabilidad/fast-summary-production.ts');}
function harness(readOnly=true){
 const state={payload:row(),revision:'7',installed:true,coverage:20,owner:true,ownerActive:true,ownerRole:'SUPER_ADMIN',badIdentity:false,usr:'postgres',actualReadOnly:readOnly,isolation:readOnly?'repeatable read':'read committed',replication:'origin',pin:'c'.repeat(64),aggregate:installations(),currentHead:{...pub}};
 const events:string[]=[],stored=new Map<string,any>();const tx={
  $queryRawUnsafe:async(sql:string,...args:any[])=>{events.push(sql);
   if(sql.includes('current_database'))return [{db:state.badIdentity?'io_staging_finanzas':'railway',usr:state.usr,ro:state.actualReadOnly?'on':'off',isolation:state.isolation,replication:state.replication}];
   if(sql.includes('to_regclass')){assert.ok(sql.includes("to_regclass('public.rentabilidad_instalaciones_versiones')"));return [{installed:state.installed}];}
   if(sql.includes('pg_trigger')){assert.deepEqual(canonical(args[0]),[...FAST_PRODUCTION_DEPENDENCIES]);assert.equal(args[0].length,20);return [{count:state.coverage}];}
   if(sql.includes('usuarios_admin')){assert.match(sql,/activo=true AND rol::text='SUPER_ADMIN' LIMIT 1/);assert.equal(args[0],3);if(!readOnly)assert.match(sql,/FOR SHARE$/);return state.owner&&state.ownerActive&&state.ownerRole==='SUPER_ADMIN'?[{id:3}]:[];}
   if(sql.includes('pg_advisory_xact_lock'))return [{locked:''}];
   if(sql.includes('CROSS JOIN LATERAL'))return [{revision:state.revision,id:state.currentHead.id,version:state.currentHead.version,hash:state.currentHead.manifestHash}];
   if(sql.includes('FROM public.rentabilidad_instalaciones_versiones')){
    assert.match(sql,/SELECT count\(\*\)::text AS rows/);assert.match(sql,/md5\(coalesce\(string_agg/);
    assert.match(sql,/SELECT id,stable_key,version,source_hash,payload,actor_id,created_at/);
    assert.match(sql,/ORDER BY s\.row_text COLLATE "C"/);assert.match(sql,/LIMIT 1/);assert.doesNotMatch(sql,/WHERE|kind=/);return [state.aggregate];
   }
   if(sql.includes('FROM rentabilidad_production_fast_summaries'))return readOnly?(state.revision==='7'?[{payload:state.payload,hash:state.payload.projectionHash}]:[]):[stored.get(args[2])];
   throw Error('UNREVIEWED_QUERY');},
  $executeRawUnsafe:async(sql:string,...args:any[])=>{events.push(sql);if(sql==='SET TRANSACTION READ ONLY')return 0;assert.match(sql,/^INSERT INTO rentabilidad_production_fast_summaries/);assert.ok(events.some(s=>s.includes('pg_advisory_xact_lock')));assert.ok(events.some(s=>s.includes('FROM public.rentabilidad_instalaciones_versiones')));stored.set(args[2],{payload:JSON.parse(args[11]),hash:args[10],pin:args[7],payloadHash:args[6]});return 1;}};
 return {tx,events,stored,set:(patch:Partial<typeof state>)=>Object.assign(state,patch),publication:{readBlocksPublicationHead:async()=>({head:state.currentHead,payload:{}}),readBlocksSourcePin:async()=>{events.push('historical-pin18');return state.pin;}}};
}
test('exact runtime DSN environment; locks never broaden native writers',()=>{assert.equal(fastSummaryProductionConfigured(env),true);for(const patch of [{VERCEL_ENV:'preview'},{FINANCE_STAGING_SANDBOX:'1'},{RENTABILIDAD_ENABLED:'0'},{RENTABILIDAD_PRODUCTION_READ_ONLY:'0'},{DATABASE_URL:env.DATABASE_URL.replace('/railway','/io_staging_finanzas')},{DATABASE_URL:env.DATABASE_URL.replace('34880','5432')},{DATABASE_URL:env.DATABASE_URL.replace('yamanote.proxy.rlwy.net','evil.invalid')},{DATABASE_URL:env.DATABASE_URL.replace('postgres:dummy','io_staging_finanzas:dummy')}])assert.equal(fastSummaryProductionConfigured({...env,...patch}),false,JSON.stringify(patch));for(const patch of [{FINANCE_EXTERNAL_ACTIONS_DISABLED:'0'},{AREA4_OWNER_USER_ID:'4'},{FINANCE_DEPLOYMENT_READ_ONLY:'1'},{IO_PRODUCTION_READ_ONLY:'1'}])assert.throws(()=>assertFastSummaryProduction(true,{...env,...patch}));});
test('public DTO copies all numeric/null/boolean primitives and closed labels exactly; no material/PII',()=>{const b=fixture(),r=row(),p=Projection.projectPublicSummary(b,true);assert.deepEqual(r.selected,p.selected);assert.deepEqual(r.ytd,p.ytd);assert.equal(r.selectedMaterial,null);assert.equal(r.ytdMaterial,null);for(const [i,v]of b.selected.blocks.entries()){assert.equal(r.selected.blocks[i].costLabel,v.costLabel);assert.equal(r.selected.blocks[i].label,v.label);}assert.notEqual(r.scope,Fast.FAST_SCOPE);for(const patch of [{scope:Fast.FAST_SCOPE},{selectedMaterial:{}},{privatePeople:[]},{selected:{...r.selected,documents:[]}}])assert.throws(()=>Fast.validateFastSummary({...r,...patch}));});
test('prepared v2 seal rejects crossscope/head/corrupt/missing months and binds pin18 plus installations',()=>{
 const p=prepared();assert.equal(validatePreparedProductionFastSummary(p).rows.length,12);
 assert.equal(p.sourcePin,Types.sourceHash({schema:FAST_PRODUCTION_PIN_SCHEMA,engine:Blocks.BUSINESS_BLOCKS_ENGINE,historicalSourcePin:p.historicalSourcePin,installationsSourceHash:p.installationsSourceHash}));
 for(const patch of [{seal:'e'.repeat(64)},{head:{...pub,version:5}},{rows:p.rows.slice(1)},{rows:[{...p.rows[0],snapshot:{...p.rows[0].snapshot,id:'00000000-0000-4000-8000-000000000099'}},...p.rows.slice(1)]}])assert.throws(()=>validatePreparedProductionFastSummary({...p,...patch}));
 for(const patch of [{schema:'io-production-fast-summary-prepared-v1'},{historicalSourcePin:'e'.repeat(64)},{installationsSourceHash:'e'.repeat(64)},{sourcePin:p.historicalSourcePin}]){const {seal,...body}={...p,...patch};assert.throws(()=>validatePreparedProductionFastSummary({...body,seal:Types.sourceHash(body)}));}
});
test('reader checks installation on EVERY GET; 20 ALWAYS tgtype62; no pin18/snapshot payload on hit; misses fallback',async()=>runtime(async()=>{
 const h=harness(),s=store(h.tx);assert.deepEqual(canonical(await s.readProductionFastSummary('2026-11')),row());assert.deepEqual(canonical(await s.readProductionFastSummary('2026-11')),row());assert.equal(h.events.filter(x=>x.includes('pg_trigger')).length,2);assert.ok(h.events.some(x=>x.includes("t.tgenabled='A' AND t.tgtype=62")&&x.includes('t.tgqual IS NULL')&&x.includes('t.tgnargs=0')));assert.ok(!h.events.some(x=>/row_to_json|historical-pin18|SELECT payload FROM rentabilidad_snapshots|FROM facturas\b/.test(x)));
 h.set({revision:'8'});assert.equal(await s.readProductionFastSummary('2026-11'),null);h.set({revision:'7',installed:false});assert.equal(await s.readProductionFastSummary('2026-11'),null);h.set({installed:true});for(const coverage of [18,19,21]){h.set({coverage});assert.equal(await s.readProductionFastSummary('2026-11'),null);}
 h.set({coverage:20,payload:{...row(),scope:Fast.FAST_SCOPE}});await assert.rejects(()=>s.readProductionFastSummary('2026-11'));h.set({payload:row()});
 for(const patch of [{badIdentity:true},{usr:'reader'},{actualReadOnly:false},{isolation:'read committed'},{replication:'replica'}]){const bad=harness();bad.set(patch);await assert.rejects(()=>store(bad.tx).readProductionFastSummary('2026-11'),/IDENTITY_REQUIRED/);}
}));
test('publisher only cache INSERT under barrier/CAS pin18 + installations + publication; dirty source/triggers/owner rejected',async()=>runtime(async()=>{
 const cases:[any,RegExp][]=[[{},/./],[{revision:'8'},/SOURCE_CHANGED/],[{pin:'d'.repeat(64)},/SOURCE_CHANGED/],[{aggregate:installations('1','d'.repeat(32))},/SOURCE_CHANGED/],[{aggregate:installations('0','e'.repeat(32))},/SOURCE_CHANGED/],[{currentHead:{...pub,version:5}},/SOURCE_CHANGED/],[{currentHead:{...pub,payloadHash:'d'.repeat(64)}},/SOURCE_CHANGED/],[{coverage:18},/INSTALLATION_REQUIRED/],[{coverage:19},/INSTALLATION_REQUIRED/],[{owner:false},/OWNER_REQUIRED/],[{ownerActive:false},/OWNER_REQUIRED/],[{ownerRole:'ADMIN'},/OWNER_REQUIRED/],[{actualReadOnly:true},/IDENTITY_REQUIRED/]];
 for(const [patch,error] of cases){const h=harness(false);h.set(patch);const s=store(h.tx,{'./production-blocks-publication':h.publication});if(!Object.keys(patch).length){const out=await s.publishProductionFastSummaryYear(prepared(),principal);assert.equal(out.ready,true);assert.equal(h.stored.size,12);for(const value of h.stored.values())assert.equal(value.pin,pins().sourcePin);assert.ok(h.events.indexOf('historical-pin18')>h.events.findIndex(e=>e.includes('pg_advisory_xact_lock')));}else{await assert.rejects(()=>s.publishProductionFastSummaryYear(prepared(),principal),error);assert.equal(h.stored.size,0);}}
 const h=harness(false),s=store(h.tx,{'./production-blocks-publication':h.publication});for(const p of [{...principal,actorId:4},{...principal,principalId:4},{...principal,isImpersonating:true},{...principal,globalReadOnly:true}]){await assert.rejects(()=>s.publishProductionFastSummaryYear(prepared(),p));assert.equal(h.stored.size,0);}
}));
test('Production page: live ACL before durable cache, missing package fails closed; legacy readOnly and contratado unchanged',async()=>{
 let denied=false,hit=true,cacheEnvironment:string|null='PRODUCTION',events:string[]=[],legacyProps:any,fastProps:any;
 const publicationStatus={servedRevision:'7',currentRevision:'8',pending:true};
 const forbidden=()=>{throw Error('UNEXPECTED_PAGE_BRANCH');};
 // Page-boundary fixtures only: never recursively import a native runtime writer or DB reader into another VM realm.
 const Page=loader({
  '@/lib/rentabilidad/types':Types,
  '@/lib/rentabilidad/auth':{requireRentabilidadPage:async()=>{events.push('acl');if(denied)throw Error('DENIED');return {userId:3,readOnly:false};}},
  '@/lib/rentabilidad/runtime-presentation-production':{productionRuntimePresentationConfigured:()=>false,readProductionRuntimePresentation:forbidden},
  '@/lib/rentabilidad/detail-cache-store':{detailCacheEnvironment:()=>cacheEnvironment,readDetailCache:forbidden},
  '@/lib/rentabilidad/durable-runtime-read':{readDurableRuntimePresentation:async(period:string,kind:string)=>{assert.equal(period,'2026-11');assert.equal(kind,'summary');events.push('durable');return hit?{payload:row(),publicationStatus}:null;}},
  '@/lib/rentabilidad/status':{rentabilidadAutomationStatus:()=>({enabled:false})},
  './PublishedPeriodClient':{__esModule:true,default:forbidden},'./published-period-query':{parsePublishedPeriodQuery:forbidden},'next/navigation':{notFound:forbidden},
  '@/lib/rentabilidad/fast-summary-production':{readProductionFastSummary:async(period:string)=>{assert.equal(period,'2026-11');assert.equal(cacheEnvironment,null);events.push('head');return hit?row():null;}},
  '@/lib/rentabilidad/report':{checkedMonth:()=> '2026-11',getRentabilidadReport:async(month:string,mode:string)=>{assert.equal(month,'2026-11');assert.ok(['real','contratado'].includes(mode));events.push('legacy');return {period:'2026-11',readOnly:true};}},
  './FastSummaryClient':{__esModule:true,default:(p:any)=>{fastProps=p;assert.equal(p.readOnly,true);assert.deepEqual(p.initialSummary,row());return <div>FAST</div>;}},
  './RentabilidadClient':{__esModule:true,default:(p:any)=>{legacyProps=p;return <div>LEGACY</div>;}}
 })('app/admin/rentabilidad/page.tsx').default;
 const props={searchParams:Promise.resolve({month:'2026-11'})};
 assert.equal(renderToStaticMarkup(await Page(props)),'<div>FAST</div>');assert.deepEqual(events,['acl','durable']);assert.equal(fastProps.publicationStatus,publicationStatus);
 events=[];hit=false;await assert.rejects(()=>Page(props),{code:'RUNTIME_PRESENTATION_MISSING',status:503});assert.deepEqual(events,['acl','durable']);
 cacheEnvironment=null;events=[];hit=true;assert.equal(renderToStaticMarkup(await Page(props)),'<div>FAST</div>');assert.deepEqual(events,['acl','head']);
 events=[];hit=false;assert.equal(renderToStaticMarkup(await Page(props)),'<div>LEGACY</div>');assert.deepEqual(events,['acl','head','legacy']);assert.equal(legacyProps.initialReport.readOnly,true);
 cacheEnvironment='PRODUCTION';events=[];assert.equal(renderToStaticMarkup(await Page({searchParams:Promise.resolve({month:'2026-11',mode:'contratado'})})),'<div>LEGACY</div>');assert.deepEqual(events,['acl','legacy']);
 hit=true;denied=true;for(const environment of ['PRODUCTION',null]){cacheEnvironment=environment;events=[];await assert.rejects(()=>Page(props),/DENIED/);assert.deepEqual(events,['acl']);}
});
test('SSR public client has no recalc/material feature or eager legacy HTTP; costs/status retained',()=>{const Client=loader()('app/admin/rentabilidad/FastSummaryClient.tsx').default;const html=renderToStaticMarkup(<Client initialSummary={row()} readOnly/>);assert.match(html,/Detalles \/ Excel/);assert.doesNotMatch(html,/Recalcular|material \/|Material: detalle diferido/);assert.match(html,/IO telecom/);assert.match(html,/Alertas · cargar/);const source=fs.readFileSync(path.join(root,'app/admin/rentabilidad/FastSummaryClient.tsx'),'utf8');assert.match(source,/readOnly:\s*readOnly\s*\|\|\s*data\.readOnly\s*===\s*true/);});
test('historical migration stays 19; exclusive forward core/cache add installation dependency without relaxing guards',()=>{
 const sql=fs.readFileSync(path.join(root,'prisma/migrations/20261205_164100_area3_rentabilidad_fast_summary_production/migration.sql'),'utf8');
 const core=fs.readFileSync(path.join(root,'prisma/migrations/20261206_113400_area3_instalaciones_versiones/migration.sql'),'utf8');
 const cache=fs.readFileSync(path.join(root,'prisma/migrations/20261206_113401_area3_instalaciones_cache_dependency/migration.sql'),'utf8');
 assert.equal(FAST_PRODUCTION_DEPENDENCIES.length,20);assert.equal(FAST_PRODUCTION_DEPENDENCIES[19],'rentabilidad_instalaciones_versiones');for(const t of FAST_PRODUCTION_DEPENDENCIES.slice(0,19))assert.ok(sql.includes(`'${t}'`));assert.doesNotMatch(sql,/rentabilidad_instalaciones_versiones/);
 assert.match(sql,/ENABLE ALWAYS TRIGGER rentabilidad_production_fast_revision/);assert.match(sql,/BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE/);assert.match(sql,/DEPENDENCY_OWNER_REQUIRED/);assert.doesNotMatch(sql,/io_staging_finanzas|UPDATE public\.|DELETE FROM public\.|SECURITY DEFINER/);
 assert.match(core,/CREATE TABLE public\.rentabilidad_instalaciones_versiones/);assert.match(core,/CREATE TRIGGER rentabilidad_instalaciones_versiones_append_only/);assert.match(core,/INSTALLATION_LIVE_OWNER_REQUIRED/);
 assert.match(cache,/CREATE TRIGGER rentabilidad_production_fast_revision\s+BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE\s+ON public\.rentabilidad_instalaciones_versiones FOR EACH STATEMENT/);assert.match(cache,/ENABLE ALWAYS TRIGGER rentabilidad_production_fast_revision/);assert.match(cache,/coverage<>19/);assert.match(cache,/FAST_SUMMARY_DEPENDENCY_OWNER_REQUIRED/);assert.match(cache,/NOT p\.prosecdef/);assert.match(cache,/INSERT INTO public\.rentabilidad_production_fast_revisions\(graph\)/);assert.doesNotMatch(cache.replace(/--[^\n]*/g,''),/CREATE OR REPLACE|ALTER FUNCTION|ALTER POLICY|UPDATE public\.|DELETE FROM public\.|SECURITY DEFINER/);
 const source=fs.readFileSync(path.join(root,'lib/rentabilidad/fast-summary-production.ts'),'utf8');assert.doesNotMatch(source,/runWithIspSourceWrite|LOCK TABLE|instalaciones-material|new PrismaClient|fetch\(/);
});

test('prepare stays ONE RR/RO transaction; accepted Production reader/public carrier and both pins, all 12 exact DTOs; missing photo aborts',async()=>runtime(async()=>{
 const h=harness(true),base=h.tx.$queryRawUnsafe;let missing=false,readerCalls=0,pinCalls=0,identityProof=false;
 h.tx.$queryRawUnsafe=async(sql:string,...args:any[])=>{
  if(sql.includes('current_database'))identityProof=true;
  if(sql.startsWith('SELECT id,month,kind,version')){assert.equal(identityProof,true);if(missing&&args[0]==='2026-01')return [];return [{id:pub.id,version:1,month:args[0],payload:{period:args[0],mode:'real',monthly:[{month:args[0],products:[]}]}}];}
  return base(sql,...args);
 };
 const publication={head:pub,payload:{batch:{businessBlocksPublicYear:{schema:'accepted-carrier'}},snapshots:[]}};
 const s=store(h.tx,{'./production-blocks-publication':{readBlocksPublicationHead:async()=>publication,readBlocksSourcePin:async()=>{pinCalls++;return 'c'.repeat(64);}},
 './production-blocks-public-year':{validateProductionBlocksPublicYear:(v:any)=>{assert.deepEqual(v,{schema:'accepted-carrier'});return v;}},
 './presentation':{compactReportPresentation:(v:any)=>v},'./report':{applyReportMode:(v:any)=>v},
 './bloques-reader':{...Reader,readBusinessBlocksSource:async(_q:any,report:any,options:any)=>{assert.equal(options.environment,'PRODUCTION');assert.equal(options.publicYear.schema,'accepted-carrier');readerCalls++;return fixture(report.period);}}});
 const p=await s.prepareProductionFastSummaryYear('2026',principal);assert.equal(readerCalls,12);assert.equal(pinCalls,1);assert.equal(p.rows.length,12);assert.equal(p.schema,'io-production-fast-summary-prepared-installations-v2');for(const [key,value]of Object.entries(pins()))assert.equal(p[key],value);assert.equal(h.events.filter(e=>e.includes('FROM public.rentabilidad_instalaciones_versiones')).length,1);
 for(const r of p.rows){assert.deepEqual(canonical(r.selected),Projection.projectPublicSummary(fixture(r.period),true).selected);assert.deepEqual(canonical(r.ytd),Projection.projectPublicSummary(fixture(r.period),true).ytd);}
 assert.equal(h.events.filter(e=>e==='SET TRANSACTION READ ONLY').length,1);assert.equal(h.stored.size,0);missing=true;await assert.rejects(()=>s.prepareProductionFastSummaryYear('2026',principal),/PHOTO_MISSING/);assert.equal(h.stored.size,0);
}));
