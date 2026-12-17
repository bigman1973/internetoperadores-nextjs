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
import { projectReconciliationReport } from '../lib/rentabilidad/reconciliation-report';
import { derivedPublicationStatus } from '../lib/rentabilidad/derived-publication-status';
import { canonicalRedComponentesConfig, defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';

/** Closed VM: real store/core/runtime reader, synthetic connection + publication double.
 * No sockets, real Prisma client, env files, users/sessions, corpus or database commands.
 * Run: PATH=/home/ubuntu/.nvm/versions/node/v22.23.4/bin:$PATH pnpm exec tsx --test scripts/test-rentabilidad-pr25-production-reconciliation.ts */
const commandPrincipal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const;
const native=createRequire(import.meta.url),root=path.resolve(__dirname,'..');
const copy=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const hash=(v:unknown)=>Types.sourceHash(copy(v));
const periods=Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
/** INPUT model, not a literal digest or a real carrier-classifying fixture. The
 * real selective suite owns documentary sources; these legacy unit bases have
 * only Cloud/Google and an explicitly empty carrier policy. */
function unitCarrierInputs(){return {schema:'PR25_UNIT_CARRIER_POLICY_INPUTS_V1',version:'SYNTH_NEUTRAL_V1',month:'2026-11',rules:[],declarations:[],plans:[],execution:{classifier:'IDENTITY_EMPTY_POLICY',documentary:'IDENTITY_NO_CARRIER_SOURCES',revision:1}};}
function assertNeutralCarrierReport(report:any){
  assert(periods.includes(report.period));
  for(const row of [...(report.products??[]),...(report.contracts??[]),...(report.clients??[]).flatMap((c:any)=>c.contracts??[])])assert(['Cloud 101','Google Workspace'].includes(row.product),'Carrier inputs outside this unit boundary');
}
const head={revision:'37',id:'00000000-0000-4000-8000-000000000099',version:20,hash:'a'.repeat(64)};
const at='2026-12-14T15:00:00.000Z';
const envBase={DATABASE_URL:'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'release/pr25-production-20261214',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',AREA4_OWNER_USER_ID:'3',RECONCILIATION_READ_WRITE:'1',IO_PRODUCTION_READ_ONLY:'0',FINANCE_DEPLOYMENT_READ_ONLY:'0'};
const invoice={id:'SYNTH',provider:'DATOS101',number:'SYNTH/1',date:'2026-11-04',base:'60',concept:'SYNTH service',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',sourceVersion:'v1',lineasDetalle:[{descripcion:'SYNTH service',importeNeto:'60',referencia:'SYNTH-REF'}]};
const line=Core.reconciliationInvoiceLines(invoice,'CLOUD_101')[0];
const assign={action:'assign',provider:'CLOUD_101',month:'2026-11',requestId:'00000000-0000-4000-8000-000000000001',expectedVersion:0,expectedHash:null,reason:'Revisión exclusivamente sintética',lineKey:line.key,sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,target:{kind:'contract',contractCode:'4744'}};
const refresh={action:'refresh',year:'2026',requestId:'00000000-0000-4000-8000-000000000090',reason:'Recuperación sintética explícita'};
function base(period:string){
  const snapshot={id:`00000000-0000-4000-8000-${String(periods.indexOf(period)+1).padStart(12,'0')}`,version:2,sourceHash:'b'.repeat(64)};
  const businessBlocks=Blocks.buildBusinessBlocks({report:{period,mode:'real',monthly:periods.map(month=>({month,products:[]}))},incomeBasis:'INVOICE_LEDGER_PROVISIONAL',sales:[],purchases:[],links:[],contractsByMonth:{},draxtonIds:[],source:{environment:'PRODUCTION',database:'railway',readOnly:true,bookCount:0,bookDateMax:null,relationshipCount:0}} as any);
  const product=(month:string)=>({product:'Cloud 101',income:100,cost:month==='2026-11'?60:0,knownCost:month==='2026-11'?60:0,estimatedCost:0,margin:month==='2026-11'?40:100,pending:false,sources:month==='2026-11'?[{source:line.key,sourceId:invoice.id,provider:'Cloud 101',amount:60,status:'REAL'}]:[]});
  const clients=['14','10100','7','8','16'].map((clientCode,i)=>({clientCode,clientName:`SYNTH ${clientCode}`,income:100,cost:0,knownCost:0,estimatedCost:0,margin:i===1?-2:100,pending:i===1,contracts:[{contractCode:i===0?'4744':`SYNTH-${clientCode}`,clientCode,clientName:`SYNTH ${clientCode}`,product:'Cloud 101',provider:'Red propia',income:100,cost:0,knownCost:0,estimatedCost:0,margin:100,pending:false,costSources:[]}]}));
  const google=(month:string)=>({product:'Google Workspace',income:0,cost:0,knownCost:0,estimatedCost:15,margin:-15,pending:true,sources:[{source:`SYNTH-google-estimate:${month}`,provider:'Google Workspace',amount:15,status:'ESTIMADO'}]});
  return {period,mode:'real',snapshot,generatedAt:at,businessBlocks,products:[product(period),google(period)],monthly:periods.map(month=>({month,products:[product(month),google(month)]})),clients,controls:{},summary:{},serviceDevengo:{products:[]}};
}
function harness(patch:Record<string,any>={}){
  const env:any={...envBase,...patch.env},statements:Array<{sql:string;args:any[];transactionId:number;readOnly:boolean;isolation:string}>=[],imports:string[]=[],events:any[]=[];
  const transactions:Array<{id:number;parentId:number|null;isolation:string;committed:boolean}>=[];
  let activeTransaction:number|null=null;
  const bases=new Map(periods.map(period=>[period,Detail.sealDetailReport(base(period),{environment:'PRODUCTION',period,mode:'real',head,sourcePin:'c'.repeat(64),preparedAt:at})]));
  const stored=new Map<string,{sourceHash:string;report:any;summary:any}>();
  const state={actor:true,identity:{} as any,transaction:false,readOnly:false,isolation:'',commits:0,refreshes:0,fail:false,cas:false,drift:0,malformed:false,baseMissing:false,derivedInstalled:true,job:{phase:'COMPLETED',superseded:false,generation:'1',desiredGeneration:'1'},carrierPolicyInputs:unitCarrierInputs(),...patch};
  const nativeHeads=()=>periods.map(period=>({period,id:(bases.get(period)!.report.snapshot as any).id,version:2,hash:'b'.repeat(64),detailHash:bases.get(period)!.reportHash,summaryHash:'d'.repeat(64)}));
  const currentSourceHash=()=>hash({schema:Runtime.PRODUCTION_RUNTIME_PRESENTATION_SCHEMA,scope:Runtime.PRODUCTION_RUNTIME_PRESENTATION_SCOPE,revision:head.revision,publication:{id:head.id,version:head.version,hash:head.hash},heads:nativeHeads(),context:[],events:[{count:String(events.length),hash:hash({events,drift:state.drift}).slice(0,32)}],red:[{count:'0',hash:'0'.repeat(32)}],annualInvoices:[{count:'0',hash:'0'.repeat(32)}],annualBank:[{count:'0',hash:'0'.repeat(32)}],groups:Groups.PR25_COMPANY_GROUPS,carrierPolicyDigest:hash(state.carrierPolicyInputs)});
  // Every new decision now requires an already complete CURRENT runtime base.
  // Seed that baseline without a command/event; failed refresh leaves it stale.
  for(const period of periods){const report=copy(bases.get(period)!.report),summary=Fast.prepareProductionPr25FastSummary(report.businessBlocks as any,report.snapshot as any,head.revision,at);
    stored.set(period,{sourceHash:currentSourceHash(),report,summary});}
  const query=async(sql:string,...args:any[])=>{
    assert(state.transaction&&activeTransaction!==null,'Caller-owned synthetic transaction required');
    assert(!/\b(?:UPDATE|DELETE|TRUNCATE|COPY|CREATE|ALTER|DROP)\b/.test(sql.replace(/FOR SHARE/g,'')),`Unapproved SQL: ${sql}`);
    assert(/^SELECT\b/.test(sql)&&/\bLIMIT \d+/.test(sql)&&!/SELECT\s+\*|;/.test(sql));statements.push({sql,args:copy(args),transactionId:activeTransaction,readOnly:state.readOnly,isolation:state.isolation});
    if(sql.includes('current_database()'))return [{db:'railway',usuario:'postgres',usr:'postgres',readOnly:state.readOnly?'on':'off',ro:state.readOnly?'on':'off',isolation:state.isolation,replication:'origin',port:'5432',...state.identity}];
    if(sql.startsWith("SELECT current_setting('transaction_read_only')"))return [{ro:state.readOnly?'on':'off',isolation:state.isolation,replication:'origin'}];
    if(sql.includes('usuarios_admin'))return state.actor?[{id:3}]:[];
    if(sql.includes('pg_advisory_xact_lock')){assert(!state.readOnly);return [{locked:''}];}
    if(sql.includes('set_config')){assert(!state.readOnly);assert.equal(args[0],'3');assert.match(args[1],/^[a-f0-9]{64}$/);assert.match(args[2],/^[a-f0-9]{64}$/);assert.match(args[3],/^[a-f0-9-]{36}$/);return [{}];}
    if(sql.includes('FROM pg_trigger'))return [{count:sql.includes('rentabilidad_runtime_immutable')?6:sql.includes('rentabilidad_detail_immutable')?1:20}];
    if(sql.includes("to_regclass('rentabilidad_derived.publication_jobs')"))return [{derived_installed:state.derivedInstalled}];
    if(sql.includes('to_regclass'))return [{available:true,installed:true}];
    if(sql.includes('FROM rentabilidad_derived.publication_jobs')){assert(!state.readOnly&&state.isolation==='read committed');assert.deepEqual(args,[Fast.PRODUCTION_GET_GRAPH,head.revision]);return [copy(state.job)];}
    if(sql.includes('FROM public.movimientos_bancarios')&&!sql.includes('count(*)::text')){assert.match(sql,/ORDER BY id LIMIT 1001 FOR SHARE$/);assert(!state.readOnly);assert.deepEqual(args,['2026-01-01','2027-01-01']);return [];}
    if(sql.includes('FROM public.rentabilidad_production_fast_revisions v'))return [{revision:head.revision}];
    if(sql.includes('FROM rentabilidad_production_fast_revisions'))return [{...head}];
    if(sql.includes('FROM public.rentabilidad_public_detail_reports')&&!sql.includes('unnest'))return args[2].filter((p:string)=>!state.baseMissing||p!=='2026-11').map((period:string)=>({period,payload:copy(bases.get(period)),hash:bases.get(period)!.reportHash}));
    if(sql.includes('unnest($1::text[])'))return periods.map(period=>({period,id:(bases.get(period)!.report.snapshot as any).id,version:2,hash:'b'.repeat(64),detailHash:bases.get(period)!.reportHash,summaryHash:'d'.repeat(64)}));
    if(sql.includes('count(*)::text')&&sql.includes('rentabilidad_reconciliation_events'))return [{count:String(events.length),hash:hash({events,drift:state.drift}).slice(0,32)}];
    if(sql.includes('FROM public.rentabilidad_reconciliation_events'))return copy(events.filter(e=>!sql.includes('WHERE provider=$1')||e.payload.provider===args[0]));
    if(sql.includes('FROM public.rentabilidad_pr25_panel_context'))return [];
    if(sql.includes('count(*)::text'))return [{count:'0',hash:'0'.repeat(32)}];
    if(sql.includes('FROM public.rentabilidad_runtime_presentations')){
      if(sql.startsWith('SELECT period,snapshot_id'))return periods.flatMap(period=>{const row=stored.get(period);return !row||row.sourceHash!==args[3]?[]:[{period,id:row.report.snapshot.id,version:row.report.snapshot.version,hash:row.report.snapshot.sourceHash,summaryHash:hash(row.summary),reportHash:hash(row.report)}];});
      const row=stored.get(args[2]);if(!row||row.sourceHash!==args[4])return [];
      const kind=sql.startsWith('SELECT summary')?'summary':'report',payload=row[kind];
      return [{payload:JSON.stringify(payload),hash:hash(payload)}];
    }
    if(sql.includes('FROM facturas_recibidas'))return [copy(invoice)];
    if(sql.includes('FROM facturas f'))return [];
    throw Error(`UNREVIEWED_QUERY:${sql}`);
  };
  const tx={
    async $executeRaw(sql:Prisma.Sql){const text=sql.strings.join('?');assert(activeTransaction!==null);statements.push({sql:text,args:copy(sql.values),transactionId:activeTransaction,readOnly:state.readOnly,isolation:state.isolation});
      if(text==='SET TRANSACTION READ ONLY'){state.readOnly=true;return 0;}
      assert.match(text,/^INSERT INTO public\.rentabilidad_reconciliation_events/);assert(state.transaction&&!state.readOnly);
      const v=sql.values;events.push({id:v[0],kind:v[1],key:v[3],version:v[4],hash:v[5],payload:JSON.parse(String(v[6])),actorId:v[7],reason:v[8],createdAt:at});return 1;
    },
    async $executeRawUnsafe(sql:string){assert.equal(sql,'SET TRANSACTION READ ONLY');state.readOnly=true;return 0;},
  };
  const prisma={async $transaction(fn:any,options:any){const outer={transaction:state.transaction,readOnly:state.readOnly,isolation:state.isolation,id:activeTransaction};
    const isolation=options.isolationLevel==='ReadCommitted'?'read committed':'repeatable read';
    if(outer.transaction)assert(!outer.readOnly&&outer.isolation==='read committed'&&isolation==='repeatable read','Only a separate second RR/RO connection may run while RC is open');
    const frame={id:transactions.length+1,parentId:outer.id,isolation,committed:false};transactions.push(frame);activeTransaction=frame.id;state.transaction=true;state.readOnly=false;state.isolation=isolation;const length=events.length;
    const bound={...tx,$queryRawUnsafe:(sql:string,...args:any[])=>{assert.equal(activeTransaction,frame.id,'Query used the other connection');return query(sql,...args);},
      $executeRaw:(sql:Prisma.Sql)=>{assert.equal(activeTransaction,frame.id);return tx.$executeRaw(sql);},$executeRawUnsafe:(sql:string)=>{assert.equal(activeTransaction,frame.id);return tx.$executeRawUnsafe(sql);}};
    try{const result=await fn(bound);frame.committed=true;if(!outer.transaction)state.commits++;return result;}catch(e){events.splice(length);throw e;}finally{activeTransaction=outer.id;state.transaction=outer.transaction;state.readOnly=outer.readOnly;state.isolation=outer.isolation;}
  }};
  const load=(file:string,resolve:(name:string)=>any)=>{const module={exports:{} as any};const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,require:(name:string)=>{imports.push(`${file}:${name}`);return resolve(name);},process:{env},URL,Date,Buffer,structuredClone,console:{log(){throw Error('NO_LOGS');},error(){throw Error('NO_LOGS');}}});return module.exports;
  };
  const pureTypes={...Types,sourceHash:hash};
  const common=(n:string):any=>{
    if(n==='./production-carrier-policy')return {PRODUCTION_CARRIER_RULES:state.carrierPolicyInputs.rules,productionCarrierPolicyDigest:()=>hash(state.carrierPolicyInputs)};
    if(n==='./classification-projection')return {projectClassifier(report:any,rules:any,config:any,options:any){assertNeutralCarrierReport(report);assert.equal(rules,state.carrierPolicyInputs.rules);assert.equal(rules.length,0);assert.deepEqual(copy(options),{enabled:true,environment:'PRODUCTION',basis:'NATIVE_MONTHLY_BEFORE_RECONCILIATION'});assert.deepEqual(copy(config),canonicalRedComponentesConfig(defaultRedComponentesConfig()));return report;}};
    if(n==='./production-carrier-documentary')return {projectProductionCarrierDocumentaryReports(reports:any[]){assert.deepEqual(reports.map(r=>r.period),periods);reports.forEach(assertNeutralCarrierReport);return reports;}};
    if(n==='./red-componentes-production')return {async readProductionRedComponentesVersions(_q:any){assert(state.transaction&&state.readOnly&&state.isolation==='repeatable read');return [];}};
    if(n==='./red-componentes-production-projection')return {productionRedConfig(versions:any[],month:string){assert.deepEqual(copy(versions),[]);assert(periods.includes(month));return canonicalRedComponentesConfig(defaultRedComponentesConfig());}};
    if(n==='./types')return pureTypes;if(n==='zod')return native(n);if(n==='./bloques')return Blocks;if(n==='./fast-summary')return {...Fast,validateFastSummary:(v:any)=>Fast.validateFastSummary(copy(v))};if(n==='./detail-cache')return Detail;
    if(n==='./runtime-presentation')return Runtime;if(n==='../prisma')return {prisma};if(n==='./company-groups-pr25')return Groups;
    if(n==='./bloques-reader')return {assertBusinessBlocksSelect:(s:string)=>{assert(/^SELECT\b/.test(s)&&/\bLIMIT \d+/.test(s));}};
    if(n==='./detail-cache-store')return {detailCacheInstalled:async()=>true};
    if(n==='./fast-summary-production'||n==='./detail-cache-production')return {productionFastSummaryInstalled:async()=>true,FAST_PRODUCTION_HEAD_SQL:'SELECT revision,id,version,hash FROM rentabilidad_production_fast_revisions LIMIT 1',fastSummaryProductionConfigured:()=>true};
    if(n==='./pr25-panel-context')throw Error('PRODUCTION_MUST_NOT_IMPORT_STAGING_CONTEXT_FROM_STORE');
    return undefined;
  };
  const reader=load('lib/rentabilidad/runtime-presentation-production.ts',n=>{
    if(n==='./pr25-panel-context')return {readProductionPr25PanelContext:async()=>null};
    const c=common(n);if(c!==undefined)return c;throw Error(`UNREVIEWED_RUNTIME_IMPORT:${n}`);
  });
  let service:any;
  const publisher={async refreshProductionRuntimePresentations(actorId:number,principal:any){assert.deepEqual(copy(principal),commandPrincipal);assert.equal(actorId,3);assert(!state.transaction,'Refresh must run AFTER event COMMIT');assert(state.commits>0);state.refreshes++;
    if(state.fail)throw new Types.RentabilidadError('RUNTIME_PRESENTATION_MISSING',503);
    if(state.malformed)return {complete:true,revision:'37'};
    try {
    const reports:any[]=periods.map(period=>copy(bases.get(period)!.report));
    const {source,responses}=await prisma.$transaction(async(t:any)=>{await t.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);const q=(sql:string,args:any[]=[])=>t.$queryRawUnsafe(sql,...args);
      return {source:await reader.readProductionRuntimeSource(q),responses:await service.readProductionReconciliationResponsesFromTransaction(q,'2026',actorId,reports)};},{isolationLevel:'RepeatableRead'});
    if(state.cas){state.drift++;throw new Types.RentabilidadError('RUNTIME_PRESENTATION_SOURCE_CHANGED',409);}
    for(const report of reports){const projected:any=projectReconciliationReport({...report,monthly:report.monthly.map((m:any)=>{const own=reports.find(r=>r.period===m.month)!;return {...m,clients:copy(own.clients),products:copy(own.products),serviceDevengo:copy(own.serviceDevengo)};})},copy(responses));
      const summary=Fast.prepareProductionPr25FastSummary(projected.businessBlocks as any,report.snapshot as any,source.revision,at,projected.controls?.structure);
      stored.set(report.period,{sourceHash:source.sourceHash,report:Runtime.compactRuntimeReport(projected),summary});}
    return {complete:true,revision:source.revision,sourceHash:source.sourceHash};
    } catch(error) { (state as any).lastError=String((error as any)?.stack??error);throw error; }
  }};
  service=load('lib/rentabilidad/reconciliation-store.ts',n=>{
    if(n==='@prisma/client')return {Prisma};if(n==='node:crypto')return native(n);if(n==='./store')return {assertRentabilidadConfiguration(){throw Error('STAGING_NOT_EXPECTED');}};
    if(n==='./reconciliation')return Core;if(n==='./reconciliation-types')return DTO;if(n==='./reconciliation-destinations')return Destinations;if(n==='./reconciliation-zoom')return Zoom;
    if(n==='./meeting-reader')return {readZoomInvoiceMonthCosts:async()=>({})};if(n==='./runtime-presentation-production')return {...reader,...publisher};
    // Real durable selection/corruption is exercised by the dedicated derived
    // reconciliation suite. This legacy double only supplies its transport pin.
    if(n==='./durable-runtime-read')return {async readDurableRuntimePackageMetadataFromTransaction(q:any,environment:string){
      assert(state.transaction&&state.readOnly&&state.isolation==='repeatable read');assert.equal(environment,'PRODUCTION');
      const identity=await q("SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
      assert.equal(identity[0].ro,'on');assert.equal(identity[0].isolation,'repeatable read');
      const sourceHash=stored.get(periods[0])!.sourceHash,publication={id:head.id,version:head.version,hash:head.hash};
      return {environment,schema:Runtime.PRODUCTION_RUNTIME_PRESENTATION_SCHEMA,scope:Runtime.PRODUCTION_RUNTIME_PRESENTATION_SCOPE,revision:head.revision,servedRevision:head.revision,currentRevision:head.revision,sourceHash,currentSourceHash:currentSourceHash(),publication,sourcePin:'c'.repeat(64),heads:nativeHeads().map(h=>({...h,runtimeSummaryHash:hash(stored.get(h.period)!.summary),runtimeReportHash:hash(stored.get(h.period)!.report)})),publicationStatus:derivedPublicationStatus(head.revision,head.revision,sourceHash,currentSourceHash())};
    }};
    const c=common(n);if(c!==undefined)return c;throw Error(`UNREVIEWED_STORE_IMPORT:${n}`);
  });
  const hits=async()=>{const result=[];for(const period of periods){result.push(await reader.readProductionRuntimePresentation(period,'summary'));result.push(await reader.readProductionRuntimePresentation(period,'report'));}return result;};
  return {service,reader,state,env,events,statements,imports,bases,stored,hits,transactions,currentSourceHash};
}

