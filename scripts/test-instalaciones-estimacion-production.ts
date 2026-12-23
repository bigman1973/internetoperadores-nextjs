import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as core from '../lib/rentabilidad/instalaciones-estimacion';
import * as nativeBase from '../lib/rentabilidad/instalaciones-native-base';
import * as rulesRead from '../lib/rentabilidad/instalaciones-estimacion-read';
import * as types from '../lib/rentabilidad/types';
import * as blocks from '../lib/rentabilidad/bloques';
import * as persistence from '../lib/rentabilidad/instalaciones-persistencia';
import * as mayorista from '../lib/rentabilidad/mayorista';
import * as policy from '../lib/area4/policy';
import * as registry from '../lib/area4/section-registry';
import * as requestPolicy from '../lib/area4/request-policy';
import * as publicDto from '../lib/rentabilidad/business-blocks-public-dto';
import * as fast from '../lib/rentabilidad/fast-summary';
import { NextRequest, NextResponse } from 'next/server';
const require=createRequire(import.meta.url);
const env={AREA4_OWNER_USER_ID:'3',DATABASE_URL:'postgresql://postgres:SYNTHETIC@yamanote.proxy.rlwy.net:34880/railway',VERCEL_ENV:'production',RENTABILIDAD_ENABLED:'1',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',NEXTAUTH_SECRET:'synthetic-secret-at-least-32-not-real'};
const canonical=(v:any)=>JSON.parse(JSON.stringify(v));
const realmTypes={...types,sourceHash:(v:any)=>types.sourceHash(canonical(v))};
function loadSource(source:string,imports:Record<string,any>,e:any=env){const m={exports:{} as any};const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;vm.runInNewContext(code,{module:m,exports:m.exports,require:(n:string)=>{
      // Observational dependency only; all original IO and policy assertions remain unchanged.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(n)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} }
if(n in imports)return imports[n];throw Error('UNEXPECTED_IMPORT '+n);},process:{env:e},Buffer,URL,Date,Headers,console:{error(){throw Error('NO_LOG');}},performance,TextDecoder,JSON});return m.exports;}
const load=(file:string,imports:Record<string,any>,e:any=env)=>loadSource(readFileSync(file,'utf8'),imports,e);
function owner(e:any){return {...mayorista,assertMayoristaOwner:(id:number)=>mayorista.assertMayoristaOwner(id,e),assertMayoristaSession:(a:any)=>{if(!a.session?.user||a.session.impersonation||Number(a.session.user.id)!==a.userId)throw new types.RentabilidadError('NATIVE_SESSION',403);mayorista.assertMayoristaOwner(a.userId,e);}};}
function probe(patch:any={}){
 const e={...env,...patch.env};let mode='on',isolation='repeatable read',inserted=0,loads=0,projection='a'.repeat(64);const rows:any[]=[],sqls:string[]=[];
 const q=async(sql:string,...args:any[])=>{sqls.push(sql);
  if(sql.includes('current_database'))return [{db:patch.badDb?'io_staging_finanzas':'railway',usuario:patch.badRole?'reader':'postgres',readonly:patch.badRo?'on':mode,isolation,replication:patch.badReplication?'replica':'origin'}];
  if(sql.includes('usuarios_admin'))return patch.revoked?[]:[{id:3}];
  if(sql.includes('pg_advisory'))return [{}];
  if(sql.includes('stable_key=$1')){assert.equal(args[0],core.INSTALLATION_ESTIMATE_KEY);return rows;}
  throw Error('UNEXPECTED_SQL '+sql);
 };
 const tx={$queryRawUnsafe:q,$executeRawUnsafe:async(sql:string,...args:any[])=>{
  if(sql==='SET TRANSACTION READ ONLY')return 0;
  assert.match(sql,/^INSERT INTO rentabilidad_instalaciones_versiones/);assert.equal(mode,'off');const [_id,key,version,hash,json,actorId]=args;assert.equal(key,core.INSTALLATION_ESTIMATE_KEY);assert.equal(actorId,3);inserted++;rows.unshift({key,version,hash,payload:JSON.parse(json),actorId,createdAt:'2026-12-06T01:58:00Z'});return 1;
 }};
 const rt=load('lib/rentabilidad/instalaciones-runtime.ts',{'./types':realmTypes,'./store':{assertRentabilidadConfiguration:()=>{throw new types.RentabilidadError('STAGING_REQUIRED',404);}},'./mayorista':owner(e),'../prisma':{get prisma(){loads++;return {$transaction:async(fn:any,opt:any)=>{mode=opt.isolationLevel==='Serializable'?'off':'on';isolation=mode==='off'?'serializable':'repeatable read';return fn(tx);}};}}},e);
 const context={installationContext:async()=>({report:{period:'2026-11',mode:'real',monthly:[]},photo:{id:'accepted-production',version:2,hash:'b'.repeat(64)},publicationHead:{id:'publication',version:2},options:{environment:'PRODUCTION',publicYear:{accepted:true},publishedSnapshots:[]}})};
 const store=load('lib/rentabilidad/instalaciones-estimacion-store.ts',{'node:crypto':require('node:crypto'),'./types':realmTypes,'./instalaciones-runtime':rt,'./instalaciones-estimacion':core,'./instalaciones-estimacion-read':rulesRead,'./instalaciones-persistencia':persistence,'./instalaciones-context':context,'./bloques-reader':{readBusinessBlocksSource:async(query:any,_report:any,opts:any)=>{assert.equal(opts.environment,'PRODUCTION');const identity=await query('SELECT current_database() LIMIT 1');assert.equal(identity[0].readonly,opts.expectedReadOnly);assert.equal(core.effectiveInstallationRule(opts.installationRules,'2026-11')?.installationMargins.INSTALACIONES_RESTO,8);return {source:{classificationHash:projection},selected:{blocks:[{id:'INSTALACIONES_PROYECTOS',income:100,cost:92,margin:8}],total:{margin:8,personal:1,afterPersonal:7}}};}}},e);
 return {rt,store,rows,sqls,loads:()=>loads,inserted:()=>inserted,changed:()=>{projection='c'.repeat(64);},env:e};
}
test('Production native store: no implicit activation; SIMULAR no writes; HMAC+CAS appends exact existing reference key',async()=>{
 const p=probe();const before=await p.store.getInstallationRules('2026-11',3);assert.equal(before.history.length,0);assert.equal(before.currentConfig.installationMargins.INSTALACIONES_RESTO,null);
 const preview=await p.store.simulateInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,3);assert.equal(p.inserted(),0);assert.equal(preview.simulation.consolidated.afterPersonal,7);
 const saved=await p.store.saveInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,preview.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',3);assert.equal(saved.version,1);assert.equal(p.inserted(),1);
 assert.ok(p.sqls.some(s=>s.includes('FOR SHARE')));assert.ok(p.sqls.some(s=>s.includes('pg_advisory')));assert.equal((await p.store.getInstallationRules('2026-11',3)).history[0].actorId,3);
 await assert.rejects(()=>p.store.saveInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,preview.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',3),/VERSION_CONFLICT/);assert.equal(p.inserted(),1);
});
test('Production store negatives: runtime/DB/owner revoked/readonly/HMAC/draft/CAS; no client or INSERT on rejected scope',async()=>{
 for(const change of [{VERCEL_ENV:'preview'},{DATABASE_URL:env.DATABASE_URL.replace('/railway','/other')},{DATABASE_URL:env.DATABASE_URL.replace('34880','5432')},{DATABASE_URL:env.DATABASE_URL.replace('postgres:','other:')},{RENTABILIDAD_PRODUCTION_READ_ONLY:'0'},{FINANCE_EXTERNAL_ACTIONS_DISABLED:'0'},{FINANCE_STAGING_SANDBOX:'1'},{AREA4_OWNER_USER_ID:'7'}]){const p=probe({env:change});await assert.rejects(()=>p.store.getInstallationRules('2026-11',3));assert.equal(p.loads(),0);}
 for(const patch of [{badDb:true},{badRole:true},{badReplication:true},{revoked:true}]){const p=probe(patch);await assert.rejects(()=>p.store.getInstallationRules('2026-11',3));assert.equal(p.inserted(),0);}
 for(const name of ['IO_PRODUCTION_READ_ONLY','FINANCE_DEPLOYMENT_READ_ONLY']){const p=probe({env:{[name]:'1'}});await assert.rejects(()=>p.store.saveInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,'a'.repeat(64),'GUARDAR_ESTIMACION_INSTALACIONES',3));assert.equal(p.loads(),0);}
 const p=probe();await assert.rejects(()=>p.store.getInstallationRules('2026-11',4));assert.equal(p.loads(),0);
 const s=await p.store.simulateInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,3);p.changed();await assert.rejects(()=>p.store.saveInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,s.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',3),/PREVIEW_CHANGED/);assert.equal(p.inserted(),0);
 const d=probe();const a=await d.store.simulateInstallationRules('2026-11',core.VICTOR_INSTALLATION_PROPOSAL,0,3);await assert.rejects(()=>d.store.saveInstallationRules('2026-11',{...core.VICTOR_INSTALLATION_PROPOSAL,provenance:'changed'},0,a.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',3));assert.equal(d.inserted(),0);
});
function routeProbe(patch:any={}){
 const p=probe(patch);let services=0,liveReads=0;const session=patch.noSession?null:{user:{id:patch.nonOwner?'4':'3',userType:patch.userType??'admin'},...(patch.acting?{impersonation:{sessionId:'synthetic'}}:{})};
 const auth=load('lib/rentabilidad/auth.ts',{'next-auth':{getServerSession:async()=>session},'next/server':{NextResponse},'next/navigation':{redirect(){throw Error('NO_REDIRECT');}},'@/lib/auth':{authOptions:{}},'./store':{assertRentabilidadReadConfiguration:()=>{p.rt.assertInstallationRuntime();return 'production-read-only';},assertRentabilidadReadIdentity:async()=>{if(patch.badDb)throw Error('DB_WRONG');return 'production-read-only';}},'@/lib/prisma':{prisma:{usuarioAdmin:{findUnique:async()=>{liveReads++;return patch.missingAdmin?null:{activo:patch.active??true,rol:patch.role??'SUPER_ADMIN',roles:['SUPER_ADMIN']};}}}}},p.env);
 const shared={reply:(body:any)=>({status:200,body}),failure:(e:any)=>({status:e.status??400}),readJson:async(req:Request)=>{if(req.headers.get('origin')!==new URL(req.url).origin)throw new types.RentabilidadError('ORIGIN',403);return req.json();}};
 const route=load('app/api/admin/rentabilidad/imputaciones/instalaciones/route.ts',{'next/server':{},zod:require('zod'),'@/lib/rentabilidad/auth':auth,'@/lib/rentabilidad/instalaciones-runtime':p.rt,'@/lib/rentabilidad/types':realmTypes,'@/lib/rentabilidad/instalaciones-estimacion':core,'@/lib/rentabilidad/instalaciones-estimacion-store':Object.fromEntries(['getInstallationRules','simulateInstallationRules','saveInstallationRules'].map(k=>[k,async()=>{services++;return {ok:true};}])),'../../_shared':shared},p.env);
 const req=(body?:any,headers:any={},protocol='https:')=>{const r=new Request(`${protocol}//synthetic.invalid/api/admin/rentabilidad/imputaciones/instalaciones?month=2026-11`,body?{method:'POST',headers:{origin:`${protocol}//synthetic.invalid`,'content-type':'application/json',...headers},body:JSON.stringify(body)}:{headers});Object.defineProperty(r,'nextUrl',{value:new URL(r.url)});return r;};
 return {route,req,services:()=>services,liveReads:()=>liveReads};
}
test('real route + real auth: Production accepted, native owner live; revoked/session/acting/headers/origin/extra DTO/HTTP reject',async()=>{
 const body={action:'SIMULAR',month:'2026-11',config:core.VICTOR_INSTALLATION_PROPOSAL,headVersion:0};
 for(const method of ['GET','POST'] as const){
  for(const [patch,status] of [[{active:false},403],[{role:'ADMIN'},403],[{missingAdmin:true},403],[{nonOwner:true},403],[{acting:true},403],[{noSession:true},401],[{userType:'empleado'},401],[{badDb:true},404]] as const){const p=routeProbe(patch);assert.equal((await p.route[method](p.req(method==='POST'?body:undefined))).status,status);assert.equal(p.services(),0);}
  const p=routeProbe();assert.equal((await p.route[method](p.req(method==='POST'?body:undefined))).status,200);assert.equal(p.services(),1);assert.equal(p.liveReads(),1);
 }
 for(const [b,h,protocol,status] of [[body,{'origin':'https://other.invalid'},'https:',403],[{...body,actorId:3},{},'https:',400],[{...body,config:{...body.config,personal:[]}}, {},'https:',400],[body,{},'http:',403],[body,{'x-io-actor-id':'3'},'https:',403]] as const){const p=routeProbe();assert.equal((await p.route.POST(p.req(b,h,protocol))).status,status);assert.equal(p.services(),0);}
});
const coverage={coveredBaseCents:4000,evidence:'Todos los costes de la parte de venta de cuarenta euros revisados',scope:'ALL_COSTS_OF_SALE_SLICE' as const};
const sale:any={id:'factura:1',nativeId:1,issuedId:'00000000-0000-4000-8000-000000000001',number:'INST26/1',series:'INST',date:'2026-11-10',base:'100.00',total:'121.00',idCliente:100,clientName:'SYNTHETIC',state:'EMITIDA',identityConflict:false};
const purchase:any={id:'p1',provider:'SYNTHETIC',number:'P1',date:'2026-11-01',base:'30.00',state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',copyOfId:null,identityConflict:false,externalDuplicate:false};
const links:any[]=[{id:'l1',purchaseId:'p1',issuedId:sale.issuedId,percentage:'50'},{id:'l2',purchaseId:'p1',issuedId:'other-sale',percentage:'50'}];
function input(patch:any={}):any{return {incomeBasis:'INVOICE_LEDGER_PROVISIONAL',report:{period:'2026-11',mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[],imputaciones:{totals:{poolCents:'100'},blockPools:{ioTelecomCents:'100',draxtonGroupCents:'0'}}}))},sales:[sale],purchases:[purchase],links,contractsByMonth:{},draxtonIds:[],source:{environment:'PRODUCTION',database:'railway',readOnly:true,bookCount:1,bookDateMax:sale.date,relationshipCount:2},...patch};}
test('native partial real matching: 50% of purchase30 = manual15; BASE40 yields70.20; full100 yields15; stale/old links pending',()=>{
 const source={sales:[sale],purchases:[purchase],links};const proof=nativeBase.nativeInstallationCostProof(sale,[purchase],links);assert.equal(proof.valid,true);assert.equal(proof.costCents,1500);
 const d:any={policy:nativeBase.NATIVE_INSTALLATION_BASE_POLICY,saleId:sale.id,coverage,reason:'Synthetic owner decision',sourceFingerprint:proof.fingerprint,actorId:3,actorLabel:'Víctor',simulationToken:'a'.repeat(64),hash:'b'.repeat(64),version:1,createdAt:'2026-12-06T00:58:00Z'};
 const rule={...core.VICTOR_INSTALLATION_PROPOSAL,version:1,actorId:3,createdAt:'2026-12-06T00:58:00Z'};
 const build=(decisions:any[],src=source)=>blocks.buildBusinessBlocks(input({installationRulesByMonth:{'2026-11':rule},installationManualBySale:nativeBase.nativeInstallationManual(src,decisions)}));
 let b=build([d]);assert.equal(b.documents[0].cost,70.2);assert.equal(b.documents[0].knownCost,15);assert.equal(b.selected.total.cost,70.2);assert.equal(b.selected.total.margin,29.8);assert.equal(b.selected.total.afterPersonal,28.8);
 b=build([{...d,coverage:{...coverage,coveredBaseCents:10000}}]);assert.equal(b.documents[0].cost,15);assert.equal(b.documents[0].costStatus,'MANUAL');
 assert.equal(build([]).documents[0].cost,null);assert.equal(build([{...d,sourceFingerprint:'c'.repeat(64)}]).documents[0].cost,null);assert.equal(build([{...d,coverage:null}]).documents[0].cost,null);
 for(const change of [{quality:'PENDIENTE'},{date:'2026-12-01'},{base:'0.00'},{identityConflict:true}])assert.equal(nativeBase.nativeInstallationCostProof(sale,[{...purchase,...change}],links).valid,false);
  assert.equal(nativeBase.nativeInstallationCostProof(sale,[purchase],[...links,{id:'l3',purchaseId:'p1',issuedId:'third',percentage:'1'}]).valid,false);
  const dto=fast.prepareProductionFastSummary(build([d]),{id:'00000000-0000-4000-8000-000000000002',version:1,sourceHash:'a'.repeat(64)},'2','2026-12-06T01:00:00Z');assert.equal(dto.selected.blocks[2].cost,70.2);assert.doesNotMatch(JSON.stringify(dto),/sourceFingerprint|SYNTHETIC|factura:1|actorId|coverage.*evidence/);
});
test('no-rule closed months retain every public field; December is open and YTD excludes it; engine isolates cache',()=>{
 const oldSource=execFileSync('git',['show','25803436d7c7d829557dc5fd278c0747533859be:lib/rentabilidad/bloques.ts'],{encoding:'utf8'});
 const old=loadSource(oldSource,{'../finanzas/monthly-invoicing-core':{isWholesalerClient:(id:any)=>[1969,1851,1967].includes(id)},'./mayorista':mayorista,'./types':realmTypes});
 for(let i=1;i<=12;i++){
  const period=`2026-${String(i).padStart(2,'0')}`;const original=input();original.report.period=period;original.sales=Array.from({length:12},(_,n)=>({...sale,id:`factura:${n+1}`,nativeId:n+1,issuedId:null,date:`2026-${String(n+1).padStart(2,'0')}-10`,base:n%3?'100.07':'-10.00'}));original.links=[];
  const before=old.buildBusinessBlocks(original),after=blocks.buildBusinessBlocks({...original,installationRulesByMonth:Object.fromEntries(original.report.monthly.map((m:any)=>[m.month,null])),installationManualBySale:{}});
  const actual=canonical(publicDto.toBusinessBlocksPublicDTO(after)),previous=canonical(publicDto.toBusinessBlocksPublicDTO(before));
  const {closedThrough,excludedOpenMonths,periodState,...closedYtd}=actual.ytd;
  assert.equal(closedThrough,i===12?'2026-11':period);assert.deepEqual(excludedOpenMonths,i===12?['2026-12']:[]);
  if(i<12){assert.deepEqual(actual.selected,previous.selected);assert.deepEqual(closedYtd,previous.ytd);}
  else{
   assert.equal(actual.selected.periodState.state,'ABIERTO');assert.equal(actual.selected.total.margin,null);assert.equal(actual.selected.total.afterPersonal,null);
   assert.equal(actual.selected.blocks[1].margin,null);assert.equal(periodState.state,'ACUMULADO_CERRADO');
   for(const index of [0,2,3,4])assert.deepEqual(actual.selected.blocks[index],previous.selected.blocks[index]);
   assert.deepEqual(actual.selected.unclassified,previous.selected.unclassified);assert.deepEqual(actual.selected.reconciliation,previous.selected.reconciliation);
   for(const key of ['income','cost','personal'])assert.equal(actual.selected.total[key],previous.selected.total[key]);
   const november=old.buildBusinessBlocks({...original,report:{...original.report,period:'2026-11'}});
   assert.deepEqual(closedYtd,canonical(publicDto.toBusinessBlocksPublicDTO(november).ytd));
  }
 }
 assert.notEqual(old.BUSINESS_BLOCKS_ENGINE,blocks.BUSINESS_BLOCKS_ENGINE);
 const b=blocks.buildBusinessBlocks(input());const row=fast.prepareProductionFastSummary(b,{id:'00000000-0000-4000-8000-000000000002',version:1,sourceHash:'a'.repeat(64)},'2','2026-12-06T01:00:00Z');
 assert.throws(()=>fast.validateFastSummary({...row,engine:old.BUSINESS_BLOCKS_ENGINE}));
 const reader=readFileSync('lib/rentabilidad/fast-summary-production.ts','utf8');assert.match(reader,/engine=\$7/);assert.match(reader,/BUSINESS_BLOCKS_ENGINE,FAST_PRODUCTION_SCHEMA/);
});
test('registered exact routes expose V/E/C, Production available; GUARDAR C never broadens Personal/general rules',()=>{
 for(const path of ['/api/admin/rentabilidad/imputaciones/instalaciones','/api/admin/rentabilidad/instalaciones-base']){const m=registry.area4RegisteredSurface(path,'api')!;assert.equal(m.section.areaCode,'admin.rentabilidad');assert.equal(m.baseline,false);assert.equal(m.surface.availability?.stagingOnly,undefined);assert.deepEqual(requestPolicy.area4RequestCapabilities({path,method:'POST',action:'GUARDAR'}),['lectura','escritura','confirmar']);assert.deepEqual(requestPolicy.area4RequestCapabilities({path,method:'POST',action:'SIMULAR'}),['lectura','escritura']);assert.equal(registry.area4RegisteredSurface(path+'/extra','api'),null);}
 assert.deepEqual(requestPolicy.area4RequestCapabilities({path:'/api/admin/rentabilidad/rules',method:'POST',action:'GUARDAR'}),['lectura','escritura']);
 assert.match(readFileSync('app/api/admin/rentabilidad/imputaciones/route.ts','utf8'),/requireRentabilidadAdmin\(\{write:true\}\)/);
});

