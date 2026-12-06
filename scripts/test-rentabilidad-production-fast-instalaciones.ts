import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Blocks from '../lib/rentabilidad/bloques';
import * as Types from '../lib/rentabilidad/types';
import * as Cache from '../lib/rentabilidad/fast-summary-production';

const root=path.resolve(__dirname,'..'), native=createRequire(path.join(root,'package.json'));
const canonical=(v:any)=>JSON.parse(JSON.stringify(v));
const hash=(v:any)=>Types.sourceHash(canonical(v));
const head={id:'00000000-0000-4000-8000-000000000001',version:4,manifestHash:'a'.repeat(64),payloadHash:'b'.repeat(64)};
const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const;
const env={DATABASE_URL:'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway',VERCEL_ENV:'production',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',AREA4_OWNER_USER_ID:'3',FINANCE_DEPLOYMENT_READ_ONLY:'0',IO_PRODUCTION_READ_ONLY:'0',FINANCE_STAGING_SANDBOX:'0'};
function fixture(period='2026-11') {return Blocks.buildBusinessBlocks({report:{period,mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[]}))},incomeBasis:'INVOICE_LEDGER_PROVISIONAL',sales:[],purchases:[],links:[],contractsByMonth:{},draxtonIds:[],source:{environment:'PRODUCTION',database:'railway',readOnly:true,bookCount:0,bookDateMax:null,relationshipCount:0}});}
function row(period='2026-11') {return Fast.prepareProductionFastSummary(fixture(period),{id:head.id,version:head.version,sourceHash:head.manifestHash},'7','2026-12-06T10:34:00.000Z');}
function installations(rows='0',fingerprint='d41d8cd98f00b204e9800998ecf8427e') {return {rows,fingerprint};}
function pins(aggregate=installations(), historicalSourcePin='c'.repeat(64)) {
 const installationsSourceHash=hash({table:'rentabilidad_instalaciones_versiones',rows:Number(aggregate.rows),fingerprint:aggregate.fingerprint});
 return {historicalSourcePin,installationsSourceHash,sourcePin:Cache.productionFastSourcePin(historicalSourcePin,installationsSourceHash)};
}
function prepared() {const body={schema:'io-production-fast-summary-prepared-installations-v2',revision:'7',head,...pins(),rows:Array.from({length:12},(_,i)=>row(`2026-${String(i+1).padStart(2,'0')}`))};return {...body,seal:hash(body)} as any;}
function harness(readOnly=false) {
 const state={revision:'7',installed:true,coverage:20,actor:true,identity:true,historicalPin:'c'.repeat(64),aggregate:installations(),head:{...head},payload:row(),cacheEngine:Blocks.BUSINESS_BLOCKS_ENGINE};
 const events:string[]=[],stored=new Map<string,any>(),sqlArgs:any[]=[];
 const tx={
  $queryRawUnsafe:async(sql:string,...args:any[])=>{
   events.push(sql);sqlArgs.push([sql,args]);
   if(sql.includes('current_database'))return [{db:state.identity?'railway':'other',usr:'postgres',ro:readOnly?'on':'off',isolation:readOnly?'repeatable read':'read committed',replication:'origin'}];
   if(sql.includes('to_regclass'))return [{installed:state.installed}];
   if(sql.includes('pg_trigger')){assert.equal(args[0].length,20);assert.ok(args[0].includes('rentabilidad_instalaciones_versiones'));return [{count:state.coverage}];}
   if(sql.includes('usuarios_admin'))return state.actor?[{id:3}]:[];
   if(sql.includes('pg_advisory_xact_lock'))return [{locked:''}];
   if(sql.includes('CROSS JOIN LATERAL'))return [{revision:state.revision,id:state.head.id,version:state.head.version,hash:state.head.manifestHash}];
   if(sql.includes('row_to_json')){assert.match(sql,/SELECT id,stable_key,version,source_hash,payload,actor_id,created_at/);assert.match(sql,/FROM public\.rentabilidad_instalaciones_versiones/);assert.match(sql,/ORDER BY s\.row_text COLLATE "C"/);assert.match(sql,/LIMIT 1/);assert.doesNotMatch(sql,/WHERE|kind=/);return [state.aggregate];}
   if(sql.includes('FROM rentabilidad_production_fast_summaries'))return readOnly ? (state.cacheEngine===args[6]&&state.revision==='7'?[{payload:state.payload,hash:state.payload.projectionHash}]:[]) : [stored.get(args[2])];
   if(sql.startsWith('SELECT id,month,kind,version'))return [{id:head.id,month:args[0],version:1,payload:{monthly:[{month:args[0],products:[]}]}}];
   throw Error('OFFLINE_UNREVIEWED_QUERY '+sql);
  },
  $executeRawUnsafe:async(sql:string,...args:any[])=>{
   events.push(sql);
   if(sql==='SET TRANSACTION READ ONLY')return 0;
   assert.match(sql,/^INSERT INTO rentabilidad_production_fast_summaries/);
   assert.ok(events.some(x=>x.includes('pg_advisory_xact_lock')));
   assert.ok(events.some(x=>x.includes('row_to_json')));
   stored.set(args[2],{payload:JSON.parse(args[11]),hash:args[10],pin:args[7],payloadHash:args[6]});return 1;
  },
 };
 const publication={readBlocksSourcePin:async()=>{events.push('historical-pin18');return state.historicalPin;},readBlocksPublicationHead:async()=>({head:state.head,payload:{batch:{businessBlocksPublicYear:{schema:'accepted-carrier'}},snapshots:[]}})};
 return {state,events,stored,tx,publication,sqlArgs};
}
function load(h:ReturnType<typeof harness>,extra:Record<string,any>={}) {
 const mocks={'./fast-summary':{...Fast,prepareProductionFastSummary:(b:any,s:any,r:any,a:any)=>Fast.prepareProductionFastSummary(canonical(b),canonical(s),r,a)},'./bloques':Blocks,'./types':{...Types,sourceHash:hash},'./production-blocks-publication':h.publication,'../prisma':{prisma:{$transaction:async(fn:any,opts:any)=>{assert.ok(['RepeatableRead','ReadCommitted'].includes(opts.isolationLevel));return fn(h.tx);}}},...extra};
 const code=ts.transpileModule(fs.readFileSync(path.join(root,'lib/rentabilidad/fast-summary-production.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const module={exports:{} as any};
 vm.runInNewContext(code,{module,exports:module.exports,process:{env},console,JSON,URL,Date,require(name:string){if(name in mocks)return mocks[name as keyof typeof mocks];if(name.startsWith('.'))throw Error('OFFLINE_UNMOCKED_IMPORT '+name);return native(name);},fetch(){throw Error('OFFLINE_NO_NETWORK');}});
 return module.exports as typeof Cache;
}
test('dependency 20 is additive and all 19 historical table names remain exact',()=>{
 assert.equal(Cache.FAST_PRODUCTION_DEPENDENCIES.length,20);
 assert.equal(new Set(Cache.FAST_PRODUCTION_DEPENDENCIES).size,20);
 assert.equal(Cache.FAST_PRODUCTION_DEPENDENCIES[19],'rentabilidad_instalaciones_versiones');
 const old=fs.readFileSync(path.join(root,'prisma/migrations/20261205_164100_area3_rentabilidad_fast_summary_production/migration.sql'),'utf8');
 for(const table of Cache.FAST_PRODUCTION_DEPENDENCIES.slice(0,19))assert.ok(old.includes(`'${table}'`));
 assert.ok(!old.includes('rentabilidad_instalaciones_versiones'));
});
test('cache-only pin combines unmodified pin18 + entire installation ledger + new engine, even if empty',async()=>{
 const h=harness(),s=load(h),p=await s.readProductionFastSourcePin(h.tx);
 assert.deepEqual(canonical(p),pins());
 assert.equal(p.historicalSourcePin,'c'.repeat(64));assert.notEqual(p.sourcePin,p.historicalSourcePin);
 const first=p.sourcePin;
 for(const aggregate of [installations('1','d'.repeat(32)),installations('2','e'.repeat(32)),installations('2','f'.repeat(32))]) {
  h.state.aggregate=aggregate;const changed=await s.readProductionFastSourcePin(h.tx);assert.notEqual(changed.sourcePin,first);assert.equal(changed.historicalSourcePin,p.historicalSourcePin);
 }
 assert.notEqual(p.sourcePin,hash({schema:Cache.FAST_PRODUCTION_PIN_SCHEMA,engine:'2026-12-05.business-blocks-v7',historicalSourcePin:p.historicalSourcePin,installationsSourceHash:p.installationsSourceHash}));
 assert.doesNotMatch(JSON.stringify(p),/stable_key|payload|actor_id|inst-native-base:/);
});
test('malformed aggregates and historical pins fail closed',async()=>{
 for(const aggregate of [installations('-1'),installations('1','x'.repeat(32)),installations('9007199254740992'),installations('1',''),{rows:'1'}]) {
  const h=harness();h.state.aggregate=aggregate as any;await assert.rejects(()=>load(h).readProductionFastSourcePin(h.tx),/INSTALLATIONS_PIN_INVALID/);
 }
 const h=harness();h.state.historicalPin='bad';await assert.rejects(()=>load(h).readProductionFastSourcePin(h.tx));
});
test('prepared v2 seal binds both independent pins; historical v1 and old engine are rejected',()=>{
 const p=prepared();assert.equal(Cache.validatePreparedProductionFastSummary(p).rows.length,12);
 for(const patch of [{schema:'io-production-fast-summary-prepared-v1'},{historicalSourcePin:'e'.repeat(64)},{installationsSourceHash:'e'.repeat(64)},{sourcePin:p.historicalSourcePin}]) {
  const body={...p,...patch};delete body.seal;assert.throws(()=>Cache.validatePreparedProductionFastSummary({...body,seal:hash(body)}));
 }
 const oldBody={...p.rows[0],engine:'2026-12-05.business-blocks-v7'};delete oldBody.projectionHash;
 assert.throws(()=>Fast.validateFastSummary({...oldBody,projectionHash:hash(oldBody)}));
});
test('GET checks exact 20 ALWAYS statement BEFORE triggers every time, never scans pin or private rows on hit',async()=>{
 const h=harness(true),s=load(h);
 assert.deepEqual(canonical(await s.readProductionFastSummary('2026-11')),row());
 assert.deepEqual(canonical(await s.readProductionFastSummary('2026-11')),row());
 assert.equal(h.events.filter(x=>x.includes('pg_trigger')).length,2);
 assert.ok(h.events.some(x=>x.includes("t.tgenabled='A' AND t.tgtype=62")&&x.includes('t.tgqual IS NULL')&&x.includes('t.tgnargs=0')));
 assert.ok(!h.events.some(x=>/row_to_json|historical-pin18|FROM facturas\b/.test(x)));
 for(const coverage of [19,18,21]){h.state.coverage=coverage;assert.equal(await s.readProductionFastSummary('2026-11'),null);}
 h.state.coverage=20;h.state.installed=false;assert.equal(await s.readProductionFastSummary('2026-11'),null);
 h.state.installed=true;h.state.cacheEngine='2026-12-05.business-blocks-v7';assert.equal(await s.readProductionFastSummary('2026-11'),null);
 h.state.cacheEngine=Blocks.BUSINESS_BLOCKS_ENGINE;h.state.revision='8';assert.equal(await s.readProductionFastSummary('2026-11'),null);
 h.state.revision='7';h.state.identity=false;await assert.rejects(()=>s.readProductionFastSummary('2026-11'),/IDENTITY_REQUIRED/);
});
test('cache publication fences and CAS-checks both source pins, publication payload/head and revision BEFORE any INSERT',async()=>{
 const cases=[{}, {aggregate:installations('1','d'.repeat(32))}, {historicalPin:'d'.repeat(64)}, {revision:'8'}, {head:{...head,payloadHash:'d'.repeat(64)}}, {head:{...head,version:5}}, {head:{...head,manifestHash:'d'.repeat(64)}}, {coverage:19}, {installed:false}, {actor:false}, {identity:false}];
 for(const patch of cases) {
  const h=harness();Object.assign(h.state,patch);const s=load(h);
  if(!Object.keys(patch).length){const out=await s.publishProductionFastSummaryYear(prepared(),principal);assert.equal(out.ready,true);assert.equal(h.stored.size,12);for(const value of h.stored.values())assert.equal(value.pin,pins().sourcePin);assert.ok(h.events.indexOf('historical-pin18')>h.events.findIndex(x=>x.includes('pg_advisory_xact_lock')));}
  else {await assert.rejects(()=>s.publishProductionFastSummaryYear(prepared(),principal));assert.equal(h.stored.size,0);}
 }
 for(const patch of [{actorId:4},{principalId:4},{isImpersonating:true},{globalReadOnly:true}]){const h=harness();await assert.rejects(()=>load(h).publishProductionFastSummaryYear(prepared(),{...principal,...patch} as any));assert.equal(h.stored.size,0);}
});
test('one RR/RO preparation uses existing public carrier/reader and historical head without re-publishing analytics',async()=>{
 const h=harness(true);let calls=0;
 const s=load(h,{'./production-blocks-public-year':{validateProductionBlocksPublicYear:(v:any)=>v},'./presentation':{compactReportPresentation:(v:any)=>v},'./report':{applyReportMode:(v:any)=>v},'./bloques-reader':{assertBusinessBlocksSelect:(sql:string)=>assert.match(sql,/^SELECT/),readBusinessBlocksSource:async(_q:any,report:any,opts:any)=>{assert.equal(opts.environment,'PRODUCTION');assert.equal(opts.publicYear.schema,'accepted-carrier');calls++;return fixture(report.period);}}});
 const p=await s.prepareProductionFastSummaryYear('2026',principal);
 assert.equal(calls,12);assert.equal(p.schema,'io-production-fast-summary-prepared-installations-v2');assert.deepEqual(canonical(p.head),head);assert.equal(p.sourcePin,pins().sourcePin);assert.equal(p.historicalSourcePin,pins().historicalSourcePin);
 assert.equal(h.events.filter(x=>x==='SET TRANSACTION READ ONLY').length,1);assert.equal(h.events.filter(x=>x==='historical-pin18').length,1);assert.equal(h.stored.size,0);
 for(const r of p.rows)assert.equal(r.snapshot.sourceHash,head.manifestHash);
});
test('historical pinreader/publication stays at pin18; no new dependency leaks into analytical manifests or rollback',()=>{
 const historical=fs.readFileSync(path.join(root,'lib/rentabilidad/production-blocks-publication.ts'),'utf8');
 assert.doesNotMatch(historical,/rentabilidad_instalaciones_versiones|installationsSourceHash|FAST_PRODUCTION_PIN_SCHEMA/);
 assert.match(historical,/if \(await readBlocksSourcePin\(tx\) !== prepared.manifest.sourcePin\)/);
 assert.match(historical,/prepareBlocksRollback/);
});
test('forward SQL only adds the new ALWAYS trigger and revision APPEND; verifies exact safe existing function',()=>{
 const sql=fs.readFileSync(path.join(root,'prisma/migrations/20261206_113401_area3_instalaciones_cache_dependency/migration.sql'),'utf8');
 assert.equal((sql.match(/CREATE TRIGGER/g)||[]).length,1);assert.equal((sql.match(/ALTER TABLE/g)||[]).length,1);
 assert.match(sql,/CREATE TRIGGER rentabilidad_production_fast_revision\s+BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE\s+ON public\.rentabilidad_instalaciones_versiones FOR EACH STATEMENT/);
 assert.match(sql,/ALTER TABLE public\.rentabilidad_instalaciones_versiones\s+ENABLE ALWAYS TRIGGER rentabilidad_production_fast_revision/);
 assert.match(sql,/EXECUTE FUNCTION public\.rentabilidad_production_fast_bump\(\)/);
 assert.match(sql,/NOT p\.prosecdef/);assert.match(sql,/regexp_replace\(p\.prosrc/);assert.match(sql,/p\.prorettype='trigger'::regtype/);
 assert.match(sql,/coverage<>19/);assert.match(sql,/INSERT INTO public\.rentabilidad_production_fast_revisions\(graph\)/);
 const executable=sql.replace(/--[^\n]*/g,'');
 assert.doesNotMatch(executable,/\bDROP\b|\bCASCADE\b|CREATE OR REPLACE|ALTER (?:FUNCTION|POLICY)|ALTER TABLE[^;]*CHECK|UPDATE public\.|DELETE FROM public\.|INSERT INTO public\.rentabilidad_(?:instalaciones_versiones|publicaciones_analiticas|versiones)\b/);
});
test('existing bump body/fence match forward safety assertion; graph/schema checks in original migration unchanged',()=>{
 const old=fs.readFileSync(path.join(root,'prisma/migrations/20261205_164100_area3_rentabilidad_fast_summary_production/migration.sql'),'utf8');
 const added=fs.readFileSync(path.join(root,'prisma/migrations/20261206_113401_area3_instalaciones_cache_dependency/migration.sql'),'utf8');
 const oldBody=old.match(/CREATE FUNCTION public\.rentabilidad_production_fast_bump\(\)[\s\S]*?AS \$\$([\s\S]*?)\$\$/)![1];
 const expected=added.match(/\$expected\$([\s\S]*?)\$expected\$/)![1];
 assert.equal(oldBody.replace(/\s/g,''),expected.replace(/\s/g,''));
 assert.match(old,/CHECK\(graph='production-business-blocks-publication-pin18-v1'\)/);assert.match(old,/CHECK\(schema_version='io-production-fast-summary-20261205-v1'\)/);
});
test('rollback removes ONLY new-table trigger before separate table rollback; old 19 dependency/engine protocol can resume',()=>{
 const sql=fs.readFileSync(path.join(root,'docs/areas/sql/20261206-instalaciones-cache-rollback.sql'),'utf8').replace(/--[^\n]*/g,'');
 assert.equal((sql.match(/DROP TRIGGER/g)||[]).length,1);
 assert.match(sql,/DROP TRIGGER rentabilidad_production_fast_revision\s+ON public\.rentabilidad_instalaciones_versiones;/);
 assert.doesNotMatch(sql,/\bCASCADE\b|DROP (?:TABLE|FUNCTION)|ALTER|INSERT INTO|UPDATE|DELETE FROM/);
 const oldDeps=Cache.FAST_PRODUCTION_DEPENDENCIES.slice(0,19);
 assert.equal(oldDeps.length,19);assert.ok(!oldDeps.includes('rentabilidad_instalaciones_versiones' as any));
 assert.doesNotMatch(sql,/public\.rentabilidad_publicaciones_analiticas|public\.rentabilidad_versiones\b|source_hash|manifest_hash/);
});