test('empty ledger reads four native providers/current bases, never staging fixture; mutation -> 12 real-reader HITs',async()=>{
  const p=harness(),before=await p.service.getReconciliation({provider:'CLOUD_101',year:'2026'},3);
  assert.equal(before.lines.length,1);assert.equal(before.lines[0].assignment,null);assert.equal(before.totals.structurePendingCents,'6000');assert.equal(before.testContextHash,undefined);
  assert.equal(before.productionSource.environment,'PRODUCTION');assert.equal(before.productionSource.bases.length,12);assert.equal(before.groups.length,2);
  const saved=await p.service.mutateReconciliation(assign,3, commandPrincipal);assert.equal(saved.decisionSaved,true);assert.equal(saved.presentation.complete,true,(p.state as any).lastError);assert.equal(saved.requiresRecalculation,false);assert.equal(p.events.length,1);
  const views=await p.hits();assert.equal(views.length,24);assert(views.every(Boolean));
  const november:any=views[21];assert.equal(november.clients[0].contracts[0].cost,60);assert.equal(november.controls.structure.monthly['2026-11'].clientAssignedCents,'6000');
  assert.equal(p.bases.get('2026-11')!.report.clients![0].contracts[0].cost,0,'Native DETAIL unchanged');
  assert(!p.imports.includes('lib/rentabilidad/reconciliation-store.ts:./pr25-panel-context'));assert(!p.statements.some(s=>/FROM rentabilidad_(?:snapshots|lineas|versiones)\b/.test(s.sql)));
  assert(p.statements.filter(s=>s.sql.startsWith('INSERT')).every(s=>s.sql.startsWith('INSERT INTO public.rentabilidad_reconciliation_events')));
  const second=p.transactions.filter(t=>t.parentId!==null);assert.equal(second.length,1);assert.equal(second[0].isolation,'repeatable read');assert.equal(second[0].committed,true);
  const rc=p.transactions.find(t=>t.id===second[0].parentId)!;assert.equal(rc.isolation,'read committed');assert.equal(rc.committed,true);
  assert(p.statements.filter(s=>s.transactionId===second[0].id&&s.sql.startsWith('SELECT')).every(s=>s.readOnly&&s.isolation==='repeatable read'));
  const job=p.statements.find(s=>s.sql.includes('FROM rentabilidad_derived.publication_jobs'))!;assert.equal(job.transactionId,rc.id);assert.equal(job.readOnly,false);assert.deepEqual(job.args,[Fast.PRODUCTION_GET_GRAPH,head.revision]);
  assert(p.statements.some(s=>s.transactionId===rc.id&&s.args[0]==='rentabilidad:derived-jobs:PRODUCTION'));
});

