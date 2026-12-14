import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as FastModule from '../lib/rentabilidad/fast-summary';
import * as ReaderModule from '../lib/rentabilidad/bloques-reader';
import * as TypesModule from '../lib/rentabilidad/types';
import * as BlocksModule from '../lib/rentabilidad/bloques';
import { buildBusinessBlocks } from '../lib/rentabilidad/bloques';
import { prepareFastSummary, validateFastSummary, memoizeSnapshotQueries } from '../lib/rentabilidad/fast-summary';
import { projectPublicSummary } from '../lib/rentabilidad/fast-summary-projection';
const root=path.resolve(__dirname,'..'), native=createRequire(path.join(root,'package.json'));
const snapshot={id:'00000000-0000-4000-8000-000000000001',version:1,sourceHash:'a'.repeat(64)};
const fixture=()=>buildBusinessBlocks({report:{period:'2026-11',mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[]}))},incomeBasis:'INVOICE_LEDGER_PROVISIONAL',sales:[],purchases:[],links:[],contractsByMonth:{},draxtonIds:[],source:{environment:'STAGING',database:'io_staging_finanzas',readOnly:true,bookCount:0,bookDateMax:null,relationshipCount:0}});
const seal=(b:any)=>prepareFastSummary(b,snapshot,'1','2026-12-05T14:00:00.000Z');
function loader(mocks:Record<string,any>={},globals:Record<string,any>={}) {
 // PR25 post-read integration is covered separately, including its live ACL.
 // Identity-only doubles keep page/store tests offline without bypassing their
 // existing page gate, transactional RO identity or financial validation.
 const reconciliation={readReconciliationReport:async(report:any)=>report,readReconciliationFastSummary:async(summary:any)=>summary};
 mocks={'@/lib/rentabilidad/runtime-presentation-store':{readRuntimePresentation:async()=>null},'@/lib/rentabilidad/reconciliation-report':reconciliation,'./reconciliation-report':reconciliation,'@/lib/rentabilidad/annual-services-store':{readAnnualServicesRuntime:async(report:any)=>report},...mocks};
 const cache=new Map<string,any>();
 function load(file:string):any {const abs=path.resolve(root,file);if(cache.has(abs))return cache.get(abs).exports;
 const module={exports:{} as any};cache.set(abs,module);
 const code=ts.transpileModule(fs.readFileSync(abs,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,require(name:string){
 if(name in mocks)return mocks[name];if(name==='react')return React;if(name==='react/jsx-runtime')return jsx;
 if(name==='next/dynamic')return {__esModule:true,default:()=>()=>null};
 if(name.endsWith('.css'))return {};if(name==='./fonts')return {ioFontClasses:''};
 const f=name.startsWith('@/')?path.join(root,name.slice(2)):name.startsWith('.')?path.resolve(path.dirname(abs),name):null;
 if(f){const target=[f,f+'.ts',f+'.tsx'].find(x=>fs.existsSync(x)&&fs.statSync(x).isFile());assert.ok(target,name);return load(target!);}
 return native(name);},URLSearchParams,setTimeout,clearTimeout,process,console,
 fetch(){throw Error('OFFLINE_NO_HTTP');},...globals});return module.exports; }return load;
}
test('monthly transport strict, exact projection, no unexpected data, no financial arithmetic',()=>{
 const b=fixture(),r=seal(b),p=projectPublicSummary(b,true);assert.deepEqual(r.selected,p.selected);assert.deepEqual(r.ytd,p.ytd);
 assert.ok(Buffer.byteLength(JSON.stringify(r))<65536);
 for(const patch of [{scope:'b'.repeat(64)},{projectionHash:'b'.repeat(64)},{privatePeople:[]},{selected:{...r.selected,documents:[]}}])assert.throws(()=>validateFastSummary({...r,...patch}));
});
test('Stage retains Production public labels, cost labels and nulls without extra fields',()=>{
 const b:any=fixture();const r=seal(b);
 for(const kind of ['selected','ytd'] as const){
  assert.equal(r[kind].total.label,b[kind].total.label);assert.equal(r[kind].total.costLabel,b[kind].total.costLabel);
  for(let i=0;i<5;i++){assert.equal(r[kind].blocks[i].label,b[kind].blocks[i].label);assert.equal(r[kind].blocks[i].costLabel,b[kind].blocks[i].costLabel);assert.equal(r[kind].blocks[i].cost,b[kind].blocks[i].cost);}
 }
});
test('all 12 selected periods and YTD copied exactly from private real corpus', {skip:!process.env.RENTABILIDAD_PERF_CORPUS},()=>{
 const b=JSON.parse(fs.readFileSync(process.env.RENTABILIDAD_PERF_CORPUS!,'utf8')),r=seal(b),p=projectPublicSummary(b,true);
 assert.deepEqual(r.selected,p.selected);assert.deepEqual(r.ytd,p.ytd);
 for(const m of b.months){const bm={...b,period:m.month,selected:m};assert.deepEqual(seal(bm).selected,projectPublicSummary(bm,true).selected);}
 const accepted=JSON.parse(fs.readFileSync(process.env.RENTABILIDAD_ACCEPTED_CORPUS!,'utf8'));assert.equal(accepted.verified,true);
 for(const rep of accepted.reports){const m=b.months.find((m:any)=>m.month===rep.month);assert.ok(m);for(const [i,v]of rep.selected.blocks.entries())for(const [k,n]of Object.entries(v))if(typeof n==='number'||n===null)assert.deepEqual(m.blocks[i][k],n,rep.month+':'+k);}
 console.log('PRIVATE_CORPUS_MONTH_BYTES',Buffer.byteLength(JSON.stringify(r)));
});
test('material counts/nulls retained; pilot IDs, arbitrary warnings and raw OCR excluded',()=>{
 const b:any=fixture();const m={blockDocumentCount:2,blockIncome:null,allInstCount:2,allInstRevenue:10,pilotCount:1,pilotRevenue:10,outsidePilotCount:1,outsidePilotDocumentCount:1,knownMaterial:3,fullMaterialCost:null,coverage:null,marginAfterMaterial:null,materialComplete:false,pendingCount:1,completeCount:0,materialSourceHash:'f'.repeat(64),additiveToKnownCost:false,companyMargin:null,pilotSaleIds:['PRIVATE'],warnings:['SECRET'],rawOcr:'SECRET'};
 b.selected.blocks[2].installationMaterial=m;b.ytd.blocks[2].installationMaterial=m;const r=seal(b);assert.equal(r.selectedMaterial?.pendingCount,1);assert.equal(r.selectedMaterial?.fullMaterialCost,null);assert.ok(!/PRIVATE|SECRET|pilotSaleIds|warnings|rawOcr/.test(JSON.stringify(r)));
});
test('transaction-owned memo queries once and isolates return mutation',async()=>{let n=0;const q=memoizeSnapshotQueries(async()=>{n++;return [{x:1}];});const a=await q('SELECT x LIMIT 1');a[0].x=999;assert.deepEqual(await q('SELECT x LIMIT 1'),[{x:1}]);assert.equal(n,1);});
test('SSR renders actual fast client and aggregate tables, with no legacy/module HTTP',()=>{
 const load=loader();const Client=load('app/admin/rentabilidad/FastSummaryClient.tsx').default;
 const html=renderToStaticMarkup(<Client initialSummary={seal(fixture())}/>);assert.match(html,/IO telecom/);assert.match(html,/Instalaciones y proyectos/);assert.match(html,/Draxton recurrente/);assert.match(html,/IT fuera de Draxton/);assert.match(html,/MAYORISTA/);assert.match(html,/pendiente/);assert.match(html,/Alertas · cargar/);assert.doesNotMatch(html,/No hay nada pendiente/);
});
test('page ACL runs BEFORE head, cache hit bypasses full report, miss falls back, revoked denied',async()=>{
 let calls:string[]=[],denied=false,hit=true;
 const load=loader({'@/lib/rentabilidad/auth':{requireRentabilidadPage:async()=>{calls.push('acl');if(denied)throw Error('DENIED');}},'@/lib/rentabilidad/detail-cache-store':{detailCacheEnvironment:()=>null,readDetailCache:async()=>{throw Error('UNEXPECTED_DETAIL');}},'@/lib/rentabilidad/detail-cache-live':{readDetailLivePresentation:async()=>{throw Error('UNEXPECTED_LIVE');},publicDetailLivePresentation:(v:any)=>v},'@/lib/rentabilidad/annual-services-store':{readAnnualServicesRuntime:async(report:any)=>{calls.push('annual');assert.equal(calls.at(-2),'presentation');return report;}},'@/lib/rentabilidad/fast-summary-store':{readFastSummary:async()=>{calls.push('head');return hit?seal(fixture()):null;}},'@/lib/rentabilidad/red-cost-presentation-reader':{readRedCostPresentation:async(report:any)=>{calls.push('presentation');return report;}},'@/lib/rentabilidad/report':{checkedMonth:()=> '2026-11',getRentabilidadReport:async()=>{calls.push('legacy');return {period:'2026-11'};}},'./RentabilidadClient':{__esModule:true,default:()=> <div>LEGACY</div>},'./FastSummaryClient':{__esModule:true,default:()=> <div>FAST</div>}});
 const Page=load('app/admin/rentabilidad/page.tsx').default;
 const props={searchParams:Promise.resolve({month:'2026-11'})};assert.equal(renderToStaticMarkup(await Page(props)),'<div>FAST</div>');assert.deepEqual(calls,['acl','head']);
 calls=[];hit=false;assert.equal(renderToStaticMarkup(await Page(props)),'<div>LEGACY</div>');assert.deepEqual(calls,['acl','head','legacy','presentation','annual']);calls=[];denied=true;await assert.rejects(()=>Page(props),/DENIED/);assert.deepEqual(calls,['acl']);
});

