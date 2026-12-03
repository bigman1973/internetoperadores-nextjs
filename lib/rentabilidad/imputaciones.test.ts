import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalImputacionesConfig, defaultImputacionesConfig, effectiveImputacionesVersion, calculateImputaciones, imputacionesChanges, imputacionesLinesFromReport, attachImputacionesAggregates, imputacionesPrivateFingerprint, type ImputacionesConfig, type ImputacionesCost, type ImputacionesLine, type ImputacionesVersion } from './imputaciones';
import { assertImputacionesRuntime, signImputacionesToken, equalImputacionesToken, findImputacionesReplay, imputacionesRequestHash, resolveImputacionesCosts, safeChangeFields } from './imputaciones-store';
import { calculateReport } from './report';
// Importes e identidades sintéticos exclusivamente; no leen .env, datos ni sesiones reales.
const month='2026-10', employeeId='synthetic-person';
const config=(patch:any={}):ImputacionesConfig=>canonicalImputacionesConfig({effectiveFrom:month,revenueWeight:50,contractsWeight:50,scope:{telecomIO:true,internetDraxton:true},people:[{employeeId,classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:null}],...patch});
const cost=(patch:any={}):ImputacionesCost=>({employeeId,monthlyCostCents:'1001',costSource:'AREA5',percentageDraxton:0,...patch});
const line=(clientCode:string,patch:any={}):ImputacionesLine=>({key:clientCode,clientCode,incomeCents:'100',contributionCents:'70',contractCount:1,contractsKnown:true,...patch});
const run=(c=config(),costs=[cost()],lines=[line('a'),line('b')])=>calculateImputaciones(c,month,costs,lines);
const sums=(r:ReturnType<typeof run>)=>r.clients.reduce((s,c)=>s+BigInt(c.allocatedCents!),BigInt(0)).toString();
test('defaults tokens exactos únicos; apellidos primero, Lorena y demás estructura',()=>{
 const r=defaultImputacionesConfig([{id:'a',label:'Apellidos David'},{id:'b',label:'Esteve Sintético'},{id:'c',label:'Lorena Sintética'},{id:'d',label:'Davidson Otro'}],month);
 assert.deepEqual(r.people.map(p=>[p.employeeId,p.classification,p.clientsPercentage]),[['a','CLIENTES',100],['b','CLIENTES',100],['c','ESTRUCTURA',0],['d','ESTRUCTURA',0]]);
 const ambiguous=defaultImputacionesConfig([{id:'a',label:'David Uno'},{id:'b',label:'David Dos'}],month);assert(ambiguous.people.every(p=>p.classification==='ESTRUCTURA'));
});
test('rechaza porcentajes Draxton desde request y pesos distintos de 100',()=>{
 assert.throws(()=>config({revenueWeight:40,contractsWeight:40}));
 assert.throws(()=>config({people:[{employeeId,classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:null,percentageDraxton:1}]}));
 assert.throws(()=>config({scope:{telecomIO:true,internetDraxton:true,externalization:true}}));
 assert.throws(()=>config({people:[{employeeId,classification:'ESTRUCTURA',clientsPercentage:1,monthlyCostCents:null}]}));
 assert.throws(()=>config({people:[{employeeId,classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:'-1'}]}));
});
test('vigencia latest <= mes y desempate fecha/id independiente del orden',()=>{
 const v=(id:string,effectiveFrom:string,createdAt:string):ImputacionesVersion=>({id,version:1,createdAt,actorId:1,config:config({effectiveFrom}),changes:[]});
 const rows=[v('a','2026-09','2026-12-01'),v('z','2026-09','2026-12-01'),v('future','2026-11','2026-12-01'),v('earlier','2026-08','2026-12-02')];
 assert.equal(effectiveImputacionesVersion(rows,month)?.id,'z');assert.equal(effectiveImputacionesVersion(rows.reverse(),month)?.id,'z');assert.equal(effectiveImputacionesVersion(rows,'2026-01'),null);
});
test('bolsa conjunta redondeada una vez y restos mayores conservación',()=>{
 const c=config({people:[{employeeId:'a',classification:'CLIENTES',clientsPercentage:50,monthlyCostCents:null},{employeeId:'b',classification:'CLIENTES',clientsPercentage:50,monthlyCostCents:null}]});
 const r=run(c,[cost({employeeId:'a',monthlyCostCents:'1'}),cost({employeeId:'b',monthlyCostCents:'1'})],[line('a'),line('b'),line('c')]);
 assert.equal(r.totals.poolCents,'1');assert.equal(sums(r),'1');assert.equal(r.clients[0].allocatedCents,'1');assert.equal(r.totals.contributionCents,'210');assert.equal(r.totals.afterPersonalCents,'209');
});
for(const [rw,cw] of [[100,0],[0,100],[50,50],[12.5,87.5],[33.33,66.67]])test(`pesos configurables ${rw}/${cw}; exacto signado`,()=>{
 const r=run(config({revenueWeight:rw,contractsWeight:cw}),[cost()],[line('a',{incomeCents:'200'}),line('b',{incomeCents:'-100',contractCount:3})]);
 assert.equal(sums(r),r.totals.poolCents);assert.equal(r.totals.incomeCents,'100');assert.equal(r.totals.contributionCents,'140');
 if(rw===100)assert.equal(r.clients[1].allocatedCents,'-1001');
});
test('eje cero permitido sólo si peso cero; falta dato no se transforma a cero',()=>{
 assert.notEqual(run(config({revenueWeight:0,contractsWeight:100}),[cost()],[line('a',{incomeCents:'0'})]).state,'PENDIENTE');
 assert.equal(run(config(),[cost()],[line('a',{incomeCents:'0'})]).state,'PENDIENTE');
 assert.notEqual(run(config({revenueWeight:100,contractsWeight:0}),[cost()],[line('a',{contractCount:0,contractsKnown:false})]).state,'PENDIENTE');
 assert.equal(run(config(),[cost()],[line('a',{contractsKnown:false})]).state,'PENDIENTE');
 const empty=run(config(),[cost()],[]);assert.equal(empty.state,'PENDIENTE');assert.equal(empty.totals.incomeCents,null);
 assert.equal(run(config(),[cost({monthlyCostCents:null})]).totals.poolCents,null);
 assert.equal(run(config(),[cost({percentageDraxton:null})]).totals.poolCents,null);
});
test('dedup % ya Draxton y sólo resto configurable; MANUAL estimado no real',()=>{
 const r=run(config({people:[{employeeId,classification:'CLIENTES',clientsPercentage:50,monthlyCostCents:'900'}]}),[cost({monthlyCostCents:'1000',percentageDraxton:20,costSource:'MANUAL'})]);
 assert.equal(r.totals.poolCents,'400');assert.equal(r.state,'ESTIMADO');
 assert.equal(run(config(),[cost({alreadyIncludedInScope:true})]).state,'PENDIENTE');
});
test('vacío usa AREA5 exacto; edición SA elige MANUAL estimado desde vigencia, sin alterar nómina',()=>{
 const c=config({people:[{employeeId,classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:'1234'}]});
 const payroll=[{employeeId,cost:'4.21'}],before=structuredClone(payroll);
 assert.equal(resolveImputacionesCosts(c,month,payroll,[])[0].monthlyCostCents,'1234');
 assert.equal(resolveImputacionesCosts(c,month,payroll,[])[0].costSource,'MANUAL');
 assert.deepEqual(payroll,before);
 assert.equal(resolveImputacionesCosts(config(),month,payroll,[])[0].monthlyCostCents,'421');
 assert.equal(resolveImputacionesCosts(config(),month,payroll,[])[0].costSource,'AREA5');
 assert.equal(resolveImputacionesCosts(c,month,[],[])[0].costSource,'MANUAL');
 assert.equal(resolveImputacionesCosts(c,'2026-09',[],[])[0].costSource,'PENDING');
 assert.equal(resolveImputacionesCosts(config(),month,[{employeeId,cost:null}],[])[0].costSource,'PENDING');
 assert.equal(resolveImputacionesCosts(c,month,[],[{id:'x',employeeId,percentage:'17.5',contractId:'g',title:'',code:'',type:''}])[0].percentageDraxton,17.5);
});
test('ámbito mixto: externalización y bajas excluidas, telecom IO e Internet Draxton switches',()=>{
 const report={contracts:[{clientCode:'a',contractCode:'1',product:'Aire Networks',income:1,cost:0,pending:false},{clientCode:'a',contractCode:'2',product:'Servicios IT',income:999,cost:777},{clientCode:'b',contractCode:'3',product:'Draxton telecomunicaciones',description:'Internet FTTO',income:2,cost:1,pending:false}]};
 const contracts=[{clientCode:'a',contractCode:'1',product:'Aire Networks',fechaBaja:null},{clientCode:'a',contractCode:'old',product:'Aire Networks',fechaBaja:'2026-11-01'},{clientCode:'b',contractCode:'3',product:'Draxton telecomunicaciones',description:'Internet FTTO',fechaBaja:null}];
 const r=imputacionesLinesFromReport(report,config(),contracts);assert.equal(r[0].incomeCents,'100');assert.equal(r[0].contractCount,1);assert.equal(r.length,2);
 assert.equal(imputacionesLinesFromReport(report,config({scope:{telecomIO:false,internetDraxton:true}}),contracts).length,1);
});
test('token HMAC compromete draft, coste, vigencias, fuente y head sin incluir salario en claro',()=>{
 const secret='synthetic-secret-for-tests-only-32chars',commitment={config:config(),costs:[cost()],vigencia:'2026-10',source:'a',head:1};
 const token=signImputacionesToken(commitment,secret);assert.match(token,/^[a-f0-9]{64}$/);assert(equalImputacionesToken(token,token));
 for(const field of ['config','costs','vigencia','source','head'])assert(!equalImputacionesToken(token,signImputacionesToken({...commitment,[field]:'changed'},secret)));
 assert(!equalImputacionesToken('bad',token));
});
test('replay exige mismo actor y draft, no crear segunda versión',()=>{
 const c=config(),requestHash=imputacionesRequestHash(month,c,1),simulation=run(),v:ImputacionesVersion={id:'v',version:4,actorId:1,createdAt:'2026-12-01',config:c,changes:[],simulationToken:'a'.repeat(64),requestHash,simulation};
 assert.equal(findImputacionesReplay([v],'a'.repeat(64),requestHash)?.version,4);
 assert.equal(findImputacionesReplay([v],'b'.repeat(64),requestHash),null);
 assert.throws(()=>findImputacionesReplay([v],'a'.repeat(64),imputacionesRequestHash(month,c,2)));
});
test('auditoría sólo campo coste cambiado sin importe; report no salarios ni empleados',()=>{
 const before=config(),after=config({people:[{employeeId,classification:'CLIENTES',clientsPercentage:100,monthlyCostCents:'77777'}]});
 const changes=imputacionesChanges(before,after);assert.deepEqual(changes,[`employee:${employeeId}:costChanged`]);assert(!JSON.stringify(changes).includes('77777'));
 assert.deepEqual(safeChangeFields(['77777',`employee:${employeeId}:costChanged`]),[`employee:${employeeId}:costChanged`]);
 const report:any={clients:[{clientCode:'a',income:1,margin:0.7}],summary:{month:{income:2,margin:1.4}}};attachImputacionesAggregates(report,run());
 const text=JSON.stringify(report);assert(!text.includes(employeeId));assert(!text.includes('monthlyCostCents'));assert(!text.includes('classification'));assert.equal(report.summary.month.margin,1.4);
});
test('staging exacto preview/ref; producción o DSN diferente falla antes de conexión',()=>{
 const env={DATABASE_URL:'postgresql://io_staging_finanzas:fixture@localhost/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_ENABLED:'1'};
 assert.doesNotThrow(()=>assertImputacionesRuntime(env));
 for(const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{DATABASE_URL:'postgresql://postgres@localhost/io_staging_finanzas'},{IO_PRODUCTION_READ_ONLY:'1'},{RENTABILIDAD_ENABLED:'0'}])assert.throws(()=>assertImputacionesRuntime({...env,...patch}));
});
test('wiring cada mes hash cambia con coste; ingreso/coste/contribución previos intactos',()=>{
 const input={contracts:[{contractCode:'1',clientCode:'a',provider:'IO',tariff:'radio',product:'Red propia',price:'1',active:true,fechaBaja:null,startDate:'2026-01-01',speedMbps:1}],lines:[{contractCode:'1',clientCode:'a',date:'2026-10-01',month,concept:'Cuota',baseAmount:'1'}],costs:[],rules:[],references:[]};
 const base=calculateReport(input,month),c=config(),costs=[cost()],extra={imputacionesByMonth:{[month]:{config:c,costs,fingerprint:imputacionesPrivateFingerprint(c,costs)}}},next=calculateReport(input,month,'real',extra);
 assert.equal(next.summary.month.income,base.summary.month.income);assert.equal(next.summary.month.cost,base.summary.month.cost);assert.equal(next.summary.month.margin,base.summary.month.margin);assert.notEqual(next.controls.sourceHash,base.controls.sourceHash);
 assert(!JSON.stringify(next).includes(employeeId));assert(!JSON.stringify(next).includes('monthlyCostCents'));assert(next.monthly.find((m:any)=>m.month===month).imputaciones);
});
test('readInputs main no consulta tabla privada; save sólo privado y sin snapshots/runs',()=>{
 const store=readFileSync('lib/rentabilidad/store.ts','utf8'),privateStore=readFileSync('lib/rentabilidad/imputaciones-store.ts','utf8');
 assert(!store.slice(store.indexOf('export async function readInputs'),store.indexOf('const COMMON_ALIASES')).includes('rentabilidad_versiones_privadas'));
 assert.match(readFileSync('lib/rentabilidad/production-source-read.ts','utf8'),/FROM rentabilidad_versiones WHERE kind IN \('contract'/);
 const save=privateStore.slice(privateStore.indexOf('export async function saveImputaciones'));
 assert.match(save,/INSERT INTO rentabilidad_versiones/);assert(!save.includes('saveSnapshot'));assert(!save.includes('appendRun'));assert(!save.includes('console.'));
});