test('replay completes refresh only; changed payload/actor/request CAS never duplicate',async()=>{
  const p=harness();await p.service.mutateReconciliation(assign,3, commandPrincipal);const replay=await p.service.mutateReconciliation(assign,3, commandPrincipal);
  assert.equal(replay.idempotent,true);assert.equal(replay.presentation.complete,true);assert.equal(p.events.length,1);assert.equal(p.state.refreshes,2);await p.hits();
  await assert.rejects(()=>p.service.mutateReconciliation({...assign,reason:'Otra decisión'},3, commandPrincipal),(e:any)=>e.code==='RECONCILIATION_IDEMPOTENCY_CONFLICT');
  await assert.rejects(()=>p.service.mutateReconciliation(assign,7, commandPrincipal),(e:any)=>e.code==='RENTABILIDAD_SUPERADMIN_REQUIRED');
  await assert.rejects(()=>p.service.mutateReconciliation({...assign,requestId:'00000000-0000-4000-8000-000000000002'},3, commandPrincipal),(e:any)=>e.code==='RECONCILIATION_VERSION_CONFLICT');assert.equal(p.events.length,1);
});

test('resolve/reopen always refresh all twelve runtime keys, including nonfinancial alerts',async()=>{
  const p=harness(),q={provider:'GOOGLE_WORKSPACE',month:'2026-11'},before=await p.service.getReconciliation(q,3),alert=before.alerts.find((a:any)=>a.type==='GOOGLE_INVOICE_GAP');
  const input={action:'resolve',provider:q.provider,month:q.month,alertKey:alert.key,requestId:'00000000-0000-4000-8000-000000000003',expectedVersion:0,expectedHash:null,reason:'Revisión alerta sintética'};
  const resolved=await p.service.mutateReconciliation(input,3, commandPrincipal);assert.equal(resolved.presentation.complete,true);await p.hits();
  const after=await p.service.getReconciliation(q,3);assert.deepEqual(copy(before.totals),copy(after.totals));assert.equal(after.alerts.find((a:any)=>a.key===alert.key).state,'resolved');
  const reopened=await p.service.mutateReconciliation({...input,action:'reopen',requestId:'00000000-0000-4000-8000-000000000004',expectedVersion:resolved.version,expectedHash:resolved.hash},3, commandPrincipal);
  assert.equal(reopened.presentation.complete,true);assert.notEqual(reopened.presentation.sourceHash,resolved.presentation.sourceHash);assert.equal(p.events.length,2);await p.hits();
});

