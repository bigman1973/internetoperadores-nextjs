import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { Prisma } from '@prisma/client';
import * as Core from '../lib/rentabilidad/reconciliation';
import * as DTO from '../lib/rentabilidad/reconciliation-types';
import * as Types from '../lib/rentabilidad/types';
import * as Detail from '../lib/rentabilidad/detail-cache';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Runtime from '../lib/rentabilidad/runtime-presentation';
import * as Blocks from '../lib/rentabilidad/bloques';
import * as Destinations from '../lib/rentabilidad/reconciliation-destinations';
import * as Zoom from '../lib/rentabilidad/reconciliation-zoom';
import * as Groups from '../lib/rentabilidad/company-groups-pr25';
import * as Status from '../lib/rentabilidad/derived-publication-status';
import { canonicalRedComponentesConfig, defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';

/** SYNTH, fully offline: real reconciliation store + durable metadata selector +
 * current runtime source reader in a closed VM. No real Prisma, sockets, env files,
 * sessions, users, source writers or deployment/build commands can be loaded.
 * Run: PATH=/home/ubuntu/.nvm/versions/node/v22.23.4/bin:$PATH pnpm exec tsx --test scripts/test-rentabilidad-pr25-production-derived-reconciliation.ts */
const root=path.resolve(__dirname,'..'), native=createRequire(import.meta.url);
const copy=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const hash=(v:unknown)=>Types.sourceHash(copy(v));
const periods=Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
/** Independent synthetic INPUT commitment for an empty carrier policy. Neither
 * real documentary sources nor the carrier classification census belong here. */
function unitCarrierInputs(){return {schema:'PR25_UNIT_CARRIER_POLICY_INPUTS_V1',version:'SYNTH_NEUTRAL_V1',month:'2026-11',rules:[],declarations:[],plans:[],execution:{classifier:'IDENTITY_EMPTY_POLICY',documentary:'IDENTITY_NO_CARRIER_SOURCES',revision:1}};}
function assertNeutralCarrierReport(report:any){
  assert(periods.includes(report.period));
  for(const row of [...(report.products??[]),...(report.contracts??[]),...(report.clients??[]).flatMap((c:any)=>c.contracts??[])])assert(['Cloud 101','Google Workspace'].includes(row.product),'Carrier inputs outside this unit boundary');
}
const at='2026-12-15T07:00:00.000Z', pin='c'.repeat(64);
const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const;
const publication=(revision:string)=>({id:`00000000-0000-4000-8000-${revision.padStart(12,'0')}`,version:Number(revision),hash:hash({revision})});
const invoice={id:'SYNTH-HUMAN-25610',provider:'DATOS101',number:'SYNTH/25610',date:'2026-11-04',base:'256.10',concept:'SYNTH service',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',sourceVersion:'v1',lineasDetalle:[{descripcion:'SYNTH service',importeNeto:'256.10',referencia:'SYNTH-REF'}]};
const line=Core.reconciliationInvoiceLines(invoice,'CLOUD_101')[0];
const assign={action:'assign',provider:'CLOUD_101',month:'2026-11',requestId:'00000000-0000-4000-8000-000000000256',expectedVersion:0,expectedHash:null,reason:'Decisión humana sintética 256,10 a 4744',lineKey:line.key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,target:{kind:'contract',contractCode:'4744'}};
function nativeBase(period:string,revision:string){
  const snapshot={id:`00000000-0000-4000-8000-${String(periods.indexOf(period)+1).padStart(12,'0')}`,version:Number(revision),sourceHash:hash({period,revision})};
  const clients=['14','10100','7','8','16'].map((clientCode,i)=>({clientCode,clientName:`SYNTH ${clientCode}`,income:100,margin:i===0&&revision==='37'?-2:900,pending:false,contracts:[{contractCode:i===0?(revision==='37'?'4744':'CURRENT-4744'):`SYNTH-${clientCode}`,clientCode,clientName:`SYNTH ${clientCode}`,provider:'Red propia',product:'Cloud 101',income:100,margin:100}]}));
  return {period,mode:'real',snapshot,generatedAt:at,controls:{},summary:{},products:[],monthly:[],clients};
}
function humanEvent(){
  const payload={schema:DTO.RECONCILIATION_SCHEMA,action:'assign',requestId:assign.requestId,requestHash:hash(Core.validateReconciliationMutation(assign)),previousHash:null,provider:'CLOUD_101',lineKey:line.key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,amountCents:'25610',target:{kind:'contract',contractCode:'4744'},month:'2026-11',state:'REAL',sale:null};
  return {id:'00000000-0000-4000-8000-000000000999',kind:'assignment',key:line.key,version:1,hash:hash(payload),actorId:3,createdAt:at,reason:assign.reason,payload};
}
function harness(){
  const env={DATABASE_URL:'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'release/pr25-derived-publication-20261215',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',AREA4_OWNER_USER_ID:'3',IO_PRODUCTION_READ_ONLY:'0',FINANCE_DEPLOYMENT_READ_ONLY:'0'};
  const statements:Array<{sql:string;args:any[];readOnly:boolean;isolation:string;transactionId:number}>=[],imports:string[]=[],events:any[]=[];
  const transactions:Array<{id:number;parentId:number|null;isolation:string;committed:boolean}>=[];
  let activeTransaction:number|null=null;
  const bases=new Map<string,Map<string,Detail.DetailCacheRow>>();
  for(const revision of ['37','38'])bases.set(revision,new Map(periods.map(period=>[period,Detail.sealDetailReport(nativeBase(period,revision),{environment:'PRODUCTION',period,mode:'real',head:{revision,...publication(revision)},sourcePin:pin,preparedAt:at})])));
  type Package={revision:string;sourceHash:string;rows:any[];runtimeCount:number};
  const packages:Package[]=[];
  const state={currentRevision:'38',actor:true,inTx:false,readOnly:false,isolation:'',refreshes:0,currentCoverage:12,currentRowPatch:{} as any,metadataPatch:{} as any,installation:true,derivedInstallation:true,refreshComplete:false,selects:0,
    jobRows:[{phase:'COMPLETED',superseded:false,generation:'2',desiredGeneration:'2'}] as any[],annualRows:[] as any[],afterSecondRR:null as null|(()=>void),sourceDrift:0,headPatch:{} as any};
  const heads=(revision:string)=>periods.map(period=>{const b=bases.get(revision)!.get(period)!;const s=b.report.snapshot as any;return {period,id:s.id,version:s.version,hash:s.sourceHash,detailHash:b.reportHash,summaryHash:hash({nativeSummary:period,revision})};});
  const metadata=(revision:string,sourceHash:string)=>heads(revision).map(h=>({ ...h,revision,sourceHash,actor:3,runtimeSummaryHash:hash({runtimeSummary:h.period,revision}),runtimeReportHash:hash({runtimeReport:h.period,revision}),sourcePin:pin,detailPayloadHash:h.detailHash,detailParityHash:h.detailHash,detailSourcePin:pin,detailSeal:bases.get(revision)!.get(h.period)!.seal,summaryProjectionHash:h.summaryHash,nativeDetailValid:true,nativeSummaryValid:true,runtimeMetadataValid:true}));
  function addPackage(revision:string,sourceHash=hash({published:revision}),count=12){const p={revision,sourceHash,rows:metadata(revision,sourceHash).slice(0,count),runtimeCount:count};packages.unshift(p);return p;}
  addPackage('37');
  const carrierPolicyInputs=unitCarrierInputs();
  const currentSourceHash=()=>hash({schema:Runtime.PRODUCTION_RUNTIME_PRESENTATION_SCHEMA,scope:Runtime.PRODUCTION_RUNTIME_PRESENTATION_SCOPE,revision:state.currentRevision,publication:publication(state.currentRevision),heads:heads(state.currentRevision),context:[],events:[{count:String(events.length),hash:hash(events).slice(0,32)}],red:[{count:'0',hash:'0'.repeat(32)}],annualInvoices:[{count:'0',hash:'0'.repeat(32)}],annualBank:[{count:'0',hash:'0'.repeat(32)}],groups:Groups.PR25_COMPANY_GROUPS,carrierPolicyDigest:hash(carrierPolicyInputs)});
  const query=async(sql:string,...args:any[])=>{
    assert(state.inTx&&activeTransaction!==null,'Caller-owned transaction required');
    assert(/^SELECT\b/.test(sql)&&/\bLIMIT \d+/.test(sql)&&!/SELECT\s+\*|;/.test(sql),sql);
    assert(!/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|COPY)\b/.test(sql.replace(/FOR SHARE/g,'')),sql);
    statements.push({sql,args:copy(args),readOnly:state.readOnly,isolation:state.isolation,transactionId:activeTransaction});
    if(sql.includes('current_database()'))return [{db:'railway',usuario:'postgres',usr:'postgres',readOnly:state.readOnly?'on':'off',ro:state.readOnly?'on':'off',isolation:state.isolation,replication:'origin',port:'5432'}];
    if(sql.startsWith("SELECT current_setting('transaction_read_only')"))return [{ro:state.readOnly?'on':'off',isolation:state.isolation,replication:'origin'}];
    if(sql.includes('usuarios_admin'))return state.actor?[{id:3}]:[];
    if(sql.includes('pg_advisory_xact_lock')){assert(!state.readOnly);return [{locked:''}];}
    if(sql.includes('set_config')){assert(!state.readOnly);return [{}];}
    if(sql.includes('FROM pg_trigger'))return [{count:6}];
    if(sql.includes("to_regclass('rentabilidad_derived.publication_jobs')"))return [{derived_installed:state.derivedInstallation}];
    if(sql.includes('to_regclass'))return [{available:true,installed:state.installation}];
    if(sql.includes('FROM rentabilidad_derived.publication_jobs')){assert(!state.readOnly&&state.isolation==='read committed');assert.deepEqual(args,[Fast.PRODUCTION_GET_GRAPH,state.currentRevision]);return copy(state.jobRows);}
    if(sql.includes('FROM public.movimientos_bancarios')&&!sql.includes('count(*)::text')){assert.match(sql,/ORDER BY id LIMIT 1001 FOR SHARE$/);assert(!state.readOnly);assert.deepEqual(args,['2026-01-01','2027-01-01']);return copy(state.annualRows);}
    if(sql.includes('FROM public.rentabilidad_production_fast_revisions')||sql.includes('FROM rentabilidad_production_fast_revisions'))return [{revision:state.currentRevision,...publication(state.currentRevision),...state.currentRowPatch}];
    if(sql.includes('FROM public.rentabilidad_public_detail_reports')&&!sql.includes('unnest')){
      assert.equal(args[3],publication(args[1]).id);assert.equal(args[4],publication(args[1]).version);assert.equal(args[5],publication(args[1]).hash);
      return args[2].map((period:string)=>{const b=bases.get(args[1])!.get(period);return b?{period,payload:copy(b),hash:b.reportHash}:null;}).filter(Boolean);
    }
    if(sql.includes('unnest($1::text[])'))return heads(state.currentRevision).slice(0,state.currentCoverage).map((h,i)=>i===0?{...h,...state.headPatch}:h);
    if(sql.includes('FROM public.rentabilidad_runtime_presentations')){
      if(sql.includes('GROUP BY r.revision')){
        assert(state.readOnly&&state.isolation==='repeatable read');state.selects++;
        const offset=Number(/OFFSET (\d+)$/.exec(sql)![1]);
        return packages.filter(p=>p.runtimeCount===12&&Number(p.revision)<=Number(state.currentRevision)).map(p=>({revision:p.revision,sourceHash:p.sourceHash,publicationId:publication(p.revision).id,publicationVersion:publication(p.revision).version,publicationHash:publication(p.revision).hash,completedAt:at})).slice(offset,offset+25);
      }
      if(sql.includes('FROM public.rentabilidad_runtime_presentations r')){
        assert(state.readOnly&&state.isolation==='repeatable read');const p=packages.find(p=>p.revision===args[2]&&p.sourceHash===args[3]);
        assert.equal(args[12],publication(args[2]).id);return p?copy(p.rows.map((r,i)=>i===0?{...r,...state.metadataPatch}:r)):[];
      }
      throw Error(`UNREVIEWED_RUNTIME_QUERY:${sql}`);
    }
    if(sql.includes('count(*)::text')&&sql.includes('rentabilidad_reconciliation_events'))return [{count:String(events.length),hash:(state.sourceDrift?hash({events,drift:state.sourceDrift}):hash(events)).slice(0,32)}];
    if(sql.includes('FROM public.rentabilidad_reconciliation_events'))return copy(events.filter(e=>!sql.includes('WHERE provider=$1')||e.payload.provider===args[0]));
    if(sql.includes('FROM public.rentabilidad_pr25_panel_context'))return [];
    if(sql.includes('count(*)::text'))return [{count:'0',hash:'0'.repeat(32)}];
    if(sql.includes('FROM facturas_recibidas'))return [copy(invoice)];
    if(sql.includes('FROM facturas f'))return [];
    throw Error(`UNREVIEWED_QUERY:${sql}`);
  };
  const tx={async $executeRaw(sql:Prisma.Sql){const text=sql.strings.join('?');
    if(text==='SET TRANSACTION READ ONLY'){state.readOnly=true;return 0;}
    assert(state.inTx&&!state.readOnly);assert.match(text,/^INSERT INTO public\.rentabilidad_reconciliation_events/);
    statements.push({sql:text,args:copy(sql.values),readOnly:state.readOnly,isolation:state.isolation,transactionId:activeTransaction!});const v=sql.values;
    events.push({id:v[0],kind:v[1],key:v[3],version:v[4],hash:v[5],payload:JSON.parse(String(v[6])),actorId:v[7],reason:v[8],createdAt:at});return 1;
  }};
  const prisma={async $transaction(fn:any,options:any){const outer={inTx:state.inTx,readOnly:state.readOnly,isolation:state.isolation,id:activeTransaction};
    const isolation=options.isolationLevel==='ReadCommitted'?'read committed':'repeatable read';
    if(outer.inTx)assert(!outer.readOnly&&outer.isolation==='read committed'&&isolation==='repeatable read','Second connection must be independent RR/RO, never reuse RW query');
    const frame={id:transactions.length+1,parentId:outer.id,isolation,committed:false};transactions.push(frame);activeTransaction=frame.id;state.inTx=true;state.readOnly=false;state.isolation=isolation;const before=events.length;
    const bound={$queryRawUnsafe:(sql:string,...args:any[])=>{assert.equal(activeTransaction,frame.id,'Query crossed transaction connections');return query(sql,...args);},
      $executeRaw:(sql:Prisma.Sql)=>{assert.equal(activeTransaction,frame.id);return tx.$executeRaw(sql);}};
    try{const result=await fn(bound);frame.committed=true;return result;}catch(e){events.splice(before);throw e;}finally{activeTransaction=outer.id;state.inTx=outer.inTx;state.readOnly=outer.readOnly;state.isolation=outer.isolation;
      if(outer.inTx&&frame.committed)state.afterSecondRR?.();}
  }};
  const load=(file:string,resolve:(n:string)=>any)=>{const module={exports:{} as any};const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,require:(name:string)=>{imports.push(`${file}:${name}`);return resolve(name);},process:{env},URL,Date,Buffer,structuredClone,console:{log(){throw Error('NO_LOGS');},error(){throw Error('NO_LOGS');}}});return module.exports;
  };
  const fastProduction={productionFastSummaryInstalled:async()=>true,FAST_PRODUCTION_HEAD_SQL:'SELECT revision,id,version,hash FROM rentabilidad_production_fast_revisions LIMIT 1',fastSummaryProductionConfigured:()=>true};
  const common=(n:string):any=>{
    if(n==='./production-carrier-policy')return {PRODUCTION_CARRIER_RULES:carrierPolicyInputs.rules,productionCarrierPolicyDigest:()=>hash(carrierPolicyInputs)};
    if(n==='./classification-projection')return {projectClassifier(report:any,rules:any,config:any,options:any){assertNeutralCarrierReport(report);assert.equal(rules,carrierPolicyInputs.rules);assert.equal(rules.length,0);assert.deepEqual(copy(options),{enabled:true,environment:'PRODUCTION',basis:'NATIVE_MONTHLY_BEFORE_RECONCILIATION'});assert.deepEqual(copy(config),canonicalRedComponentesConfig(defaultRedComponentesConfig()));return report;}};
    if(n==='./production-carrier-documentary')return {projectProductionCarrierDocumentaryReports(reports:any[]){assert.deepEqual(reports.map(r=>r.period),periods);reports.forEach(assertNeutralCarrierReport);return reports;}};
    if(n==='./red-componentes-production')return {async readProductionRedComponentesVersions(_q:any){assert(state.inTx&&state.readOnly&&state.isolation==='repeatable read');return [];}};
    if(n==='./red-componentes-production-projection')return {productionRedConfig(versions:any[],month:string){assert.deepEqual(copy(versions),[]);assert(periods.includes(month));return canonicalRedComponentesConfig(defaultRedComponentesConfig());}};
    if(n==='./types')return {...Types,sourceHash:hash};if(n==='zod')return native(n);if(n==='./bloques')return Blocks;if(n==='./fast-summary')return Fast;if(n==='./detail-cache')return Detail;
    if(n==='./runtime-presentation')return Runtime;if(n==='../prisma')return {prisma};if(n==='./company-groups-pr25')return Groups;
    if(n==='./bloques-reader')return {assertBusinessBlocksSelect:(s:string)=>assert(/^SELECT\b/.test(s)&&/\bLIMIT \d+/.test(s))};
    if(n==='./detail-cache-store')return {detailCacheEnvironment:()=> 'PRODUCTION',detailCacheInstalled:async()=>true};
    if(n==='./fast-summary-production'||n==='./detail-cache-production')return fastProduction;
    if(n==='./derived-publication-status')return Status;
    return undefined;
  };
  const runtime=load('lib/rentabilidad/runtime-presentation-production.ts',n=>{
    if(n==='./pr25-panel-context')return {readProductionPr25PanelContext:async()=>null};const c=common(n);if(c!==undefined)return c;throw Error(`FORBIDDEN_RUNTIME_IMPORT:${n}`);
  });
  const productionAdapter=load('lib/rentabilidad/production-runtime-adapter.ts',n=>{if(n==='./runtime-presentation-production')return runtime;throw Error(`FORBIDDEN_ADAPTER_IMPORT:${n}`);});
  const durable=load('lib/rentabilidad/durable-runtime-read.ts',n=>{
    if(n==='./runtime-presentation-production')return runtime;if(n==='./production-runtime-adapter')return productionAdapter;const c=common(n);if(c!==undefined)return c;throw Error(`FORBIDDEN_DURABLE_IMPORT:${n}`);
  });
  const service=load('lib/rentabilidad/reconciliation-store.ts',n=>{
    if(n==='@prisma/client')return {Prisma};if(n==='node:crypto')return native(n);if(n==='./store')return {assertRentabilidadConfiguration(){throw Error('STAGING_NOT_EXPECTED');}};
    if(n==='./reconciliation')return Core;if(n==='./reconciliation-types')return DTO;if(n==='./reconciliation-destinations')return Destinations;if(n==='./reconciliation-zoom')return Zoom;
    if(n==='./meeting-reader')return {readZoomInvoiceMonthCosts:async()=>({})};if(n==='./durable-runtime-read')return durable;
    if(n==='./runtime-presentation-production')return {...runtime,async refreshProductionRuntimePresentations(actorId:number,p:any){assert(!state.inTx,'AFTER COMMIT only');assert.equal(actorId,3);assert.deepEqual(copy(p),principal);state.refreshes++;
      if(!state.refreshComplete)throw new Types.RentabilidadError('RUNTIME_PRESENTATION_MISSING',503);return {complete:true,revision:state.currentRevision,sourceHash:currentSourceHash()};}};
    const c=common(n);if(c!==undefined)return c;throw Error(`FORBIDDEN_STORE_IMPORT:${n}`);
  });
  const prepare=async()=>prisma.$transaction(async(t:any)=>{await t.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);return service.readProductionReconciliationResponsesFromTransaction((sql:string,args:any[]=[])=>t.$queryRawUnsafe(sql,...args),'2026',3,periods.map(p=>copy(bases.get(state.currentRevision)!.get(p)!.report)));},{isolationLevel:'RepeatableRead'});
  return {service,state,env,statements,imports,events,bases,packages,addPackage,currentSourceHash,prepare,transactions,carrierPolicyInputs};
}