test('connected store: head + one row, dirty/missing never stale, corruption/crossscope rejected, RO identity',async()=>{
 const previous={...process.env};Object.assign(process.env,{DATABASE_URL:'postgresql://io_staging_finanzas:offline@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',IO_PRODUCTION_READ_ONLY:'0'});
 try {
 let row:any=seal(fixture()),revision='1',badIdentity=false;const statements:string[]=[];
 const tx={$executeRawUnsafe:async(sql:string)=>{assert.equal(sql,'SET TRANSACTION READ ONLY');},$queryRawUnsafe:async(sql:string)=>{
 statements.push(sql);
 if(sql.includes('current_database'))return [{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:badIdentity?'off':'on',isolation:'repeatable read',replication:'origin'}];
 if(sql.includes('to_regclass'))return [{installed:true}];if(sql.includes('pg_trigger'))return [{count:19}];
 if(sql.includes('CROSS JOIN LATERAL'))return [{revision,id:snapshot.id,version:snapshot.version,hash:snapshot.sourceHash}];
 if(sql.includes('public_month_summaries'))return revision==='1'?[{payload:row,hash:row.projectionHash}]:[];
 throw Error('unexpected query');}};
 const load=loader({'./fast-summary':FastModule,'./bloques-reader':ReaderModule,'./types':TypesModule,'./bloques':BlocksModule,'../prisma':{prisma:{$transaction:async(op:any)=>op(tx)}}});const store=load('lib/rentabilidad/fast-summary-store.ts');
 assert.deepEqual(JSON.parse(JSON.stringify(await store.readFastSummary('2026-11'))),row);assert.equal(statements.filter(s=>s.includes('SELECT payload')).length,1);
 assert.ok(!statements.some(s=>/SELECT.+FROM facturas|SELECT payload FROM rentabilidad_snapshots/.test(s)));
 revision='2';assert.equal(await store.readFastSummary('2026-11'),null);revision='1';row={...row,scope:'b'.repeat(64)};await assert.rejects(()=>store.readFastSummary('2026-11'));
 row=seal(fixture());row.selected.total.income=123;await assert.rejects(()=>store.readFastSummary('2026-11'),/HASH_MISMATCH/);badIdentity=true;await assert.rejects(()=>store.readFastSummary('2026-11'),/IDENTITY_REQUIRED/);
 }finally{for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);}
});