test('failed refresh confirms saved decision but not READY; explicit CAS recovery writes no event and GET never repairs',async()=>{
  const p=harness({fail:true}),saved=await p.service.mutateReconciliation(assign,3, commandPrincipal);
  assert.equal(saved.decisionSaved,true);assert.equal(saved.presentation.complete,false);assert.equal(saved.requiresRecalculation,true);assert.equal(saved.presentation.error,'RUNTIME_PRESENTATION_MISSING');assert.equal(p.events.length,1);
  const calls=p.state.refreshes;await assert.rejects(()=>p.reader.readProductionRuntimePresentation('2026-11','report'),(e:any)=>e.code==='RUNTIME_PRESENTATION_MISSING');assert.equal(p.state.refreshes,calls);
  p.state.fail=false;p.state.cas=true;const conflict=await p.service.mutateReconciliation(refresh,3, commandPrincipal);assert.equal(conflict.decisionSaved,false);assert.equal(conflict.presentation.complete,false);assert.equal(conflict.presentation.error,'RUNTIME_PRESENTATION_SOURCE_CHANGED');assert.equal(p.events.length,1);
  p.state.cas=false;const recovered=await p.service.mutateReconciliation(refresh,3, commandPrincipal);assert.equal(recovered.presentation.complete,true);assert.equal(recovered.decisionSaved,false);assert.equal(p.events.length,1);await p.hits();
});