test('4 GETs retain one original 12-month package, native candidates/margins and stable metadata while current base is pending',async()=>{
  const h=harness();h.state.currentCoverage=11;h.events.push(humanEvent());h.addPackage('38',hash({partial:true}),11);
  const responses=[];for(const provider of DTO.PROVIDERS)responses.push(await h.service.getReconciliation({provider,year:'2026'},3));
  assert.equal(new Set(responses.map(r=>hash(r.runtimePackage))).size,1);assert.equal(new Set(responses.map(r=>hash(r.productionSource))).size,1);
  for(const r of responses){assert.equal(r.publicationStatus.pending,true);assert.equal(r.publicationStatus.servedRevision,'37');assert.equal(r.publicationStatus.currentRevision,'38');assert.equal(r.productionSource.revision,'37');assert.deepEqual(copy(r.productionSource.publication),publication('37'));assert.equal(r.runtimePackage.heads.length,12);assert(r.contracts.some((c:any)=>c.contractCode==='4744'));assert(!r.contracts.some((c:any)=>c.contractCode==='CURRENT-4744'));}
  const cloud=responses.find(r=>r.provider==='CLOUD_101');assert.equal(cloud.lines[0].assignment.amountCents,'25610');assert.equal(cloud.lines[0].assignment.target.contractCode,'4744');assert.equal(cloud.totals.observedCents,'25610');assert.equal(cloud.history.length,1);
  const zoom=responses.find(r=>r.provider==='ZOOM');assert.equal(zoom.alerts.filter((a:any)=>a.type==='CLIENT_NEGATIVE_MARGIN').length,12);assert(zoom.alerts.filter((a:any)=>a.type==='CLIENT_NEGATIVE_MARGIN').every((a:any)=>a.amountCents==='-200'));
  assert(h.statements.every(s=>s.readOnly&&s.isolation==='repeatable read'));assert(!h.statements.some(s=>/SELECT (?:summary|report)(?:::|,)/.test(s.sql)&&s.sql.includes('runtime_presentations')));assert.equal(h.state.refreshes,0);assert.equal(h.events.length,1);
});