test('publisher uses common revision barrier before CAS, no source LOCK/DML or ISP bypass; dirty rejected',async()=>{
 const previous={...process.env};Object.assign(process.env,{DATABASE_URL:'postgresql://io_staging_finanzas:offline@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',IO_PRODUCTION_READ_ONLY:'0',FINANCE_DEPLOYMENT_READ_ONLY:'0'});
 try {
  const prepared=Array.from({length:12},(_,i)=>{const b=fixture();b.period=`2026-${String(i+1).padStart(2,'0')}`;b.selected=b.months[i];return seal(b);});
  const events:string[]=[],stored=new Map<string,any>();let dirty=false;
  const tx={$queryRawUnsafe:async(sql:string,...args:any[])=>{
   if(sql.includes('current_database'))return [{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'off',isolation:'read committed',replication:'origin'}];
   if(sql.includes('usuarios_admin'))return [{id:3}];
   if(sql.includes('pg_advisory_xact_lock')){events.push('barrier');return [{locked:''}];}
   if(sql.includes('CROSS JOIN LATERAL')){assert.equal(events[0],'barrier');events.push('cas');return [{revision:dirty?'2':'1',id:snapshot.id,version:snapshot.version,hash:snapshot.sourceHash}];}
   if(sql.includes('FROM rentabilidad_public_month_summaries'))return [stored.get(args[2])];
   throw Error('UNREVIEWED_QUERY');
  },$executeRawUnsafe:async(sql:string,...args:any[])=>{
   assert.match(sql,/^INSERT INTO rentabilidad_public_month_summaries/);assert.equal(events.at(-1),'cas');events.push('cache-insert');stored.set(args[2],{payload:JSON.parse(args[9]),hash:args[8]});return 1;
  }};
  const load=loader({'./fast-summary':FastModule,'./bloques-reader':ReaderModule,'./types':TypesModule,'./bloques':BlocksModule,'../prisma':{prisma:{$transaction:async(op:any,options:any)=>{assert.equal(options.isolationLevel,'ReadCommitted');return op(tx);}}}});
  const store=load('lib/rentabilidad/fast-summary-store.ts'),published=await store.publishFastSummaryYear(prepared,3);
  assert.equal(published.ready,true);assert.equal(stored.size,12);assert.equal(events.filter(e=>e==='barrier').length,1);assert.equal(events.filter(e=>e==='cas').length,12);
  dirty=true;stored.clear();events.length=0;await assert.rejects(()=>store.publishFastSummaryYear(prepared,3),/SOURCE_CHANGED/);assert.equal(stored.size,0);
  assert.doesNotMatch(fs.readFileSync(path.join(root,'lib/rentabilidad/fast-summary-store.ts'),'utf8'),/runWithIspSourceWrite|new PrismaClient|LOCK TABLE[^\n]*facturas/);
 }finally{for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);}
});