test('rule multi-month and manual Google commands call post-commit refresher',async()=>{
  const p=harness(),signature=Core.canonicalReconciliationSignature(line.signature!);
  const rule={action:'rule',provider:'CLOUD_101',key:Core.reconciliationRuleKey(signature),signature,target:{kind:'contract',contractCode:'4744'},effectiveFrom:'2026-01',effectiveTo:null,active:true,requestId:'00000000-0000-4000-8000-000000000005',expectedVersion:0,expectedHash:null,reason:'Regla sintética anual'};
  assert.equal((await p.service.mutateReconciliation(rule,3, commandPrincipal)).presentation.complete,true);await p.hits();
  const manual={action:'manual_google',provider:'GOOGLE_WORKSPACE',invoiceNumber:'SYNTH-GOOGLE',invoiceDate:'2026-11-04',amount:'10.01',documentReference:'Documento sintético',lines:[{description:'SYNTH Workspace',amount:'10.01',reference:null,domain:'example.org'}],confirmed:true,requestId:'00000000-0000-4000-8000-000000000006',expectedVersion:0,expectedHash:null,reason:'Confirmación Google sintética'};
  const saved=await p.service.mutateReconciliation(manual,3, commandPrincipal);assert.equal(saved.decisionSaved,true);assert.equal(saved.presentation.complete,true,(p.state as any).lastError);assert.equal(p.state.refreshes,2);assert.equal(p.events.length,2);await p.hits();
  const google=await p.service.getReconciliation({provider:'GOOGLE_WORKSPACE',month:'2026-11'},3);assert.equal(google.totals.observedCents,'1001');assert.equal(google.lines[0].invoice.table,'manual_google');
});