test('monthly GET still selects complete 12 package first, then exactly its requested native DETAIL',async()=>{
  const h=harness(),r=await h.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3);
  assert.equal(r.runtimePackage.heads.length,12);assert.equal(r.productionSource.bases.length,1);assert.equal(r.productionSource.bases[0].period,'2026-11');assert.equal(r.productionSource.bases[0].reportHash,h.bases.get('37')!.get('2026-11')!.reportHash);
  const nativeRead=h.statements.find(s=>s.sql.startsWith('SELECT period,payload'));assert.deepEqual(nativeRead!.args.slice(1,6),['37',['2026-11'],publication('37').id,37,publication('37').hash]);
});

test('live ACL denial happens before durable selection/native financial reads, on every GET',async()=>{
  const h=harness();await h.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3);h.statements.length=0;h.state.actor=false;
  await assert.rejects(()=>h.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3),(e:any)=>e.code==='RENTABILIDAD_SUPERADMIN_REQUIRED');assert.equal(h.statements.length,2);assert.equal(h.state.selects,1);
  h.statements.length=0;await assert.rejects(()=>h.service.getReconciliation({provider:'CLOUD_101',year:'2026'},7));assert.equal(h.statements.length,0);
});

for(const [name,patch] of [['native detail hash',{detailPayloadHash:'f'.repeat(64)}],['native SUMMARY',{nativeSummaryValid:false}],['runtime metadata',{runtimeMetadataValid:false}],['runtime hash',{runtimeReportHash:'bad'}],['native source pin',{detailSourcePin:'f'.repeat(64)}]] as const)test(`GET fails on historical ${name} corruption, never falls back or repairs`,async()=>{
  const h=harness();h.state.metadataPatch=patch;await assert.rejects(()=>h.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3),(e:any)=>e.code==='RUNTIME_PRESENTATION_HASH_MISMATCH'&&e.status===409);assert.equal(h.state.refreshes,0);
});

