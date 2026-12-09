import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { Prisma } from '@prisma/client';
import { asignarRedPropiaPeriodo } from '../lib/subida-precios/network-allocation';
import * as networkModule from '../lib/subida-precios/network-allocation';
import * as calc from '../lib/subida-precios/calc';
import * as coste from '../lib/subida-precios/coste';
import { defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';
import * as redComponentsModule from '../lib/rentabilidad/red-componentes';
import { sourceHash, RentabilidadError } from '../lib/rentabilidad/types';
import * as redCensusReader from '../lib/rentabilidad/red-census-reader';
import * as redCensusDecision from '../lib/rentabilidad/red-census-decision';
const source=(provider:string,amount:number,status='ESTIMADO',extra:any={})=>({source:'AUTO_LAST_KNOWN_EXTERNAL',provider,amount,status,payer:'Vola',...extra});
const candidate=(key:string,tariff='PERDIU 1',extra:any={})=>({key,contractCode:key,product:'Red propia',active:true,tariff,...extra});
const cents=(n:number)=>Math.round(n*100);
const total=(r:ReturnType<typeof asignarRedPropiaPeriodo>)=>[...r.allocations.values(),r.unallocated].reduce((t,v)=>t+cents(v.real+v.est),0);

test('generic external identities stay separate by supplier/component; unknown supplier stays in balance',()=>{
 const sources=[source('Templus (housing)',10),source('XOC (circuitos)',20),source('RIPE (IPs)',30),source('DE-CIX',40)];
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:0,est:100,sources}],[candidate('1','TRENCALOS 12')],[],1);
 assert.equal(result.allocations.get('1')?.est,60);assert.equal(result.unallocated.est,40);assert.equal(total(result),10000);
 assert(!result.notices.some(n=>n.includes('duplicadas')));
});
test('a documentary reference from a different supplier cannot block a shared generic pool',()=>{
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:0,est:10,sources:[source('Templus',10)]}],[candidate('1','PERDIU 1',{costSources:[{...source('DE-CIX',10),method:'directo documental único'}]})],[],1);
 assert.equal(result.allocations.get('1')?.est,10);assert.equal(result.unallocated.est,0);
});
test('same supplier documentary history without a circuit locator is not redistributed',()=>{
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:0,est:10,sources:[source('Templus',10)]}],[candidate('1','PERDIU 1',{costSources:[{...source('Templus (housing)',10),method:'directo documental único'}]})],[],1);
 assert.equal(result.allocations.get('1')?.est,0);assert.equal(result.unallocated.est,10);
});
test('missing, duplicate and unreconciled monthly source sets stay unallocated',()=>{
 for(const sources of [undefined,[source('Templus',5),source('Templus',5)],[source('Templus',11)]]){
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:0,est:10,sources}],[candidate('1')],[],1);
 assert.equal(result.unallocated.est,10);assert.equal(result.allocations.get('1')?.est,0);assert.equal(total(result),1000);
 }
});
test('unknown IPs block only RIPE; active-only and explicit zero do not consume',()=>{
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:0,est:30,sources:[source('RIPE',10),source('Templus',20)]}],[candidate('1','IP FIJA'),candidate('2','INTERCONEXIÓN DE OPERADOR XOC'),candidate('3','SERVIDOR VIRTUAL',{active:false})],[],1);
 assert.equal(result.allocations.get('1')?.est,20);assert.equal(result.allocations.get('2')?.est,0);assert.equal(result.allocations.get('3')?.est,0);assert.equal(result.unallocated.est,10);
});
test('direct unique circuit overrides weights; conflicting circuit remains unallocated',()=>{
 const rows=[candidate('1','PERDIU 1',{operatorLineId:'circuit-1'}),candidate('2','TRENCALOS 80')];
 const run=(extra:any)=>asignarRedPropiaPeriodo([{month:'2026-11',real:10,est:0,sources:[source('XOC',10,'REAL',extra)]}],rows,[],1);
 assert.equal(run({lineId:'circuit-1'}).allocations.get('1')?.real,10);
 assert.equal(run({lineId:'circuit-1',operatorLineId:'other'}).unallocated.real,10);
});
test('monthly effective configuration and existing divisor retained, without last-month fallback',()=>{
 const config=defaultRedComponentesConfig('2026-02');config.rows=config.rows.map(r=>({...r,templusWeight:r.tariff==='PERDIU1'?3:r.templusWeight}));
 const result=asignarRedPropiaPeriodo([{month:'2026-01',real:10,est:0,sources:[source('Templus',10,'REAL')]},{month:'2026-02',real:10,est:0,sources:[source('Templus',10,'REAL')]}],[candidate('1'),candidate('2','PERDIU 2')],[{kind:'network_components_config',version:1,config}],4);
 assert.equal(result.allocations.get('1')?.real,3.13);assert.equal(result.allocations.get('2')?.real,1.87);assert.equal(total(result),500);
});
test('cent average conserves signed total and estimated separately',()=>{
 for(const value of [0.01,-0.01,1.01,-1.01,100.01,-100.01]){
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:value,est:value,sources:[source('Cogent',value,'REAL'),source('Templus',value)]}],[candidate('a'),candidate('b','PERDIU 2')],[],3);
 assert.equal(total(result),Math.round((2*value/3+Number.EPSILON)*100)||0);
 assert.equal([...result.allocations.values(),result.unallocated].reduce((n,v)=>n+cents(v.est),0),Math.round((value/3+Number.EPSILON)*100)||0);
 }
});
test('duplicate contract/month and invalid divisor are rejected',()=>{
 assert.throws(()=>asignarRedPropiaPeriodo([],[],[],0));
 assert.throws(()=>asignarRedPropiaPeriodo([],[candidate('x'),candidate('x')],[],1));
 assert.throws(()=>asignarRedPropiaPeriodo([{month:'2026-11',real:0,est:0},{month:'2026-11',real:0,est:0}],[],[],1));
});