test('closed environment/actor/read-only/refresh schema and current native base fail before append',async()=>{
  for(const env of [{IO_PRODUCTION_READ_ONLY:'1'},{FINANCE_DEPLOYMENT_READ_ONLY:'1'},{FINANCE_EXTERNAL_ACTIONS_DISABLED:'0'},{DATABASE_URL:'postgresql://postgres@localhost:5432/railway'},{DATABASE_URL:'postgresql://postgres@yamanote.proxy.rlwy.net:34880/io_staging_finanzas'},{AREA4_OWNER_USER_ID:'7'},{FINANCE_STAGING_SANDBOX:'1'}]){
    const p=harness({env});await assert.rejects(()=>p.service.mutateReconciliation(assign,3, commandPrincipal));assert.equal(p.events.length,0);assert.equal(p.statements.length,0);assert.equal(p.state.refreshes,0);
  }
  for(const identity of [{db:'io_staging_finanzas'},{usuario:'other'},{replication:'replica'},{port:'5433'},{isolation:'serializable'},{readOnly:'on'}]){const p=harness({identity});await assert.rejects(()=>p.service.mutateReconciliation(assign,3, commandPrincipal));assert.equal(p.events.length,0);}
  const absent=harness({baseMissing:true});await assert.rejects(()=>absent.service.mutateReconciliation(assign,3, commandPrincipal),(e:any)=>e.code==='RECONCILIATION_PRODUCTION_BASE_MISSING');assert.equal(absent.events.length,0);
  for(const raw of [{...refresh,year:'2025'},{...refresh,target:{kind:'internal'}},{...refresh,expectedVersion:0},{...refresh,actorId:3}]){const p=harness();await assert.rejects(()=>p.service.mutateReconciliation(raw,3, commandPrincipal));assert.equal(p.events.length,0);assert.equal(p.state.refreshes,0);}
  const malformed=harness({malformed:true});assert.equal((await malformed.service.mutateReconciliation(assign,3, commandPrincipal)).presentation.complete,false);
  const readonly=harness({env:{IO_PRODUCTION_READ_ONLY:'1'}});assert.equal((await readonly.service.getReconciliation({provider:'CLOUD_101',month:'2026-11'},3)).lines.length,1,'Global veto permits RO reads, not writes');
});