// Stateful offline hook dispatcher: preserve actual FastSummaryClient event logic
// across rerenders without a DOM, React internals, timers, network or backend.
function clientHarness(initialHash = '#resumen') {
 const slots: any[] = [], effects: Array<() => unknown> = [], requests: Array<{ url: string; options: any; resolve: (value: any) => void }> = [];
 let hook = 0, mounted = false;
 const react = { ...React,
  useState(initial: any) { const i=hook++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],(next:any)=>{slots[i]=typeof next==='function'?next(slots[i]):next;}]; },
  useRef(initial:any) { const i=hook++;if(!(i in slots))slots[i]={current:initial};return slots[i]; },
  useEffect(effect:()=>unknown) { if(!mounted)effects.push(effect); },
 };
 const location={pathname:'/admin/rentabilidad',search:'?month=2026-11',hash:initialHash,assign(){assert.fail('Unexpected full navigation');}};
 const history:string[]=[];
 function Legacy() { return <span>OFFLINE LEGACY</span>; }
 const pass=({children}:any)=><>{children}</>;
 const kit={IoShell:pass,Note:pass,TopBar:({controls,tabs,children}:any)=><header>{controls}{tabs}{children}</header>,Kpis:()=>null,monthLabel:(p:string)=>p};
 // loader already owns a closed import graph; expose only browser/fetch globals
 // through its explicit optional parameter (never globalThis fetch).
 const browser={location,history:{replaceState(_state:any,_unused:string,url:string){history.push(url);location.hash=new URL(url,'https://offline.invalid').hash;}}};
 const fetchDouble=(url:string,options:any)=>new Promise(resolve=>{requests.push({url,options,resolve});});
 const actual=loader({'react':react,'next/dynamic':{__esModule:true,default:()=>Legacy},'@/components/io-ui/kit':kit,
  './CostReviewPanel':{__esModule:true,default:()=>null,CostReviewLink:()=>null},'./StructureGroupPanel':{__esModule:true,default:()=>null},
  './PeriodModeSelector':{__esModule:true,default:()=>null}}, {window:browser,fetch:fetchDouble});
 const Client=actual('app/admin/rentabilidad/FastSummaryClient.tsx').default;
 const summary=seal(fixture()), before=JSON.stringify(summary);
 function render(){hook=0;const tree=Client({initialSummary:summary});mounted=true;return tree;}
 function nodes(tree:any):any[]{if(Array.isArray(tree))return tree.flatMap(nodes);if(!React.isValidElement<any>(tree))return [];return [tree,...nodes(tree.props.children),...nodes(tree.props.tabs),...nodes(tree.props.controls)];}
 function click(view:string){const link=nodes(render()).find(node=>node.type==='a'&&node.props.href===`#${view}`);assert(link,view);assert.notEqual(link.props.disabled,true);assert.notEqual(link.props['aria-disabled'],true);link.props.onClick({preventDefault(){}});}
 return {render,click,requests,effects,Legacy,history,location,summary,before,
  html:()=>renderToStaticMarkup(render()),assertImmutable:()=>assert.equal(JSON.stringify(summary),before),
  async settle(ok=true){const request=requests.at(-1);assert(request);request.resolve({ok,json:async()=>({SYNTH:true,period:'2026-11'})});for(let i=0;i<8;i++)await Promise.resolve();},
 };
}