function datasetModule(stage:boolean,withDect=false,production=false){
 const calls:string[]=[];
 const prisma={$queryRaw:async(query:any)=>{
   const sql=String(query.sql??query.text);calls.push(sql);assert.match(sql,/\bLIMIT\s+\d+/i);assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE)\b/i);
   if(sql.includes('SELECT id, month, version'))return [{id:'SYNTHETIC',month:'2026-11',version:1}];
   if(sql.includes('AS months'))return [{months:[{month:'2026-11',sources:[source('Templus',10,'REAL'),source('XOC',20),source('RIPE',30),source('DE-CIX',40)]}],contracts:[{contractCode:'1'},{contractCode:'2'}]}];
   if(sql.includes('AS c'))return [{c:[{code:'1',client:'Synthetic A',ccode:'A',cif:null,tariff:'TRENCALOS 12',product:'Red propia',active:true,inc:100,speed:12,cost:0,est:0},{code:'2',client:'Synthetic B',ccode:'B',cif:null,tariff:'INTERCONEXIÓN DE OPERADOR XOC',product:'Red propia',active:true,inc:100,speed:0,cost:0,est:0},...(withDect?[{code:'3',client:'Synthetic C',ccode:'C',cif:null,tariff:'TERMINAL IP DECT.',product:'Red propia',active:true,inc:50,speed:0,cost:0,est:0}]:[])]}];
   if(sql.includes('AS m'))return [{m:[{month:'2026-11',product:'Red propia',inc:200,cost:10,est:90}]}];
   if(sql.includes('AS rows'))return [{rows:[]}];
   if(sql.includes('FROM clientes_web')||sql.includes('FROM area2_subida_tipo_cliente'))return [];
   throw Error('Unexpected fixture query');
 }};
 const config=defaultRedComponentesConfig();
 const payload={kind:'network_components_config',policy:'RED_COMPONENTES_PR22_V1',config,actorId:3};
 const versions=[{version:1,hash:sourceHash(payload),payload}];
 let configReads=0,basisReads=0,transactions=0;
 (prisma as any).$transaction=async(fn:any,options:any)=>{
   transactions++;assert.equal(options.isolationLevel,'RepeatableRead');assert.equal(options.timeout,30000);
   return fn({$executeRawUnsafe:async(sql:string)=>{assert.equal(sql,'SET TRANSACTION READ ONLY');return 0;},
     $queryRawUnsafe:async(sql:string)=>{assert(sql.includes('current_database()'));return [{db:'railway',usr:'postgres',ro:'on',isolation:'repeatable read',replication:'origin'}];}});
 };
 const target={exports:{} as any};const filename=path.resolve(__dirname,'../lib/subida-precios/data.ts');
 const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{module:target,exports:target.exports,process:{env:{RENTABILIDAD_ENABLED:'1'}},require(name:string){
   if(name==='@prisma/client')return {Prisma};if(name==='@/lib/prisma')return {prisma};if(name==='./calc')return calc;if(name==='./coste')return coste;
   if(name==='../rentabilidad/bloques-reader')return {businessBlocksStageConfigured:()=>stage};if(name==='./network-allocation')return networkModule;
   if(name==='../rentabilidad/red-componentes')return redComponentsModule;
   if(name==='../rentabilidad/red-census-reader')return redCensusReader;
   if(name==='../rentabilidad/red-census-decision')return redCensusDecision;
   if(name==='../rentabilidad/types')return {sourceHash:(v:any)=>sourceHash(JSON.parse(JSON.stringify(v))),RentabilidadError};
   if(name==='../rentabilidad/red-componentes-production-projection')return {
     productionRedReferences:(v:any[])=>v.map(x=>({...x.payload,version:x.version})),
     productionRedConfig:(v:any[],month:string)=>{assert(v.length);return redComponentsModule.effectiveRedComponentesConfig(v,month);},
   };
   if(name==='../rentabilidad/red-componentes-production')return {redComponentesProductionConfigured:()=>production,
     readProductionRedComponentesVersions:async()=>{configReads++;return versions;},
     readProductionRedComponentesBasis:async(_:any,month:string)=>{
       basisReads++;const sources=[source('Templus',10,'REAL'),source('XOC',20),source('RIPE',30),source('DE-CIX',40)];
       const product={product:'Red propia',costRecurring:10,estimatedCost:90,sources};
       const report={period:month,mode:'real',products:[product],monthly:[{month,products:[{product:'Red propia',costRecurring:10,estimatedCost:90}]}],
         clients:[{clientCode:'A',contracts:[{contractCode:'1',clientCode:'A'}]},{clientCode:'B',contracts:[{contractCode:'2',clientCode:'B'}]}]};
       return {report,head:{revision:'18',id:'synthetic',version:2,hash:'a'.repeat(64)},sourcePin:'b'.repeat(64),reportHash:sourceHash(report)};
     }};
   if(name==='../rentabilidad/red-componentes-store')return {readRedComponentesVersions:async()=>[],networkReferences:()=>[]};
   throw Error('Unexpected fixture module: '+name);
 }},{filename,timeout:5000});return {module:target.exports,calls,get configReads(){return configReads;},get basisReads(){return basisReads;},get transactions(){return transactions;}};
}
test('actual dataset staging path includes real component costs and explicit residual without changing income',async()=>{
 const {module,calls}=datasetModule(true),result=await module.construirDataset('2026-11','2026-11');
 assert.equal(result.contratos.reduce((t:number,c:any)=>t+cents(c.coste),0),10000);assert.equal(result.contratos.reduce((t:number,c:any)=>t+cents(c.ingreso),0),20000);
 const balance=result.contratos.find((c:any)=>c.sinContrato);assert(balance);assert.equal(balance.coste,70);assert.equal(balance.ingreso,0);
 assert(result.contratos.find((c:any)=>c.codigo==='1').coste>0);assert(calls.some(s=>s.includes('AS months')));
});
test('nonconfigured legacy path retains original Mb allocation',async()=>{
  const {module,calls}=datasetModule(false),result=await module.construirDataset('2026-11','2026-11');
 assert.equal(result.contratos.length,2);assert.equal(result.contratos.find((c:any)=>c.codigo==='1').coste,100);assert.equal(result.contratos.find((c:any)=>c.codigo==='2').coste,0);
  assert(!calls.some(s=>s.includes('AS months')));
});
test('DECT staging y Production conservan cuota y escenario completo',async()=>{
  const stage=await datasetModule(true,true).module.construirDataset('2026-11','2026-11');
  const production=await datasetModule(false,true,true).module.construirDataset('2026-11','2026-11');
  const s=stage.contratos.find((c:any)=>c.codigo==='3'),p=production.contratos.find((c:any)=>c.codigo==='3');
  assert.equal(stage.grupos[s.grupo].nombre,'Comunicaciones unificadas');assert.equal(production.grupos[p.grupo].nombre,'Comunicaciones unificadas');
  assert.equal(s.ingreso,p.ingreso);assert.equal(stage.contratos.reduce((n:number,c:any)=>n+cents(c.ingreso),0),production.contratos.reduce((n:number,c:any)=>n+cents(c.ingreso),0));
  assert(stage.meta.avisos.some((a:string)=>a.includes('DECT')));
});
const localCapture='/home/ubuntu/rentabilidad-20261124/privado/20261208-pr22-stage-source.json';
test('authorised local November corpus: all suppliers reconciled and unknown RIPE visible, no DB',{skip:!fs.existsSync(localCapture)},()=>{
 const capture=JSON.parse(fs.readFileSync(localCapture,'utf8'));
 const result=asignarRedPropiaPeriodo([{month:'2026-11',real:capture.red.cost,est:capture.red.estimatedCost,sources:capture.red.sources}],capture.contracts.map((c:any)=>({...c,key:String(c.contractCode),active:c.active===true})),[],1);
 assert.equal(total(result),cents(capture.red.cost+capture.red.estimatedCost));assert.equal(result.unallocated.est,150.15);
 assert.equal([...result.allocations.values()].reduce((n,v)=>n+cents(v.real+v.est),0),283738);assert(!result.notices.some(n=>n.includes('duplicadas')));
});

 test('Production dataset reads all eleven sealed requested bases and matrix once in one RR/RO; no stage source query',async()=>{
   const h=datasetModule(false,true,true),result=await h.module.construirDataset('2026-01','2026-11');
   assert.equal(h.transactions,1);assert.equal(h.configReads,1);assert.equal(h.basisReads,11);
   assert(!h.calls.some(s=>s.includes('AS months')));
   // Existing corpus has only one month: preserve the divisor 1, not requested-month count 11.
   assert.equal(result.contratos.reduce((n:number,c:any)=>n+cents(c.coste),0),110000);
   assert.equal(result.contratos.reduce((n:number,c:any)=>n+cents(c.ingreso),0),25000);
   assert.equal(result.contratos.find((c:any)=>c.sinContrato).coste,770);
   const dect=result.contratos.find((c:any)=>c.codigo==='3');assert.equal(dect.ingreso,50);
   assert.equal(result.grupos[dect.grupo].nombre,'Comunicaciones unificadas');
 });
 test('Production unsupported year and December fail closed, no legacy network allocation',async()=>{
   for(const [from,to] of [['2026-12','2026-12'],['2025-11','2025-11']]){
     const h=datasetModule(false,false,true);
     await assert.rejects(()=>h.module.construirDataset(from,to),(e:any)=>e.code==='SUBIDA_RED_PRODUCTION_PENDING'&&e.status===503);
     assert.equal(h.basisReads,0);
   }
 });

test('Production monthly direct identity uses each sealed base, not the latest census line or last-month metadata',()=>{
 const h=datasetModule(false,false,true);
 const references=[{kind:'network_components_config',version:1,config:defaultRedComponentesConfig()}];
 const evidence=[{month:{month:'2026-10',real:10,est:0,sources:[source('XOC',10,'REAL',{lineId:'old-circuit'})]},contracts:new Map([
   ['1',{contractCode:'1',operatorLineId:'old-circuit'}],['2',{contractCode:'2',operatorLineId:'new-circuit'}]])},
   {month:{month:'2026-11',real:20,est:0,sources:[source('XOC',20,'REAL',{lineId:'old-circuit'})]},contracts:new Map([
   ['1',{contractCode:'1',operatorLineId:'new-circuit'}],['2',{contractCode:'2',operatorLineId:'old-circuit'}]])}];
 const result=h.module.allocateProductionSubidaNetwork(evidence,[candidate('1','PERDIU 1',{operatorLineId:'latest-wrong'}),candidate('2','PERDIU 2')],references,2);
 assert.equal(result.allocations.get('1').real,5);assert.equal(result.allocations.get('2').real,10);assert.equal(result.unallocated.real,0);
});