test('middleware real Production: anon401; owner exact installation allowed; runtime/acting/revoked/origin/readonly denied',async()=>{
 const paths=['/api/admin/rentabilidad/imputaciones/instalaciones','/api/admin/rentabilidad/instalaciones-base'];
 async function boundary(path:string,patch:any={}){
  const e={...env,...patch.env};const p=probe({env:e});
  const principal=patch.noUser?null:{id:patch.nonOwner?4:3,activo:patch.active??true,rol:patch.role??'SUPER_ADMIN',roles:['SUPER_ADMIN']};
  const token=patch.noSession?null:{id:String(principal?.id??3),userType:'admin',...(patch.acting?{impersonation:{sessionId:'synthetic'}}:{})};
  const source=readFileSync('proxy.js','utf8')+'\nmodule.exports.testBoundary=area4RegisteredAdminApiBoundary;';
  const module=loadSource(source,{'next/server':{NextResponse},'./lib/admin-render-surface':{},'./lib/finanzas/conciliar-runtime':{},'./lib/high-risk-api-policy':{},'./lib/altas/contrato-access':{},'./lib/m365-legacy-policy':{},'next-auth/jwt':{getToken:async()=>token},'@/lib/prisma':{__esModule:true,default:{usuarioAdmin:{findUnique:async()=>principal}}},'@/lib/area4/policy':{...policy,configuredArea4OwnerId:()=>3,isArea4Owner:(p:any)=>p.activo&&p.rol==='SUPER_ADMIN'&&p.id===3},'@/lib/area4/section-registry':registry,'@/lib/area4/request-policy':requestPolicy,'@/lib/rentabilidad/instalaciones-runtime':p.rt},e);
  const req=new NextRequest(`https://synthetic.invalid${path}`,{method:'POST',headers:{'content-type':'application/json',origin:patch.origin??'https://synthetic.invalid'},body:JSON.stringify({action:'SIMULAR'})});
  const response=await module.testBoundary(req);await req.body?.cancel();return response?.status??200;
 }
 for(const path of paths){assert.equal(await boundary(path),200);for(const [patch,status] of [[{noSession:true},401],[{active:false},401],[{nonOwner:true},403],[{role:'ADMIN'},403],[{acting:true},403],[{origin:'https://other.invalid'},403],[{env:{FINANCE_DEPLOYMENT_READ_ONLY:'1'}},403],[{env:{IO_PRODUCTION_READ_ONLY:'1'}},403],[{env:{DATABASE_URL:env.DATABASE_URL.replace('/railway','/other')}},403]] as const)assert.equal(await boundary(path,patch),status);}
 // The global readonly branch remains unchanged, including all non-installation APIs.
 const proxy=readFileSync('proxy.js','utf8');assert.match(proxy,/if \(isMutatingApiMethod && !\(path === '\/api\/admin\/permisos' && request.method === 'POST'\)\)/);
});