test('GET tolerates ordinary current revision gap but fails on malformed current publication',async()=>{
  const h=harness();h.state.currentCoverage=0;assert.equal((await h.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3)).publicationStatus.phase,'CURRENT_NATIVE_BASE_PENDING');
  const bad=harness();bad.state.currentRowPatch={hash:'not-a-hash'};await assert.rejects(()=>bad.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3));assert.equal(bad.state.refreshes,0);
});

test('full newer runtime without original native coverage is ignored as a whole',async()=>{
  const h=harness();const p=h.addPackage('38');p.rows.pop(); // 12 runtime rows, but only 11 original DETAIL/SUMMARY joins.
  const r=await h.service.getReconciliation({provider:'GOOGLE_WORKSPACE',year:'2026'},3);assert.equal(r.runtimePackage.servedRevision,'37');assert.equal(r.runtimePackage.heads.length,12);
  assert.equal(h.statements.filter(s=>s.sql.startsWith('SELECT r.period,r.revision')).length,2,'Two original native joins, excluding the package candidate query');
});

for(const [name,patch] of [['DETAIL hash',(b:any)=>{b.report.clients[0].contracts[0].income=999;}],['effective snapshot',(b:any)=>{b.report.snapshot.version=999;const {seal:_,...body}=b;b.reportHash=hash(b.report);b.parityHash=b.reportHash;b.seal=hash({...body,reportHash:b.reportHash,parityHash:b.parityHash});}],['output-only native input',(b:any)=>{b.report.controls.runtimePresentation={outputOnly:true};const {seal:_,...body}=b;b.reportHash=hash(b.report);b.parityHash=b.reportHash;b.seal=hash({...body,reportHash:b.reportHash,parityHash:b.parityHash});}]] as const)test(`selected ${name} mismatch cannot become candidate financial input`,async()=>{
  const h=harness();patch(h.bases.get('37')!.get('2026-11'));await assert.rejects(()=>h.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3));assert.equal(h.state.refreshes,0);
});