test('client singlefetch: rapid tabs keep latest desired view while summary remains usable; loaded result reused',async()=>{
 const h=clientHarness();assert.match(h.html(),/Resumen de rentabilidad/);assert.equal(h.requests.length,0);
 h.click('clientes');h.click('meses');h.click('alertas');
 assert.equal(h.requests.length,1);assert.equal(h.requests[0].url,'/api/admin/rentabilidad?month=2026-11&mode=real');
 assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0].options)),{cache:'no-store',credentials:'same-origin'});
 const pending=h.html();assert.match(pending,/Resumen de rentabilidad/);assert.match(pending,/El resumen sigue disponible/);assert.doesNotMatch(pending,/disabled=""|aria-disabled="true"/);
 assert.equal(h.location.hash,'#alertas');await h.settle();const legacy=h.render();assert.equal(legacy.type,h.Legacy);assert.equal(legacy.props.initialView,'alertas');assert.equal(legacy.props.initialReport.SYNTH,true);h.assertImmutable();
});

test('client Resumen during pending fetch cancels auto-navigation, keeps exact summary, and reuses loaded detail later',async()=>{
 const h=clientHarness();const before=h.html();h.click('productos');h.click('resumen');assert.equal(h.location.hash,'#resumen');
 assert.match(h.html(),/Resumen de rentabilidad/);await h.settle();assert.notEqual(h.render().type,h.Legacy);
 // Busy note is gone; the unchanged aggregate tables and summary remain usable.
 assert.equal(h.html(),before);assert.equal(h.requests.length,1);h.click('meses');assert.equal(h.requests.length,1);
 const loaded=h.render();assert.equal(loaded.type,h.Legacy);assert.equal(loaded.props.initialView,'meses');h.assertImmutable();
});

test('client initial detail hash and repeated intent deduplicate; rejected fetch keeps summary and permits retry',async()=>{
 const h=clientHarness('#clientes');h.render();assert.equal(h.requests.length,0);assert.equal(h.effects.length,1);
 h.effects[0]();h.click('estado');assert.equal(h.requests.length,1);await h.settle(false);
 assert.match(h.html(),/No se pudo cargar el detalle/);assert.match(h.html(),/Resumen de rentabilidad/);assert.notEqual(h.render().type,h.Legacy);
 h.click('meses');assert.equal(h.requests.length,2);await h.settle();assert.equal(h.render().props.initialView,'meses');h.assertImmutable();
});