test('BASE native store SIMULAR/GUARDAR appends only reference, global matching real, preview/CAS/source rejected; withdraw preserves history',async()=>{
 let readonly='on',head:any=null,inserted=0,source={sales:[sale],purchases:[purchase],links};const history:any[]=[];
 const q=async(sql:string,..._args:any[])=>{
  if(sql.includes("left(stable_key,17)='inst-native-base:'"))return history;
  throw Error('UNEXPECTED_SQL '+sql);
 };
 const tx={$executeRawUnsafe:async(sql:string,...args:any[])=>{
  assert.match(sql,/^INSERT INTO rentabilidad_instalaciones_versiones/);assert.equal(readonly,'off');const [_id,key,version,hash,json,actorId]=args;assert.equal(key,nativeBase.nativeBaseKey(sale.id));assert.equal(actorId,3);inserted++;head={key,version,hash,payload:JSON.parse(json),actorId,createdAt:'2026-12-06T01:00:00Z'};history.unshift(head);return 1;
 }};
 const rule={...core.VICTOR_INSTALLATION_PROPOSAL,version:1,actorId:3,createdAt:'2026-12-06T01:00:00Z'};
 const reader={readBusinessBlocksSource:async(_q:any,_report:any,options:any)=>{assert.equal(options.environment,'PRODUCTION');assert.equal(options.expectedReadOnly,readonly);options.captureNative?.(source);const decisions=options.nativeBaseDecisions??(head?[{...head.payload,version:head.version,hash:head.hash,createdAt:head.createdAt}]:[]);return blocks.buildBusinessBlocks(input({...source,installationRulesByMonth:{'2026-11':rule},installationManualBySale:nativeBase.nativeInstallationManual(source,decisions)}));}};
 const store=load('lib/rentabilidad/instalaciones-native-base-store.ts',{'node:crypto':require('node:crypto'),zod:require('zod'),'./types':realmTypes,'./mayorista':mayorista,'./instalaciones-estimacion':core,'./instalaciones-persistencia':persistence,'./instalaciones-runtime':{installationTransaction:async(actor:number,write:boolean,op:any)=>{assert.equal(actor,3);readonly=write?'off':'on';return op(tx,(sql:string,args:any[]=[])=>q(sql,...args),'PRODUCTION');}},'./instalaciones-context':{installationContext:async()=>({report:{},photo:{id:'accepted-production',version:1,hash:'a'.repeat(64)},publicationHead:{id:'pub',version:1},options:{environment:'PRODUCTION'}})},'./bloques-reader':reader,'./instalaciones-native-base':nativeBase});
 const draft={action:'SIMULAR',month:'2026-11',saleId:sale.id,coverage,reason:'Todos los costes de esta parte revisados por owner',expectedVersion:0,expectedHash:null};
 const initial=await store.getNativeInstallationBase('2026-11',3);assert.equal(initial.candidates[0].eligible,true);assert.equal(initial.history.length,0);
 const preview=await store.simulateNativeInstallationBase(draft,3);assert.equal(preview.simulation.cost,70.2);assert.equal(inserted,0);
 const confirm={...draft,action:'GUARDAR',simulationToken:preview.simulationToken,confirmation:'GUARDAR_BASE_INSTALACIONES'};
 await assert.rejects(()=>store.saveNativeInstallationBase({...confirm,reason:'Different draft reason'},3),/PREVIEW_CHANGED/);assert.equal(inserted,0);
 source={...source,links:links.map(l=>({...l,percentage:l.id==='l1'?'40':'50'}))};await assert.rejects(()=>store.saveNativeInstallationBase(confirm,3),/PREVIEW_CHANGED/);assert.equal(inserted,0);source={sales:[sale],purchases:[purchase],links};
 assert.equal((await store.saveNativeInstallationBase(confirm,3)).version,1);assert.equal(inserted,1);await assert.rejects(()=>store.saveNativeInstallationBase(confirm,3),/VERSION_CONFLICT/);assert.equal(inserted,1);
 const state=await store.getNativeInstallationBase('2026-11',3);assert.equal(state.history.length,1);assert.equal(state.candidates[0].current.coverage.coveredBaseCents,4000);
 const withdraw={...draft,coverage:null,reason:'Retirar acreditacion de venta sin borrar historial',expectedVersion:1,expectedHash:head.hash};const w=await store.simulateNativeInstallationBase(withdraw,3);assert.equal(w.simulation.cost,null);
 await store.saveNativeInstallationBase({...withdraw,action:'GUARDAR',simulationToken:w.simulationToken,confirmation:'GUARDAR_BASE_INSTALACIONES'},3);assert.equal(inserted,2);assert.equal((await store.getNativeInstallationBase('2026-11',3)).history.length,2);
 await assert.rejects(()=>store.simulateNativeInstallationBase({...draft,allocations:[]},3));
});