test('runtime preparation reads current native bases, not historical selector or old contracts',async()=>{
  const h=harness(),rs=await h.prepare();assert.equal(rs.length,4);assert.equal(h.state.selects,0);
  for(const r of rs){assert.equal(r.productionSource.revision,'38');assert(r.contracts.some((c:any)=>c.contractCode==='CURRENT-4744'));assert.equal(r.runtimePackage,undefined);assert.equal(r.publicationStatus,undefined);}
  assert(!h.imports.includes('lib/rentabilidad/reconciliation-store.ts:./durable-runtime-read'));assert(h.statements.every(s=>s.readOnly));
});

for(const mode of ['native-gap','old-package','same-revision-source-gap','partial-current'] as const)test(`NEW mutation ${mode} returns409 before append; confirmed 256,10 ->4744 replay survives`,async()=>{
  const h=harness();h.events.push(humanEvent());
  if(mode==='native-gap')h.state.currentCoverage=11;
  if(mode==='same-revision-source-gap'){h.state.currentRevision='37';}
  if(mode==='partial-current')h.addPackage('38',h.currentSourceHash(),11);
  const input={...assign,requestId:'00000000-0000-4000-8000-000000000257',expectedVersion:1,expectedHash:h.events[0].hash,target:{kind:'internal'}};
  await assert.rejects(()=>h.service.mutateReconciliation(input,3,principal),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING'&&e.status===409);assert.equal(h.events.length,1);assert.equal(h.state.refreshes,0);assert.equal(h.state.selects,1);assertIndependentGate(h);
  h.state.refreshComplete=true;const replay=await h.service.mutateReconciliation(assign,3,principal);assert.equal(replay.idempotent,true);assert.equal(replay.decisionSaved,true);assert.equal(replay.presentation.complete,true);assert.equal(h.events.length,1);assert.equal(h.events[0].payload.amountCents,'25610');assert.equal(h.events[0].payload.target.contractCode,'4744');assert.equal(h.state.refreshes,1);
  assert(h.imports.includes('lib/rentabilidad/reconciliation-store.ts:./durable-runtime-read'));assert.equal(h.state.selects,1,'Confirmed replay skips the derived gate');assert(!h.statements.some(s=>s.sql.startsWith('INSERT')));
});

test('NEW mutation with current complete native/runtime package appends once, uses current native contract and refreshes after COMMIT',async()=>{
  const h=harness();h.addPackage('38',h.currentSourceHash());const input={...assign,target:{kind:'contract',contractCode:'CURRENT-4744'}};
  const saved=await h.service.mutateReconciliation(input,3,principal);assert.equal(saved.decisionSaved,true);assert.equal(saved.idempotent,false);assert.equal(saved.presentation.complete,false);assert.equal(h.events.length,1);assert.equal(h.events[0].payload.amountCents,'25610');assert.equal(h.events[0].payload.target.contractCode,'CURRENT-4744');assert.equal(h.state.selects,1);assert.equal(h.state.refreshes,1);assertIndependentGate(h);
  await assert.rejects(()=>h.service.mutateReconciliation({...input,requestId:'00000000-0000-4000-8000-000000000258',expectedVersion:1,expectedHash:saved.hash,target:{kind:'internal'}},3,principal),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING');assert.equal(h.events.length,1);
  const replay=await h.service.mutateReconciliation(input,3,principal);assert.equal(replay.idempotent,true);assert.equal(h.events.length,1);assert.equal(h.state.refreshes,2);
  assert(h.statements.filter(s=>s.sql.startsWith('INSERT')).every(s=>s.sql.startsWith('INSERT INTO public.rentabilidad_reconciliation_events')));
});

test('confirmed replay still rejects changed payload/actor and preserves original event',async()=>{
  const h=harness();h.events.push(humanEvent());await assert.rejects(()=>h.service.mutateReconciliation({...assign,reason:'Otra decisión sintética'},3,principal),(e:any)=>e.code==='RECONCILIATION_IDEMPOTENCY_CONFLICT');
  await assert.rejects(()=>h.service.mutateReconciliation(assign,7,principal));assert.equal(h.events.length,1);assert.equal(h.state.refreshes,0);
});

/** These frames model two connections, not a nested transaction/savepoint. All
 * selector SQL belongs to RR/RO; native fences and post-reader source CAS stay RC. */
function assertIndependentGate(h:ReturnType<typeof harness>){
  const second=h.transactions.filter(t=>t.parentId!==null);assert.equal(second.length,1);
  const rr=second[0],rc=h.transactions.find(t=>t.id===rr.parentId)!;assert.notEqual(rr.id,rc.id);
  assert.equal(rc.isolation,'read committed');assert.equal(rr.isolation,'repeatable read');assert.equal(rr.committed,true);
  const own=h.statements.filter(s=>s.transactionId===rr.id);assert(own.length>0);assert(own.every(s=>s.readOnly&&s.isolation==='repeatable read'));
  assert(own.some(s=>s.sql.includes('GROUP BY r.revision')));assert(!own.some(s=>s.sql.startsWith('SELECT period,payload')||s.sql.includes('FROM facturas_recibidas')||s.sql.startsWith('INSERT')));
  const candidateIndex=h.statements.findIndex(s=>s.sql.includes('GROUP BY r.revision'));
  for(const fence of ['rentabilidad:production-fast-summary:revision:v1','rentabilidad:reconciliation:v1','rentabilidad:pr25:panel-context','rentabilidad:red-componentes:production:v1','rentabilidad:writer:v1','rentabilidad:derived-jobs:PRODUCTION']){
    const i=h.statements.findIndex(s=>s.sql.includes('pg_advisory_xact_lock')&&s.args[0]===fence);assert(i>=0&&i<candidateIndex,`Missing/late native fence ${fence}`);assert.equal(h.statements[i].transactionId,rc.id);
  }
  const bank=h.statements.find(s=>s.sql.startsWith('SELECT id::text FROM public.movimientos_bancarios'))!;assert.equal(bank.transactionId,rc.id);assert.equal(bank.readOnly,false);assert.match(bank.sql,/LIMIT 1001 FOR SHARE$/);
}

for(const mode of ['namespace-absent','job-absent','duplicate-job','pending-job','superseded-job','zero-generation','malformed-generation','desired-generation-gap','annual-overflow'] as const)test(`NEW mutation ${mode} rejects before second RR/source/append, confirmed replay still succeeds`,async()=>{
  const h=harness();h.events.push(humanEvent());h.addPackage('38',h.currentSourceHash());
  if(mode==='namespace-absent')h.state.derivedInstallation=false;
  if(mode==='job-absent')h.state.jobRows=[];
  if(mode==='duplicate-job')h.state.jobRows.push(copy(h.state.jobRows[0]));
  if(mode==='pending-job')h.state.jobRows[0].phase='PENDING';
  if(mode==='superseded-job')h.state.jobRows[0].superseded=true;
  if(mode==='zero-generation')h.state.jobRows[0].generation=h.state.jobRows[0].desiredGeneration='0';
  if(mode==='malformed-generation')h.state.jobRows[0].generation=h.state.jobRows[0].desiredGeneration='bad';
  if(mode==='desired-generation-gap')h.state.jobRows[0].desiredGeneration='3';
  if(mode==='annual-overflow')h.state.annualRows=Array.from({length:1001},(_,i)=>({id:String(i+1)}));
  const input={...assign,requestId:'00000000-0000-4000-8000-000000000257',expectedVersion:1,expectedHash:h.events[0].hash,target:{kind:'internal'}};
  await assert.rejects(()=>h.service.mutateReconciliation(input,3,principal),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING'&&e.status===409);
  assert.equal(h.state.selects,0);assert.equal(h.transactions.filter(t=>t.parentId!==null).length,0);assert.equal(h.events.length,1);assert.equal(h.state.refreshes,0);
  assert(!h.statements.some(s=>s.sql.startsWith('SELECT period,payload')||s.sql.includes('FROM facturas_recibidas')||s.sql.startsWith('INSERT')));
  const before=h.statements.length;h.state.refreshComplete=true;const replay=await h.service.mutateReconciliation(assign,3,principal);
  assert.equal(replay.idempotent,true);assert.equal(replay.presentation.complete,true);assert.equal(h.events.length,1);assert.equal(h.events[0].payload.amountCents,'25610');assert.equal(h.events[0].payload.target.contractCode,'4744');
  assert(!h.statements.slice(before).some(s=>s.sql.includes('rentabilidad_derived.publication_jobs')),'Replay does not consult namespace/job gate');
});

for(const mode of ['source-drift','publication-drift','durable-heads-mismatch','carrier-input-drift'] as const)test(`NEW mutation CAS rejects ${mode} after independent RR, before native source payload/append`,async()=>{
  const h=harness();const p=h.addPackage('38',h.currentSourceHash());
  if(mode==='source-drift')h.state.afterSecondRR=()=>{h.state.sourceDrift++;};
  if(mode==='publication-drift')h.state.afterSecondRR=()=>{h.state.currentRowPatch={hash:'f'.repeat(64)};};
  if(mode==='durable-heads-mismatch'){p.rows[0].summaryHash='f'.repeat(64);p.rows[0].summaryProjectionHash=p.rows[0].summaryHash;}
  if(mode==='carrier-input-drift')h.state.afterSecondRR=()=>{h.carrierPolicyInputs.execution.revision++;};
  const input={...assign,target:{kind:'contract',contractCode:'CURRENT-4744'}};
  await assert.rejects(()=>h.service.mutateReconciliation(input,3,principal),(e:any)=>e.code==='RECONCILIATION_DERIVED_BASE_PENDING'&&e.status===409);assertIndependentGate(h);
  assert.equal(h.events.length,0);assert.equal(h.state.refreshes,0);assert.equal(h.state.selects,1);
  const rr=h.transactions.find(t=>t.parentId!==null)!,rcQueries=h.statements.filter(s=>s.transactionId===rr.parentId);
  assert(rcQueries.some(s=>s.sql.includes('unnest($1::text[])')),'RC source re-read follows independent durable selection');
  assert(!h.statements.some(s=>s.sql.startsWith('SELECT period,payload')||s.sql.includes('FROM facturas_recibidas')||s.sql.startsWith('INSERT')));
});

test('no complete package fails503; GET and all tests have no source, actor, auth or session writers',async()=>{
  const h=harness();h.packages.length=0;await assert.rejects(()=>h.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3),(e:any)=>e.code==='RUNTIME_PRESENTATION_MISSING'&&e.status===503);assert.equal(h.events.length,0);assert.equal(h.state.refreshes,0);
  assert(!h.imports.some(i=>/ispgestion|isp-origen|scheduler|next-auth|node:net|node:https|node:http/.test(i)));assert(!h.statements.some(s=>/rentabilidad_(?:snapshots|lineas|versiones)\b/.test(s.sql)));
});