test('receipts contain canonical server budget and per-event GUC proof, no source/ISP/users/session writers',async()=>{
  const p=harness(),saved=await p.service.mutateReconciliation(assign,3, commandPrincipal),event=p.events[0],guc=p.statements.find(s=>s.sql.includes('set_config'))!;
  assert.equal(event.payload.amountCents,'6000');assert.equal(event.payload.sourceHash,line.sourceHash);assert.equal(event.payload.sourceVersion,'v1');assert.equal(event.payload.requestHash,hash(Core.validateReconciliationMutation(assign)));assert.equal(saved.hash,hash(event.payload));
  assert.deepEqual(guc.args,['3',saved.hash,event.payload.requestHash,assign.requestId]);assert.match(guc.sql,/pr25_io_production_read_only','false'/);assert.match(guc.sql,/pr25_external_actions_disabled','true'/);
  assert(!p.statements.some(s=>/\b(?:INSERT INTO|UPDATE|DELETE FROM) (?:facturas|rentabilidad_public_detail_reports|rentabilidad_production_fast_summaries|usuarios_admin|sesiones)/i.test(s.sql)));
  assert(!p.imports.some(i=>/ispgestion|isp-origen|scheduler/.test(i)));assert.equal(p.events.length,1);
});

test('a previously READY package cannot mask a saved second event; replay alone recovers the new key',async()=>{
  const p=harness(),first=await p.service.mutateReconciliation(assign,3, commandPrincipal);assert.equal(first.presentation.complete,true);await p.hits();
  const oldSource=first.presentation.sourceHash;
  const input={...assign,requestId:'00000000-0000-4000-8000-000000000007',expectedVersion:first.version,expectedHash:first.hash,target:{kind:'internal'}};
  p.state.fail=true;const saved=await p.service.mutateReconciliation(input,3, commandPrincipal);assert.equal(saved.decisionSaved,true);assert.equal(saved.presentation.complete,false);assert.equal(p.events.length,2);
  const calls=p.state.refreshes;
  for(const period of periods)await assert.rejects(()=>p.reader.readProductionRuntimePresentation(period,'summary'),(e:any)=>e.code==='RUNTIME_PRESENTATION_MISSING');
  assert.equal(p.state.refreshes,calls,'GET never performs automatic repair');assert.equal(p.stored.get('2026-11')!.sourceHash,oldSource,'Old package retained, not returned as current');
  p.state.fail=false;const replay=await p.service.mutateReconciliation(input,3, commandPrincipal);assert.equal(replay.idempotent,true);assert.equal(replay.presentation.complete,true);assert.notEqual(replay.presentation.sourceHash,oldSource);assert.equal(p.events.length,2);await p.hits();
});

test('Production command requires an explicit no-acting principal; missing/global read-only never appends',async()=>{
  const p=harness();
  await assert.rejects(()=>p.service.mutateReconciliation(assign,3));
  await assert.rejects(()=>p.service.mutateReconciliation(assign,3,{...commandPrincipal,globalReadOnly:true}));
  await assert.rejects(()=>p.service.mutateReconciliation(assign,3,{...commandPrincipal,isImpersonating:true}));
  assert.equal(p.events.length,0);assert.equal(p.statements.length,0);
});

test('carrier INPUT variation makes all current unit rows stale without append or GET repair',async()=>{
  const p=harness(),before=p.currentSourceHash();assert((await p.hits()).every(Boolean));
  p.state.carrierPolicyInputs.execution.revision++;assert.notEqual(p.currentSourceHash(),before);
  for(const period of periods)await assert.rejects(()=>p.reader.readProductionRuntimePresentation(period,'summary'),(e:any)=>e.code==='RUNTIME_PRESENTATION_MISSING');
  assert.equal(p.events.length,0);assert.equal(p.state.refreshes,0);assert.equal(p.stored.size,12);
  assert([...p.stored.values()].every(row=>row.sourceHash===before));
});