test('twelve visible monthly installation sums remain exact; closed YTD excludes December once, no personal leak',()=>{
 const rule={...core.VICTOR_INSTALLATION_PROPOSAL,version:1,actorId:3,createdAt:'2026-12-06T01:00:00Z'};
 const sales=Array.from({length:12},(_,i)=>({...sale,id:`factura:${i+1}`,nativeId:i+1,issuedId:null,date:`2026-${String(i+1).padStart(2,'0')}-10`,base:'0.07'}));
 const b=blocks.buildBusinessBlocks(input({report:{...input().report,period:'2026-12'},sales,links:[],purchases:[],installationRulesByMonth:Object.fromEntries(sales.map(s=>[s.date.slice(0,7),rule]))}));
 const closed=b.months.filter(m=>m.periodState?.state!=='ABIERTO');assert.equal(closed.length,11);
 for(const m of b.months){assert.equal(m.blocks[2].cost,0.06);assert.equal(m.blocks[2].margin,0.01);}
 const cost=6*closed.length/100,margin=closed.length/100;
 assert.equal(b.ytd.blocks[2].cost,cost);assert.equal(b.ytd.blocks[2].margin,margin);assert.equal(b.ytd.blocks[2].installationSubgroups?.[1].cost,cost);assert.equal(b.ytd.total.personal,closed.length);assert.equal(b.ytd.total.cost,cost);
 assert.equal(closed.reduce((sum,m)=>sum+Math.round(m.blocks[2].cost!*100),0),Math.round(b.ytd.blocks[2].cost!*100));
});
