import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as core from '../lib/rentabilidad/instalaciones-estimacion';
import * as types from '../lib/rentabilidad/types';
import * as owner from '../lib/rentabilidad/mayorista';
import * as runtime from '../lib/rentabilidad/mayorista-store';
const native=createRequire(import.meta.url);
const env={AREA4_OWNER_USER_ID:'7',DATABASE_URL:'postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',NEXTAUTH_SECRET:'synthetic-secret-32characters-do-not-use-real'};
const config=core.VICTOR_INSTALLATION_PROPOSAL;
function load(file:string,requires:(name:string)=>any,environment:any=env) {
  const m={exports:{} as any};
  const output=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(output,{module:m,exports:m.exports,require:requires,process:{env:environment},Buffer,URL,Date,console:{log(){throw Error('NO_LOGS');}}});return m.exports;
}
function probe(patch:any={}) {
  const rows:any[]=[];const statements:string[]=[];let inserted=0,projection='a'.repeat(64),mode='on',loads=0;
  const contextEnv={...env,...patch.env};
  const query=async(sql:string,...args:any[])=>{
    statements.push(sql);
    if(sql.includes('current_database'))return [{db:patch.badDb?'production':'io_staging_finanzas',usuario:'io_staging_finanzas',readonly:mode}];
    if(sql.includes('usuarios_admin'))return patch.denied?[]:[{id:7}];
    if(sql.includes('pg_advisory'))return [{}];
    if(sql.includes("stable_key=$1")) {assert.equal(args[0],core.INSTALLATION_ESTIMATE_KEY);return rows;}
    if(sql.includes('FROM rentabilidad_snapshots'))return [{id:'synthetic-photo',version:1,hash:'b'.repeat(64),payload:{}}];
    throw Error('UNEXPECTED_SQL '+sql);
  };
  const tx={$queryRawUnsafe:query,$executeRawUnsafe:async(sql:string,...args:any[])=>{
    if(sql==='SET TRANSACTION READ ONLY'){assert.equal(mode,'on');return 0;}
    assert.match(sql,/^INSERT INTO rentabilidad_versiones /);assert.equal(mode,'off');inserted++;
    const [id,key,version,hash,json,actorId]=args;assert.equal(key,core.INSTALLATION_ESTIMATE_KEY);assert.equal(actorId,7);
    rows.unshift({version,hash,payload:JSON.parse(json),actorId,createdAt:'2026-12-05T17:00:00.000Z'});return 1;
  }};
  const store=load('lib/rentabilidad/instalaciones-estimacion-store.ts',name=>{
    if(name==='node:crypto')return native(name);
    if(name==='./types')return {...types,sourceHash:(v:unknown)=>types.sourceHash(JSON.parse(JSON.stringify(v)))};
    if(name==='./instalaciones-estimacion')return core;
    if(name==='./mayorista-store')return {assertMayoristaRuntime:()=>runtime.assertMayoristaRuntime(contextEnv)};
    if(name==='./mayorista')return {assertMayoristaOwner:(id:number)=>owner.assertMayoristaOwner(id,contextEnv)};
    if(name==='../prisma'){loads++;return {prisma:{$transaction:async(fn:any,opt:any)=>{mode=opt.isolationLevel==='Serializable'?'off':'on';return fn(tx);}}};}
    if(name==='./bloques-reader')return {readBusinessBlocksSource:async(q:any,_report:any,versions:any[],expected:string)=>{
      const identity=await q("SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1");assert.equal(identity[0].readonly,expected);assert.equal(expected,mode);
      const current=core.effectiveInstallationRule(versions,'2026-11');assert.ok(current);
      return {source:{classificationHash:projection},selected:{blocks:[{id:'INSTALACIONES_PROYECTOS',cost:92,income:100,margin:8,costLabel:'ESTIMADO (margen 8 %)'}],total:{margin:8,afterPersonal:7}}};
    }};
    throw Error('UNEXPECTED_IMPORT '+name);
  },contextEnv);
  return {store,rows,statements,inserted:()=>inserted,loads:()=>loads,changeSource:()=>{projection='c'.repeat(64);}};
}
test('native rules GET pending; proposal no activation; simulate no write; save owner appends history and serializable CAS',async()=>{
  const p=probe(),before=await p.store.getInstallationRules('2026-11',7);assert.equal(before.currentConfig.installationMargins.INSTALACIONES_RESTO,null);assert.equal(before.history.length,0);assert.equal(before.authorizedProposal.installationMargins.INSTALACIONES_RESTO,8);
  const preview=await p.store.simulateInstallationRules('2026-11',config,0,7);assert.equal(p.inserted(),0);assert.equal(preview.simulation.consolidated.margin,8);
  const saved=await p.store.saveInstallationRules('2026-11',config,0,preview.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',7);assert.equal(saved.version,1);assert.equal(p.inserted(),1);assert.ok(p.statements.some(s=>s.includes('pg_advisory')));
  const after=await p.store.getInstallationRules('2026-11',7);assert.equal(after.headVersion,1);assert.equal(after.currentConfig.effectiveFrom,'2026-01');assert.equal(after.currentConfig.installationMargins.INSTALACIONES_DRAXTON,8);assert.equal(after.history[0].actorId,7);
  await assert.rejects(()=>p.store.saveInstallationRules('2026-11',config,0,preview.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',7),(e:any)=>e.code==='INSTALLATION_ESTIMATE_VERSION_CONFLICT');assert.equal(p.inserted(),1);
});
test('source/draft changed rejects confirmation; no replays/no automatic retries; readonly and actor closed',async()=>{
  for(const kind of ['source','draft']){
    const p=probe(),s=await p.store.simulateInstallationRules('2026-11',config,0,7);if(kind==='source')p.changeSource();
    const draft=kind==='draft'?{...config,installationMargins:{INSTALACIONES_DRAXTON:9,INSTALACIONES_RESTO:8}}:config;
    await assert.rejects(()=>p.store.saveInstallationRules('2026-11',draft,0,s.simulationToken,'GUARDAR_ESTIMACION_INSTALACIONES',7),(e:any)=>e.code==='INSTALLATION_ESTIMATE_PREVIEW_CHANGED');assert.equal(p.inserted(),0);
  }
  let p=probe({env:{FINANCE_DEPLOYMENT_READ_ONLY:'1'}});await assert.rejects(()=>p.store.saveInstallationRules('2026-11',config,0,'a'.repeat(64),'GUARDAR_ESTIMACION_INSTALACIONES',7),(e:any)=>e.status===403);assert.equal(p.loads(),0);
  p=probe();await assert.rejects(()=>p.store.simulateInstallationRules('2026-11',config,0,8),(e:any)=>e.status===403);assert.equal(p.loads(),0);
  for(const patch of [{env:{VERCEL_ENV:'production'}},{env:{VERCEL_GIT_COMMIT_REF:'main'}},{env:{DATABASE_URL:'postgres://root@production/prod'}}]){p=probe(patch);await assert.rejects(()=>p.store.getInstallationRules('2026-11',7));assert.equal(p.loads(),0);}
  p=probe({denied:true});await assert.rejects(()=>p.store.getInstallationRules('2026-11',7));assert.equal(p.inserted(),0);
});
function routeProbe(patch:any={}) {
  let services=0,authCalls=0,liveReads=0;const contextEnv={...env,...patch.env};
  const session=patch.noSession?null:{user:{id:patch.nonOwner?'8':'7',userType:patch.userType??'admin'},...(patch.acting?{impersonation:{sessionId:'synthetic'}}:{})};
  const liveAuth=patch.liveAuth?load('lib/rentabilidad/auth.ts',n=>{
    if(n==='next-auth')return {getServerSession:async()=>session};
    if(n==='next/server')return {NextResponse:{json:(body:any,options:any)=>({body,...options})}};
    if(n==='next/navigation')return {redirect(){throw Error('UNEXPECTED_REDIRECT');}};
    if(n==='@/lib/auth')return {authOptions:{}};
    if(n==='./store')return {assertRentabilidadConfiguration:()=>runtime.assertMayoristaRuntime(contextEnv)};
    if(n==='@/lib/prisma')return {prisma:{usuarioAdmin:{findUnique:async(args:any)=>{
      liveReads++;assert.equal(args.where.id,patch.nonOwner?8:7);assert.deepEqual(Object.keys(args.select).sort(),['activo','rol','roles']);
      return patch.missingAdmin?null:{activo:patch.active??true,rol:patch.role??'SUPER_ADMIN',roles:['SUPER_ADMIN']};
    }}}};
    throw Error('UNEXPECTED_AUTH_IMPORT '+n);
  },contextEnv):null;
  const route=load('app/api/admin/rentabilidad/imputaciones/instalaciones/route.ts',n=>{
    if(n==='next/server')return {};if(n==='zod')return native(n);
    if(n==='@/lib/rentabilidad/types')return types;if(n==='@/lib/rentabilidad/instalaciones-estimacion')return core;
    if(n==='@/lib/rentabilidad/imputaciones-store')return {assertImputacionesRuntime:()=>runtime.assertMayoristaRuntime(contextEnv)};
    if(n==='@/lib/rentabilidad/auth')return {requireRentabilidadAdmin:async()=>{authCalls++;return liveAuth?liveAuth.requireRentabilidadAdmin():patch.noSession?{error:{status:401}}:{userId:patch.nonOwner?8:7,session};}};
    if(n==='@/lib/rentabilidad/mayorista')return {assertMayoristaSession:(a:any)=>{if(a.session.impersonation)throw new types.RentabilidadError('NO_ACTING',403);owner.assertMayoristaOwner(a.userId,contextEnv);}};
    if(n==='@/lib/rentabilidad/instalaciones-estimacion-store')return Object.fromEntries(['getInstallationRules','simulateInstallationRules','saveInstallationRules'].map(k=>[k,async()=>{services++;return {ok:true};}]));
    if(n==='../../_shared')return {reply:(body:any)=>({status:200,body}),failure:(e:any)=>({status:e.status??400}),readJson:async(req:Request)=>{if(req.headers.get('origin')!==new URL(req.url).origin)throw new types.RentabilidadError('ORIGIN',403);return req.json();}};
    throw Error('UNEXPECTED_ROUTE_IMPORT '+n);
  },contextEnv);
  const request=(body?:any,headers:any={})=>{const r=new Request('https://synthetic.invalid/api/admin/rentabilidad/imputaciones/instalaciones?month=2026-11',body?{method:'POST',headers:{origin:'https://synthetic.invalid',...headers},body:JSON.stringify(body)}:{headers});Object.defineProperty(r,'nextUrl',{value:new URL(r.url)});return r;};
  return {route,request,services:()=>services,authCalls:()=>authCalls,liveReads:()=>liveReads};
}
test('real route requires owner native identity, no acting/session injection, stage before auth, strict DTO and same origin',async()=>{
  for(const [patch,status] of [[{nonOwner:true},403],[{acting:true},403],[{noSession:true},401],[{env:{VERCEL_ENV:'production'}},404]] as const){const p=routeProbe(patch),r=await p.route.GET(p.request());assert.equal(r.status,status);assert.equal(p.services(),0);if(status===404)assert.equal(p.authCalls(),0);}
  const p=routeProbe();assert.equal((await p.route.GET(p.request(undefined,{'x-io-actor-id':'7'}))).status,403);assert.equal(p.authCalls(),0);
  const body={action:'SIMULAR',month:'2026-11',config,headVersion:0};
  assert.equal((await p.route.POST(p.request(body,{origin:'https://other.invalid'}))).status,403);
  assert.equal((await p.route.POST(p.request({...body,actorId:7}))).status,400);
  assert.equal((await p.route.POST(p.request({...body,config:{...config,installationMargins:{INSTALACIONES_DRAXTON:101,INSTALACIONES_RESTO:8}}}))).status,400);
  assert.equal(p.services(),0);assert.equal((await p.route.POST(p.request(body))).status,200);assert.equal(p.services(),1);
});

test('registered installation API uses real live native SUPER_ADMIN auth; revoked/role/acting/non-owner remain closed',async()=>{
  const body={action:'SIMULAR',month:'2026-11',config,headVersion:0};
  for(const method of ['GET','POST'] as const){
    for(const [patch,status,reads] of [[{active:false},403,1],[{role:'ADMIN'},403,1],[{missingAdmin:true},403,1],[{nonOwner:true},403,1],[{acting:true},403,0],[{noSession:true},401,0],[{userType:'empleado'},401,0]] as const){
      const p=routeProbe({liveAuth:true,...patch});
      assert.equal((await p.route[method](p.request(method==='POST'?body:undefined))).status,status);
      assert.equal(p.services(),0);assert.equal(p.liveReads(),reads);
    }
    const p=routeProbe({liveAuth:true});assert.equal((await p.route[method](p.request(method==='POST'?body:undefined))).status,200);
    assert.equal(p.services(),1);assert.equal(p.liveReads(),1);
  }
});
