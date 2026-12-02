import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { Prisma } from '@prisma/client';
import * as core from './imputaciones';
import * as types from './types';
import * as store from './store';
const local=createRequire(import.meta.url);
const transpile=(file:string)=>ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const env={DATABASE_URL:'postgresql://io_staging_finanzas:fixture@localhost/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1',NEXTAUTH_SECRET:'synthetic-secret-not-real-minimum32characters'};
const month='2026-10',config=core.canonicalImputacionesConfig({effectiveFrom:month,revenueWeight:100,contractsWeight:0,scope:{telecomIO:true,internetDraxton:true},people:[{employeeId:'synthetic-person',classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:'100'}]});
function load(file:string, requireFn:(n:string)=>any, processEnv:any=env) {
 const mod={exports:{} as any};vm.runInNewContext(transpile(file),{module:mod,exports:mod.exports,require:requireFn,process:{env:processEnv},Buffer,URL,Request,Response,Headers,Date,console:{log(){throw Error('NO_LOGS')},error(){throw Error('NO_LOGS')}}});return mod.exports;
}
const reply=(body:any,status=200)=>({body,status,headers:{'Cache-Control':'private, no-store'}});
function routeProbe(role:string|null,patch:any={}) {
 let services=0,authCalls=0;
 const auth=load('lib/rentabilidad/auth.ts',(n)=>{
  if(n==='next-auth')return {getServerSession:async()=>role?{user:{id:'7',userType:'admin'},...(patch.acting?{impersonation:{sessionId:'synthetic'}}:{})}:null};
  if(n==='next/server')return {NextResponse:{json:(body:any,opt:any)=>({...opt,body})}};
  if(n==='next/navigation')return {redirect(){throw Error('NO_REDIRECT')}};
  if(n==='@/lib/auth')return {authOptions:{}};
  if(n==='@/lib/prisma')return {prisma:{usuarioAdmin:{findUnique:async()=>({rol:role,roles:['SUPER_ADMIN'],activo:!patch.inactive})}}};
  if(n==='./store')return store;throw Error('UNEXPECTED_AUTH_IMPORT');
 },{...env,...patch.env});
 const route=load('app/api/admin/rentabilidad/imputaciones/route.ts',(n)=>{
  if(n==='next/server')return {};
  if(n==='zod')return local(n);
  if(n==='@/lib/rentabilidad/auth')return {requireRentabilidadAdmin:async()=>{authCalls++;return auth.requireRentabilidadAdmin()}};
  if(n==='@/lib/rentabilidad/types')return types;
  if(n==='@/lib/rentabilidad/imputaciones')return core;
  if(n==='@/lib/rentabilidad/imputaciones-store')return {assertImputacionesRuntime:()=>{const e={...env,...patch.env};store.assertRentabilidadConfiguration(e);if(e.VERCEL_ENV!=='preview'||e.VERCEL_GIT_COMMIT_REF!=='staging')throw new types.RentabilidadError('STAGING',404)},getImputacionesConfig:async()=>{services++;return {month,currentConfig:{people:[]}}},simulateImputaciones:async()=>{services++;return {simulationToken:'a'.repeat(64),simulation:{}}},saveImputaciones:async()=>{services++;return {saved:true}}};
  if(n==='../_shared')return {reply,failure:(e:any)=>reply({code:e.code??'INVALID'},e.status??400),readJson:async(req:Request)=>{if(req.headers.get('origin')!==new URL(req.url).origin)throw new types.RentabilidadError('ORIGIN_NOT_ALLOWED',403);return req.json()}};
  throw Error('UNEXPECTED_ROUTE_IMPORT');
 },{...env,...patch.env});
 const req=(path=`?month=${month}`,body?:any,headers:any={})=>{const r=new Request(`https://staging.synthetic.invalid/api/admin/rentabilidad/imputaciones${path}`,body?{method:'POST',headers:{'content-type':'application/json',origin:'https://staging.synthetic.invalid',...headers},body:JSON.stringify(body)}:{headers});Object.defineProperty(r,'nextUrl',{value:new URL(r.url)});return r;};
 return {route,req,count:()=>({services,authCalls})};
}
for(const role of ['SUPER_ADMIN','GERENTE','CONTABILIDAD','COMERCIAL','TECNICO','OPERADOR'])test(`GET datos privados sólo SUPER_ADMIN real vivo, rol ${role}`,async()=>{
 const p=routeProbe(role);const r=await p.route.GET(p.req());assert.equal(r.status,role==='SUPER_ADMIN'?200:403);assert.equal(p.count().services,role==='SUPER_ADMIN'?1:0);assert(!JSON.stringify(r.body).includes('monthlyCostCents'));
});
test('no sesión 401; inactivo/actuando 403; producción/main/DSN404 antes auth',async()=>{
 for(const [role,patch,status] of [[null,{},401],['SUPER_ADMIN',{acting:true},403],['SUPER_ADMIN',{inactive:true},403],['SUPER_ADMIN',{env:{VERCEL_ENV:'production'}},404],['SUPER_ADMIN',{env:{VERCEL_GIT_COMMIT_REF:'main'}},404],['SUPER_ADMIN',{env:{DATABASE_URL:'postgres://postgres@localhost/production'}},404]] as any[]){const p=routeProbe(role,patch),r=await p.route.GET(p.req());assert.equal(r.status,status);assert.equal(p.count().services,0);if(status===404)assert.equal(p.count().authCalls,0);}
});
test('GET rechaza parámetros privados/dobles; headers actuación antes auth',async()=>{
 const p=routeProbe('SUPER_ADMIN');for(const q of [`?month=${month}&monthlyCostCents=1`,`?month=${month}&month=${month}`])assert.equal((await p.route.GET(p.req(q))).status,400);
 const r=await p.route.GET(p.req(`?month=${month}`,undefined,{'x-io-acting-session':'synthetic'}));assert.equal(r.status,403);assert.equal(p.count().services,0);
});
test('POST origin bloquea; DTO percentageDraxton inyectado no llega a servicio; SIMULAR válido',async()=>{
 const p=routeProbe('SUPER_ADMIN'),body={action:'SIMULAR',month,config};
 assert.equal((await p.route.POST(p.req('',body,{origin:'https://foreign.synthetic.invalid'}))).status,403);
 assert.equal((await p.route.POST(p.req('',{...body,config:{...config,people:[{...config.people[0],percentageDraxton:0}]}}))).status,400);
 assert.equal(p.count().services,0);assert.equal((await p.route.POST(p.req('',body))).status,200);assert.equal(p.count().services,1);
});
function backendProbe(patch:any={}) {
 const statements:string[]=[],writes:string[]=[],versions:any[]=[],staff=[{id:'synthetic-person',label:'Persona Sintética'}];let snapshotHash='a'.repeat(64);let sourceHash='c'.repeat(64);
 const query=async(sql:any)=>{
  const text=sql.strings?.join('?')??String(sql);statements.push(text);
  if(text.includes('current_database'))return [{db:'io_staging_finanzas',usuario:'io_staging_finanzas'}];
  if(text.includes('FROM usuarios_admin'))return patch.actorDenied?[]:[{id:7}];
  if(text.includes('pg_advisory'))return [{locked:''}];
  if(text.includes('to_regclass')&&!text.includes('pg_constraint'))return [{available:!patch.tableMissing}];
  if(text.includes('pg_constraint'))return [{definition:"CHECK (kind IN ('imputacionesConfigPrivado','draxtonVacancy'))"}];
  if(text.includes('FROM rentabilidad_versiones_privadas'))return versions;
  if(text.includes('FROM empleados'))return staff;
  if(text.includes('FROM nominas'))return [];
  if(text.includes('FROM personal_contratos_draxton'))return [];
  if(text.includes('FROM rentabilidad_snapshots'))return [{id:'snap',version:1,sourceHash:snapshotHash,payload:{summary:{month:{income:50,margin:30,pending:false,estimatedCost:0}},contracts:[{contractCode:'1',clientCode:'client',product:'Aire Networks',income:5,cost:1,pending:false}]}}];
  if(text.includes('FROM rentabilidad_versiones'))return [{kind:'contract',key:'1',sourceHash,payload:{contractCode:'1',clientCode:'client',product:'Aire Networks',fechaBaja:null}}];
  if(text.includes('FROM rentabilidad_lineas')||text.includes('FROM facturas_recibidas')||text.includes('FROM contratos_draxton')||text.includes('FROM contratos_proveedor_draxton')||text.includes('FROM facturas '))return [];
  throw Error('UNEXPECTED_QUERY');
 };
 const execute=async(sql:any)=>{
  const text=sql.strings?.join('?')??String(sql);statements.push(text);
  if(text.includes('SET TRANSACTION READ ONLY'))return 0;
  if(text.includes('INSERT INTO rentabilidad_versiones_privadas')){writes.push(text);const vals=sql.values;versions.unshift({id:vals[0],version:vals[3],actorId:vals[6],createdAt:new Date('2026-12-02T00:00:00Z'),payload:JSON.parse(vals[5])});return 1;}
  throw Error('UNEXPECTED_WRITE');
 };
 const db={$transaction:async(cb:any)=>cb({$queryRaw:query,$executeRaw:execute})};
 const service=load('lib/rentabilidad/imputaciones-store.ts',(n)=>{
  if(n==='@prisma/client')return {Prisma};if(n==='node:crypto')return local(n);if(n==='./store')return store;if(n==='./types')return {...types,sourceHash:(v:any)=>types.sourceHash(JSON.parse(JSON.stringify(v)))};if(n==='./imputaciones')return core;if(n==='../prisma')return {prisma:db};throw Error('UNEXPECTED_SERVICE_IMPORT');
 });
 return {service,writes,statements,versions,changeSource:()=>{sourceHash='d'.repeat(64)},changeSnapshot:()=>{snapshotHash='e'.repeat(64)}};
}
test('SIMULAR BD mock sólo lectura; GUARDAR append privado; replay no segundo insert',async()=>{
 const p=backendProbe(),s=await p.service.simulateImputaciones(month,config,7);assert.equal(s.simulation.state,'ESTIMADO');assert.equal(p.writes.length,0);assert(p.statements.some(s=>s.includes('SET TRANSACTION READ ONLY')));
 assert.equal(s.simulation.totals.incomeCents,'5000');assert.equal(s.simulation.totals.contributionCents,'3000');assert.equal(s.simulation.totals.afterPersonalCents,'2900');assert.equal(s.simulation.scopeTotals.incomeCents,'500');
 const saved=await p.service.saveImputaciones(month,config,s.simulationToken,'GUARDAR_IMPUTACIONES',7);assert.equal(saved.version,1);assert.equal(p.writes.length,1);
 p.changeSource();const replay=await p.service.saveImputaciones(month,config,s.simulationToken,'GUARDAR_IMPUTACIONES',7);assert.equal(replay.version,1);assert.equal(p.writes.length,1);assert(p.statements.some(s=>s.includes('pg_advisory_xact_lock')));
 assert(!JSON.stringify(saved).includes('synthetic-person'));assert(!JSON.stringify(saved).includes('monthlyCostCents'));
});
test('GUARDAR409 si cambió fuente/snapshot/draft; ninguna escritura',async()=>{
 for(const change of ['source','snapshot','draft']){const p=backendProbe(),s=await p.service.simulateImputaciones(month,config,7);if(change==='source')p.changeSource();if(change==='snapshot')p.changeSnapshot();const c=change==='draft'?core.canonicalImputacionesConfig({...config,people:[{...config.people[0],monthlyCostCents:'200'}]}):config;
 await assert.rejects(()=>p.service.saveImputaciones(month,c,s.simulationToken,'GUARDAR_IMPUTACIONES',7),(e:any)=>e.code==='IMPUTACIONES_TOKEN_CONFLICT'&&e.status===409);assert.equal(p.writes.length,0);}
});
test('tabla privada ausente bloquea guardado 409 pero permite GET/SIMULAR lectura',async()=>{
 const p=backendProbe({tableMissing:true}),s=await p.service.simulateImputaciones(month,config,7);
 await assert.rejects(()=>p.service.saveImputaciones(month,config,s.simulationToken,'GUARDAR_IMPUTACIONES',7),(e:any)=>e.code==='IMPUTACIONES_PRIVATE_SCHEMA_PENDING');assert.equal(p.writes.length,0);
});
test('actor vivo perdido en tx nunca lee costes ni escribe; confirmación incorrecta no abre tx',async()=>{
 const p=backendProbe({actorDenied:true});await assert.rejects(()=>p.service.simulateImputaciones(month,config,7),(e:any)=>e.status===403);assert(!p.statements.some(s=>s.includes('FROM nominas')));assert.equal(p.writes.length,0);
 const q=backendProbe();await assert.rejects(()=>q.service.saveImputaciones(month,config,'a'.repeat(64),'bad',7));assert.equal(q.statements.length,0);
});
