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
import * as area5 from './personal-area5-cost';
import * as privateGuards from './private-read';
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
  if(n==='@/lib/prisma')return {prisma:{$queryRaw:async()=>[{db:patch.env?.VERCEL_ENV==='production'?'railway':'io_staging_finanzas',usuario:patch.env?.VERCEL_ENV==='production'?'postgres':'io_staging_finanzas'}],usuarioAdmin:{findUnique:async()=>({rol:role,roles:['SUPER_ADMIN'],activo:!patch.inactive})}}};
  if(n==='./store')return {...store,assertRentabilidadReadConfiguration:()=>store.assertRentabilidadReadConfiguration({...env,...patch.env}),assertRentabilidadConfiguration:()=>store.assertRentabilidadConfiguration({...env,...patch.env}),assertRentabilidadReadIdentity:async()=>store.assertRentabilidadReadConfiguration({...env,...patch.env})};throw Error('UNEXPECTED_AUTH_IMPORT');
 },{...env,...patch.env});
 const route=load('app/api/admin/rentabilidad/imputaciones/route.ts',(n)=>{
  if(n==='next/server')return {};
  if(n==='zod')return local(n);
  if(n==='@/lib/rentabilidad/auth')return {requireRentabilidadAdmin:async(options:any)=>{authCalls++;return auth.requireRentabilidadAdmin(options)}};
  if(n==='@/lib/rentabilidad/types')return types;
  if(n==='@/lib/rentabilidad/imputaciones')return core;
  if(n==='@/lib/rentabilidad/imputaciones-store')return {assertImputacionesRuntime:()=>{const e={...env,...patch.env};store.assertRentabilidadConfiguration(e);if(e.VERCEL_ENV!=='preview'||e.VERCEL_GIT_COMMIT_REF!=='staging')throw new types.RentabilidadError('STAGING',404)},getImputacionesConfig:async()=>{services++;return {month,currentConfig:{people:[]}}},simulateImputaciones:async()=>{services++;return {simulationToken:'a'.repeat(64),simulation:{}}},saveImputaciones:async()=>{services++;return {saved:true}}};
  if(n==='@/lib/rentabilidad/private-read')return {...privateGuards,assertPrivateReadEnvironment:()=>privateGuards.assertPrivateReadEnvironment({...env,...patch.env})};
  if(n==='@/lib/rentabilidad/production-private-readers')return {readPrivateImputacionesConfig:async()=>{services++;return {month,currentConfig:{people:[]}}}};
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
 const statements:string[]=[],writes:string[]=[],versions:any[]=[...(patch.versions??[])],staff=patch.staff??[{id:'synthetic-person',label:'Persona Sintética'}];let snapshotHash='a'.repeat(64);let sourceHash='c'.repeat(64);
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
  if(text.includes('FROM movimientos_bancarios'))return [];
  if(text.includes('FROM personal_contratos_draxton'))return patch.assignments??[];
  if(text.includes('FROM rentabilidad_snapshots'))return [{id:'snap',version:1,sourceHash:snapshotHash,payload:patch.snapshot??{summary:{month:{income:50,margin:30,pending:false,estimatedCost:0}},contracts:[{contractCode:'1',clientCode:'client',product:'Aire Networks',income:5,cost:1,pending:false}]}}];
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
  if(n==='@prisma/client')return {Prisma};if(n==='node:crypto')return local(n);if(n==='./store')return store;if(n==='./types')return {...types,sourceHash:(v:any)=>types.sourceHash(JSON.parse(JSON.stringify(v)))};if(n==='./imputaciones')return core;if(n==='./personal-area5-cost')return area5;if(n==='../prisma')return {prisma:db};throw Error('UNEXPECTED_SERVICE_IMPORT');
 });
 return {service,writes,statements,versions,changeSource:()=>{sourceHash='d'.repeat(64)},changeSnapshot:()=>{snapshotHash='e'.repeat(64)}};
}
// Importes y personas exclusivamente sintéticos: no consulta ni análisis de costes reales.
function draxtonSimulationFixture(consolidated=true) {
 const current=core.canonicalImputacionesConfig({...config,people:[...config.people,{employeeId:'synthetic-unassigned',classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:'100'}]});
 const future=core.canonicalImputacionesConfig({...current,effectiveFrom:'2026-11',people:current.people.map(p=>({...p,monthlyCostCents:'900'}))});
 const versions=[{id:'synthetic-future',version:2,actorId:7,createdAt:new Date('2026-12-02T00:00:00Z'),payload:{config:future,changes:[]}},{id:'synthetic-current',version:1,actorId:7,createdAt:new Date('2026-12-01T00:00:00Z'),payload:{config:current,changes:[]}}];
 const staff=current.people.map(p=>({id:p.employeeId,label:'Persona Sintética'}));
 const assignments=[{id:'synthetic-assignment',employeeId:'synthetic-person',percentage:'50',contractId:'synthetic-draxton',title:'Contrato Sintético',code:'synthetic-draxton',type:'EXTERNALIZACION'}];
 const snapshot={summary:{month:{income:50,margin:30,pending:false,estimatedCost:0},...(consolidated?{consolidated:{income:90,margin:60,state:'REAL'}}:{})},contracts:[{contractCode:'1',clientCode:'client',product:'Aire Networks',income:5,cost:1,pending:false}]};
 const draftCost=(employeeId:string)=>core.canonicalImputacionesConfig({...current,people:current.people.map(p=>p.employeeId===employeeId?{...p,monthlyCostCents:'200'}:p)});
 const poolFor=(draft:typeof current)=>(BigInt(draft.people.find(p=>p.employeeId==='synthetic-person')!.monthlyCostCents!)/BigInt(2)+BigInt(draft.people.find(p=>p.employeeId==='synthetic-unassigned')!.monthlyCostCents!)).toString();
 const fingerprint=(service:any,c:typeof current)=>core.draxtonPersonalCostsFingerprint(service.resolveImputacionesCosts(c,month,[],assignments));
 return {current,snapshot,draftCost,poolFor,fingerprint,probe:()=>{const p=backendProbe({versions,staff,assignments,snapshot});if(consolidated)Object.assign(snapshot,{consolidated:{sourcePrivate:{draxtonPersonalHash:fingerprint(p.service,current)}}});return p;}};
}
function assertSyntheticPoolAndTop10(simulation:any,poolCents:string) {
 assert.equal(simulation.totals.poolCents,poolCents);
 assert.equal(simulation.scopeTotals.incomeCents,'500');
 assert.equal(simulation.scopeTotals.contributionCents,'400');
 assert.equal(simulation.scopeTotals.poolCents,poolCents);
 assert.equal(simulation.scopeTotals.afterPersonalCents,(BigInt(400)-BigInt(poolCents)).toString());
 assert.deepEqual(simulation.top10,[{clientCode:'client',incomeCents:'500',contributionCents:'400',allocatedCents:poolCents,afterPersonalCents:(BigInt(400)-BigInt(poolCents)).toString()}]);
}
const hasDraxtonRecalculationNote=(simulation:any)=>simulation.notes.some((note:string)=>note.startsWith('COSTE_DRAXTON_PENDIENTE_RECALCULO:'));
test('SIMULAR coste Draxton editado con consolidado bloquea margen antiguo menos bolsa y conserva pool/top10',async()=>{
 const f=draxtonSimulationFixture(),p=f.probe(),draft=f.draftCost('synthetic-person'),{simulation}=await p.service.simulateImputaciones(month,draft,7),pool=f.poolFor(draft);
 assert.equal(simulation.state,'PENDIENTE');assert.equal(simulation.totals.incomeCents,'9000');
 assert.equal(simulation.totals.contributionCents,null);assert.equal(simulation.totals.afterPersonalCents,null);assert.equal(simulation.totals.afterMarginPct,null);
 assert.notEqual(simulation.totals.afterPersonalCents,(BigInt(6000)-BigInt(pool)).toString());assert(hasDraxtonRecalculationNote(simulation));
 assertSyntheticPoolAndTop10(simulation,pool);assert.equal(p.writes.length,0);
});
test('SIMULAR misma config vigente Draxton no se bloquea por versión futura ni falso cambio de coste',async()=>{
 const f=draxtonSimulationFixture(),p=f.probe(),{simulation}=await p.service.simulateImputaciones(month,f.current,7),pool=f.poolFor(f.current);
 assert.equal(simulation.state,'ESTIMADO');assert.equal(simulation.totals.incomeCents,'9000');assert.equal(simulation.totals.contributionCents,'6000');
 const after=BigInt(6000)-BigInt(pool);assert.equal(simulation.totals.afterPersonalCents,after.toString());assert.equal(simulation.totals.afterMarginPct,Number((after*BigInt(10000)+BigInt(9000)/BigInt(2))/BigInt(9000))/100);
 assert(!hasDraxtonRecalculationNote(simulation));assertSyntheticPoolAndTop10(simulation,pool);assert.equal(p.writes.length,0);
});
test('SIMULAR cambio de coste no asignado a Draxton mantiene cálculo compatible de bolsa y consolidado',async()=>{
 const f=draxtonSimulationFixture(),p=f.probe(),draft=f.draftCost('synthetic-unassigned'),{simulation}=await p.service.simulateImputaciones(month,draft,7),pool=f.poolFor(draft);
 assert.equal(simulation.state,'ESTIMADO');assert.equal(simulation.totals.incomeCents,'9000');assert.equal(simulation.totals.contributionCents,'6000');
 assert.equal(simulation.totals.afterPersonalCents,(BigInt(6000)-BigInt(pool)).toString());assert.notEqual(simulation.totals.afterMarginPct,null);assert(!hasDraxtonRecalculationNote(simulation));
 assertSyntheticPoolAndTop10(simulation,pool);assert.equal(p.writes.length,0);
});
test('SIMULAR snapshot legacy sin consolidado conserva salida legacy aunque se edite coste Draxton',async()=>{
 const f=draxtonSimulationFixture(false),p=f.probe(),draft=f.draftCost('synthetic-person'),{simulation}=await p.service.simulateImputaciones(month,draft,7),pool=f.poolFor(draft);
 assert.equal(simulation.state,'ESTIMADO');assert.equal(simulation.totals.incomeCents,'5000');assert.equal(simulation.totals.contributionCents,'3000');
 assert.equal(simulation.totals.afterPersonalCents,(BigInt(3000)-BigInt(pool)).toString());assert.notEqual(simulation.totals.afterMarginPct,null);assert(!hasDraxtonRecalculationNote(simulation));
 assertSyntheticPoolAndTop10(simulation,pool);assert.equal(p.writes.length,0);
});
test('SIMULAR snapshot contratado ignora el consolidado aditivo y no activa el bloqueo Draxton',async()=>{
 const f=draxtonSimulationFixture(),draft=f.draftCost('synthetic-person');(f.snapshot as any).mode='contratado';
 const p=f.probe(),{simulation}=await p.service.simulateImputaciones(month,draft,7),pool=f.poolFor(draft);
 assert.equal(simulation.totals.incomeCents,'5000');assert.equal(simulation.totals.contributionCents,'3000');
 assert.equal(simulation.totals.afterPersonalCents,(BigInt(3000)-BigInt(pool)).toString());assert(!hasDraxtonRecalculationNote(simulation));
 assert.equal(p.writes.length,0);
});
test('GUARDAR coste Draxton sin recalcular mantiene el bloqueo al volver a SIMULAR la misma versión',async()=>{
 const f=draxtonSimulationFixture(),p=f.probe(),draft=f.draftCost('synthetic-person');
 const before=await p.service.simulateImputaciones(month,draft,7);
 await p.service.saveImputaciones(month,draft,before.simulationToken,'GUARDAR_IMPUTACIONES',7);
 const pending=await p.service.simulateImputaciones(month,draft,7);
 assert.equal(pending.simulation.state,'PENDIENTE');assert.equal(pending.simulation.totals.afterPersonalCents,null);
 assert.equal(pending.simulation.totals.contributionCents,null);assert.equal(pending.simulation.totals.afterMarginPct,null);
 assert(hasDraxtonRecalculationNote(pending.simulation));assertSyntheticPoolAndTop10(pending.simulation,f.poolFor(draft));
 (f.snapshot as any).consolidated.sourcePrivate.draxtonPersonalHash=f.fingerprint(p.service,draft);
 const rebuilt=await p.service.simulateImputaciones(month,draft,7);
 assert(!hasDraxtonRecalculationNote(rebuilt.simulation));assert.equal(rebuilt.simulation.totals.contributionCents,'6000');
 assert.equal(rebuilt.simulation.totals.afterPersonalCents,(BigInt(6000)-BigInt(f.poolFor(draft))).toString());
 assert.equal(p.writes.length,1);
});
test('SIMULAR consolidado sin huella mensual Draxton mantiene margen pendiente, no asume coste vigente',async()=>{
 const f=draxtonSimulationFixture(),p=f.probe();delete (f.snapshot as any).consolidated.sourcePrivate.draxtonPersonalHash;
 const {simulation}=await p.service.simulateImputaciones(month,f.current,7);
 assert.equal(simulation.state,'PENDIENTE');assert.equal(simulation.totals.afterPersonalCents,null);
 assert(hasDraxtonRecalculationNote(simulation));assert.equal(p.writes.length,0);
});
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

test('Production GET admite SA principal exacto; POST SIMULAR/GUARDAR denegado antes de parsear/servicio',async()=>{
 const env={DATABASE_URL:'postgresql://postgres:fixture@127.0.0.1:1/railway',VERCEL_ENV:'production',FINANCE_STAGING_SANDBOX:'0',RENTABILIDAD_PRODUCTION_READ_ONLY:'1'};
 for(const [role,patch,status] of [['SUPER_ADMIN',{},200],['SUPER_ADMIN',{acting:true},403],['SUPER_ADMIN',{inactive:true},403],['GERENTE',{},403],[null,{},401]] as any[]){const p=routeProbe(role,{...patch,env});assert.equal((await p.route.GET(p.req())).status,status);}
 const p=routeProbe('SUPER_ADMIN',{env});for(const action of ['SIMULAR','GUARDAR'])assert.equal((await p.route.POST(p.req('',{action,month,config}))).status,403);assert.equal(p.count().services,0);
});
