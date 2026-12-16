import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { sourceHash, RentabilidadError } from '../lib/rentabilidad/types';
import * as red from '../lib/rentabilidad/red-componentes';

const root=path.resolve(__dirname,'..'),native=createRequire(path.join(root,'package.json'));
const plain=(v:any)=>JSON.parse(JSON.stringify(v));
const h={revision:'18',id:'00000000-0000-4000-8000-000000000001',version:2,hash:'a'.repeat(64)};
const pin='b'.repeat(64),stamp='2026-12-08T18:30:00.000Z';
const config=()=>red.defaultRedComponentesConfig('2026-01');
type FixtureProduct = {
  product: string; income: number; cost: number | null;
  sources: { source: string; amount: number; sourceId?: number; provider?: string; status?: string }[];
  contracts?: number; rawIncome?: number; incomeRecurring?: number; incomeIT?: number; incomeOneOff?: number;
  contractedIncome?: number; rawContractedIncome?: number; forecastIncome?: number;
  rawCost?: number; estimatedCost?: number; rawEstimatedCost?: number; contractedCost?: number;
  contractedCostPending?: boolean; pending?: boolean;
};
function history(c=config(),version=1){const payload={policy:red.RED_COMPONENTES_SCHEMA,kind:'network_components_config',config:c,actorId:3};return [{version,hash:sourceHash(payload),payload}];}
function fixture(period='2026-11') {
  const sources=[{source:'invoice',sourceId:1,provider:'COGENT',amount:30,status:'REAL'},{source:'external',sourceId:2,provider:'TEMPLUS',amount:10,status:'ESTIMADO'}];
  const rows=[{contractCode:'1',clientCode:'A',product:'Red propia',tariff:'PERDIU 1',active:true,income:100,rawIncome:100,incomeIT:0,incomeOneOff:0,contractedIncome:120,rawContractedIncome:120,forecastIncome:120,cost:30,rawCost:30,estimatedCost:10,rawEstimatedCost:10,contractedCost:12,contractedCostPending:false,margin:70,costSources:sources.map(s=>({...s,method:'Mb contratados'}))},
    {contractCode:'2',clientCode:'B',product:'Red propia',tariff:'TERMINAL IP DECT.',active:true,income:7,rawIncome:7,incomeIT:0,incomeOneOff:0,contractedIncome:50,rawContractedIncome:50,forecastIncome:50,cost:0,rawCost:0,estimatedCost:0,rawEstimatedCost:0,contractedCost:0,contractedCostPending:false,costSources:[]}];
  const products:FixtureProduct[]=[{product:'Red propia',contracts:2,income:107,rawIncome:107,incomeRecurring:107,incomeIT:0,incomeOneOff:0,contractedIncome:170,rawContractedIncome:170,forecastIncome:170,cost:30,rawCost:30,estimatedCost:10,contractedCost:12,contractedCostPending:false,sources},
    {product:'Dominios',income:-1.23,cost:null,pending:true,sources:[]},{product:'Draxton telecomunicaciones',income:123.456,cost:40,sources:[{source:'original',amount:40}]}];
  return {period,mode:'real',generatedAt:stamp,products,clients:rows.map(r=>({clientCode:r.clientCode,income:r.income,cost:r.cost,estimatedCost:r.estimatedCost,contracts:[r]})),
    monthly:[{month:period,products:products.map(({sources,...p})=>p)}],summary:{month:{income:229.226,cost:null},ytd:{income:1095847.75,margin:319702.57,after:225238.97}},
    businessBlocks:{engine:'synthetic',period,blocks:[{key:'IO',income:1095847.75}]},consolidated:{income:1095847.75},controls:{sourceHash:'c'.repeat(64)}};
}
function harness(){
  let versions=history(),basis:any,reads=0,basisReads=0,modeCalls=0,adapter:any;
  const calls:any[]=[];const tx={$queryRawUnsafe:async(sql:string,...args:any[])=>{calls.push({sql,args});return [];}};
  const cache=new Map<string,any>();
  function load(relative:string):any{
    if(cache.has(relative))return cache.get(relative).exports;
    assert(['lib/rentabilidad/red-componentes-production-projection.ts','lib/rentabilidad/detail-cache.ts','lib/rentabilidad/detail-package-normalization.ts','lib/rentabilidad/presentation.ts','lib/rentabilidad/red-componentes-production-source.ts','lib/rentabilidad/red-cost-presentation.ts','lib/rentabilidad/red-census-reader.ts','lib/rentabilidad/red-census-decision.ts'].includes(relative));
    const module={exports:{} as any};cache.set(relative,module);
    const code=ts.transpileModule(fs.readFileSync(path.join(root,relative),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,Buffer,Date,require(name:string){
      if(name==='node:util')return native(name);if(name==='zod')return native(name);
      if(name==='./types')return {sourceHash:(v:any)=>sourceHash(plain(v)),RentabilidadError};
      if(name==='./red-componentes')return red;
      if(name==='./bloques')return {BUSINESS_BLOCKS_ENGINE:'synthetic'};
      if(name==='./red-componentes-production')return {
        readProductionRedComponentesVersions:async(q:any)=>{reads++;await q('SELECT matrix_fixture LIMIT 1');return plain(versions);},
        readProductionRedComponentesBasis:async(q:any,period:string)=>{basisReads++;assert.equal(period,basis.report.period);await q('SELECT real_basis_fixture LIMIT 1');return plain(basis);},
      };
      if(name==='./report')return {applyReportMode:(report:any,mode:string)=>{
        modeCalls++;assert.equal(mode,'contratado');assert.equal(report.mode,'real');if(adapter)return adapter(report,mode);
        const map=(r:any)=>({...r,actualIncome:r.income,income:r.contractedIncome,rawIncome:r.rawContractedIncome,contractedBasis:true});
        const {consolidated,businessBlocks,...rest}=report;
        return {...rest,mode:'contratado',products:report.products.map(map),clients:report.clients.map((c:any)=>({...c,contracts:c.contracts.map(map)})),summary:{signed:true},monthly:report.monthly.map((m:any)=>({...m,products:m.products.map(map)}))};
      }};
      if(name.startsWith('.'))return load(path.relative(root,path.resolve(root,path.dirname(relative),name))+'.ts');
      throw Error('FORBIDDEN_MODULE '+name);
    }},{filename:relative});return module.exports;
  }
  const projection=load('lib/rentabilidad/red-componentes-production-projection.ts');
  return {projection,tx,calls,get reads(){return reads;},get basisReads(){return basisReads;},get modeCalls(){return modeCalls;},set versions(v:any){versions=v;},set basis(v:any){basis=v;},set adapter(v:any){adapter=v;}};
}
const context=(report:any,mode:any='real')=>({head:h,sourcePin:pin,reportHash:sourceHash(plain(report)),mode,period:report.period});
const pending=(e:any)=>e instanceof RentabilidadError&&e.code==='RED_COMPONENTES_PRODUCTION_PENDING'&&e.status===503;

function componentBase(provider:string,amount:number,documentary:any={}){
  const base=fixture('2026-10'),source={source:'invoice',sourceId:1,provider,amount,status:'REAL',payer:'IO',allocation:'MB',...documentary};
  const rows=base.clients.map((client,i)=>({...client.contracts[0],tariff:i===0?'PERDIU 1':'TRENCALOS 12',operatorLineId:`linea-${i+1}`,
    income:100,rawIncome:100,cost:i===0?amount:0,rawCost:i===0?amount:0,estimatedCost:0,rawEstimatedCost:0,
    margin:100-(i===0?amount:0),costSources:i===0?[{...source}]:[]}));
  base.clients=rows.map(r=>({clientCode:r.clientCode,income:r.income,cost:r.cost,estimatedCost:r.estimatedCost,contracts:[r]}));
  base.products[0]={...base.products[0],income:200,rawIncome:200,cost:amount,rawCost:amount,estimatedCost:0,rawEstimatedCost:0,sources:[source]};
  base.monthly=[{month:base.period,products:base.products.map(({sources,...p})=>p)}];
  return base;
}

test('REAL overlay detached, preserves certified financials and unrelated products, re-seals derived identity and public DTO',async()=>{
  const a=harness(),base=fixture(),before=plain(base);
  const r=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,context(base));
  assert.equal(a.reads,1);assert.equal(a.basisReads,0);assert.equal(a.modeCalls,0);
  assert.deepEqual(base,before);assert.deepEqual(plain(r.report.summary),before.summary);assert.deepEqual(plain(r.report.businessBlocks),before.businessBlocks);
  assert.deepEqual(plain(r.report.consolidated),before.consolidated);
  for(const name of ['Dominios','Draxton telecomunicaciones'])assert.deepEqual(plain(r.report.products.find((p:any)=>p.product===name)),before.products.find(p=>p.product===name));
  assert.equal(r.report.products.find((p:any)=>p.product==='Comunicaciones unificadas').income,7);
  const redProduct=r.report.products.find((p:any)=>p.product==='Red propia');assert.equal(redProduct.income,100);
  for(const part of redProduct.redComponentes.sourceParts)assert.equal(part.allocated+part.unallocated,part.amount);
  assert.equal(redProduct.redComponentes.unallocatedReal,0);assert.equal(redProduct.redComponentes.unallocatedEstimated,0);
  assert.equal(r.baseReportHash,sourceHash(base));assert.notEqual(r.reportHash,r.baseReportHash);assert.equal(r.reportHash,sourceHash(plain(r.report)));
  assert.equal(r.report.controls.sourceHash,r.derivedSourceHash);assert.equal(r.report.controls.redComponentesProductionProjection.baseReportHash,r.baseReportHash);
  assert.doesNotMatch(JSON.stringify(r.report),/"(?:config|configuration|simulationToken|requestHash|actorName)"/);
  r.report.summary.month.income=0;assert.deepEqual(base,before);
});
test('config changes refresh derived identity without altering sealed base hash; annual optional history avoids a second read',async()=>{
  const a=harness(),base=fixture(),one=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,context(base),history());
  const c=config();c.rows=c.rows.map(r=>({...r,templusWeight:r.tariff==='PERDIU1'?4:r.templusWeight}));
  const two=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,context(base),history(c,2));
  assert.equal(a.reads,0);assert.equal(one.baseReportHash,two.baseReportHash);assert.notEqual(one.derivedSourceHash,two.derivedSourceHash);
});
test('explicit Production opt-in/config changes derivedSourceHash only, with effective policy separate from audit/history commitments',async()=>{
  const a=harness(),base=componentBase('TEMPLUS',10),before=plain(base),versions=history();
  const project=(v:any[])=>a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,context(base),v);
  const costs=(r:any)=>plain(r.report.clients.flatMap((c:any)=>c.contracts).map((r:any)=>r.cost));
  const one=await project(versions),again=await project(versions);
  assert.notEqual(one.derivedSourceHash,base.controls.sourceHash);assert.notEqual(one.derivedSourceHash,pin);
  assert.equal(again.derivedSourceHash,one.derivedSourceHash);assert.equal(again.reportHash,one.reportHash);assert.deepEqual(costs(one),[5,5]);
  const effectiveHash=one.report.controls.redComponentesProductionProjection.effectiveConfigHash;
  assert.equal(effectiveHash,sourceHash(red.canonicalRedComponentesConfig(config())));
  const changed=config();changed.rows=changed.rows.map(r=>r.tariff==='PERDIU1'?{...r,templusWeight:3}:r);
  const two=await project(history(changed,2));
  assert.notEqual(two.derivedSourceHash,one.derivedSourceHash);assert.notEqual(two.report.controls.redComponentesProductionProjection.effectiveConfigHash,effectiveHash);
  assert.deepEqual(costs(two),[7.5,2.5]);
  const audit=plain(versions);audit[0].payload.actorId=7;audit[0].hash=sourceHash(audit[0].payload);
  // Production intentionally seals the latest append-only head as well as the
  // effective policy. Audit/version/future edits may re-seal identity, never economics.
  for(const v of [[{...versions[0],version:18}],audit,[...versions,...history({...config(),effectiveFrom:'2027-01'},19)]]){
    const result=await project(v);
    assert.notEqual(result.derivedSourceHash,one.derivedSourceHash);assert.deepEqual(costs(result),[5,5]);
    assert.equal(result.report.controls.redComponentesProductionProjection.effectiveConfigHash,effectiveHash);
    assert.deepEqual(plain(result.report.products),plain(one.report.products));assert.deepEqual(plain(result.report.clients),plain(one.report.clients));
    assert.equal(result.baseReportHash,context(base).reportHash);assert.deepEqual(plain(result.report.summary),before.summary);
  }
  for(const result of [one,two]){
    assert.equal(result.baseReportHash,context(base).reportHash);assert.equal(result.sourcePin,pin);
    assert.equal(result.report.controls.sourceHash,result.derivedSourceHash);assert.equal(result.reportHash,sourceHash(plain(result.report)));assert.equal(result.parityHash,result.reportHash);
    assert.deepEqual(plain(result.report.summary),before.summary);assert.deepEqual(plain(result.report.businessBlocks),before.businessBlocks);
  }
  assert.deepEqual(base,before);assert.equal(a.reads,0);assert.equal(a.basisReads,0);assert.equal(a.modeCalls,0);assert.equal(a.calls.length,0);
});
test('real Production overlay retains exact Templus weights, directLineId/aliases, signed amounts and contradictory documentary residuals',async()=>{
  const a=harness();
  for(const amount of [10,-10])for(const documentary of [null,{identificadorLineaOperador:'linea-1'},{operatorIdentifier:'linea-1'},{directLineId:'linea-1'}]){
    const base=componentBase(documentary?'XOC':'TEMPLUS',amount,documentary??{}),before=plain(base);
    const result=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,context(base),history());
    const rows=result.report.clients.flatMap((c:any)=>c.contracts),product=result.report.products.find((p:any)=>p.product==='Red propia'),part=product.redComponentes.sourceParts[0];
    assert.deepEqual(plain(rows.map((r:any)=>r.cost)),documentary?[amount,0]:[amount/2,amount/2]);
    assert.deepEqual(plain(rows.map((r:any)=>r.rawCost)),documentary?[amount,0]:[amount/2,amount/2]);
    assert.equal(part.amount,amount);assert.equal(part.allocated,amount);assert.equal(part.unallocated,0);
    assert.equal(part.component,documentary?'XOC':'TEMPLUS');assert.equal(part.weightBasis,documentary?'documentaryIdentity':'templusWeight');
    assert.equal(rows[0].costSources[0].component,part.component);assert.equal(rows[0].costSources[0].weightBasis,part.weightBasis);
    if(documentary)for(const [alias,value]of Object.entries(documentary))assert.equal(rows[0].costSources[0][alias],value);
    for(const field of ['income','rawIncome','cost','rawCost','estimatedCost','rawEstimatedCost'])assert.equal(product[field],base.products[0][field]);
    assert.deepEqual(plain(product.sources),before.products[0].sources);assert.deepEqual(plain(rows.map((r:any)=>r.income)),[100,100]);
    assert.deepEqual(plain(result.report.summary),before.summary);assert.deepEqual(plain(result.report.businessBlocks),before.businessBlocks);assert.deepEqual(base,before);
    if(documentary)for(const patch of [{lineId:'otra'},{operatorLineIdConflict:true},{directContract:'2'}]){
      const conflict=componentBase('XOC',amount,{...documentary,...patch});
      const rejected=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,conflict,context(conflict),history());
      const p=rejected.report.products.find((p:any)=>p.product==='Red propia');
      assert.deepEqual(plain(rejected.report.clients.flatMap((c:any)=>c.contracts).map((r:any)=>r.cost)),[0,0]);
      assert.equal(p.cost,amount);assert.equal(p.redComponentes.allocatedReal,0);assert.equal(p.redComponentes.unallocatedReal,amount);assert.equal(p.unallocatedCost,amount);
      assert.deepEqual(plain(rejected.report.summary),plain(conflict.summary));
    }
  }
  assert.equal(a.reads,0);assert.equal(a.basisReads,0);assert.equal(a.modeCalls,0);assert.equal(a.calls.length,0);
});
test('absent, future, malformed and hash-invalid policies, wrong base/mode/head fail closed without defaults',async()=>{
  for(const versions of [[],history({...config(),effectiveFrom:'2027-01'}),[{...history()[0],hash:'f'.repeat(64)}],history({...config(),rows:[{bad:true}]} as any)]){
    const a=harness();a.versions=versions;const base=fixture();await assert.rejects(()=>a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,context(base)),pending);
  }
  const a=harness(),base=fixture();for(const patch of [{reportHash:'f'.repeat(64)},{head:{...h,hash:'bad'}},{mode:'contratado'},{period:'2026-10'}])await assert.rejects(()=>a.projection.projectProductionRedComponentesFromTransaction(a.tx,base,{...context(base),...patch}),pending);
});
test('semantic guard rejects changes to summary, business blocks, consolidated, Dominios and Draxton instead of overwriting them',()=>{
  const a=harness(),base=fixture();for(const key of ['summary','businessBlocks','consolidated'])assert.throws(()=>a.projection.assertProductionRedFinancialInvariants(base,{...base,[key]:{changed:1}}),pending);
  const changed=plain(base);changed.products[2].cost=999;assert.throws(()=>a.projection.assertProductionRedFinancialInvariants(base,changed),pending);
});
test('signed overlay reads REAL in same transaction, moves billed 7 not quota 50 before existing mode conversion and commits both hashes',async()=>{
  const a=harness(),base=fixture();
  // Signed fixture reflects unchanged cached signed summary and the same protected products.
  const {businessBlocks,consolidated,...rest}=base;
  const map=(r:any)=>({...r,actualIncome:r.income,income:r.contractedIncome,rawIncome:r.rawContractedIncome,contractedBasis:true});
  const signed={...plain(rest),mode:'contratado',summary:{signed:true},products:rest.products.map(map),
    clients:rest.clients.map((c:any)=>({...c,contracts:c.contracts.map(map)})),monthly:rest.monthly.map((m:any)=>({...m,products:m.products.map(map)}))};
  a.basis={report:base,head:h,sourcePin:pin,reportHash:sourceHash(base)};
  const result=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,signed,context(signed,'contratado'));
  assert.equal(a.basisReads,1);assert.equal(a.modeCalls,2);assert.equal(a.calls.length,2);
  const trace=result.report.controls.productAdjustments[0];assert.equal(trace.income,7);
  const moved=result.report.products.find((p:any)=>p.product==='Comunicaciones unificadas');assert.equal(moved.income,50);assert.equal(moved.actualIncome,7);
  const meta=result.report.controls.redComponentesProductionProjection;assert.equal(meta.baseRealHash,sourceHash(base));assert.equal(meta.baseSignedHash,sourceHash(plain(signed)));
});
test('signed basis pin/revision drift and missing REAL never recurses into detail cache or legacy engine',async()=>{
  for(const patch of [{head:{...h,revision:'19'}},{sourcePin:'d'.repeat(64)},{reportHash:'d'.repeat(64)}]){
    const a=harness(),base=fixture(),signed={...base,mode:'contratado'};
    a.basis={report:base,head:h,sourcePin:pin,reportHash:sourceHash(base),...patch};
    await assert.rejects(()=>a.projection.projectProductionRedComponentesFromTransaction(a.tx,signed,context(signed,'contratado')),pending);assert.equal(a.modeCalls,0);
  }
});

const corpusPath='/home/ubuntu/rentabilidad-20261124/privado/20261208-pr22e-production-details-prepared.json';
const policyPath='/home/ubuntu/rentabilidad-20261124/privado/20261208-pr22e-v3-saved.json';
// Extract the existing pure functions verbatim, without importing Prisma/engine/store.
function originalModeAdapter(){
 const report=fs.readFileSync(path.join(root,'lib/rentabilidad/report.ts'),'utf8'),engine=fs.readFileSync(path.join(root,'lib/rentabilidad/engine.ts'),'utf8');
 const declarations=(source:string,names:string[])=>{
   const ast=ts.createSourceFile('pure.ts',source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TS);
   return ast.statements.filter(s=>ts.isFunctionDeclaration(s)&&names.includes(s.name?.text??'')||ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>ts.isIdentifier(d.name)&&names.includes(d.name.text)))
     .map(s=>s.getText(ast)).join('\n');
 };
 const code=ts.transpileModule(declarations(engine,['money'])+'\n'+declarations(report,['rawField','totals','applyReportMode']),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const module={exports:{} as any};vm.runInNewContext(code,{module,exports:module.exports});return module.exports.applyReportMode;
}
test('authorised offline Production prepared corpus: all 24 actual REAL/signed bundles project from fixed bases without DB',
 {skip:!fs.existsSync(corpusPath)||!fs.existsSync(policyPath)},async()=>{
 const corpus=JSON.parse(fs.readFileSync(corpusPath,'utf8')),policy=JSON.parse(fs.readFileSync(policyPath,'utf8')).config;
 const a=harness();a.adapter=originalModeAdapter();const versions=history(policy),projectedReal:any[]=[];
 for(const mode of ['real','contratado'])for(const row of corpus[mode].rows){
   const basis=corpus.real.rows.find((r:any)=>r.period===row.period);a.basis={report:basis.report,head:basis.head,sourcePin:basis.sourcePin,reportHash:basis.reportHash};
   const result=await a.projection.projectProductionRedComponentesFromTransaction(a.tx,row.report,
     {head:row.head,sourcePin:row.sourcePin,reportHash:row.reportHash,mode,period:row.period},versions);
   assert.notEqual(result.reportHash,row.reportHash);assert.equal(result.baseReportHash,row.reportHash);
   if(mode==='real'&&row.period<'2026-12')projectedReal.push(plain(result.report));
 }
 const summaryPackage=JSON.parse(fs.readFileSync('/home/ubuntu/rentabilidad-20261124/privado/20261208-pr22e-production-base-prepared.json','utf8'));
 const summaryRow=summaryPackage.rows.find((r:any)=>(r.period??r.month??r.payload?.period??r.summary?.period)==='2026-12');
 const summary=summaryRow.summary??summaryRow.payload??summaryRow;
 const {buildPublishedPeriodModel}=pureAnnualModel();
 const before=JSON.stringify(projectedReal),model=buildPublishedPeriodModel({year:'2026',summary,reports:projectedReal});
 assert.equal(JSON.stringify(projectedReal),before);assert.equal(model.months.length,11);assert.deepEqual(plain(model.excludedOpenMonths),['2026-12']);
 assert.equal(model.summary.total.income,1095847.75);assert.equal(model.summary.total.margin,319702.57);assert.equal(model.summary.total.afterPersonal,225238.97);
 const bytes=Buffer.byteLength(JSON.stringify(model));assert(bytes<=4000000);console.log('PRODUCTION_OVERLAY_ANNUAL_MODEL_BYTES',bytes);
});

function pureAnnualModel(){
 const cache=new Map<string,any>();
 function load(file:string):any{
   assert(['app/admin/rentabilidad/published-period-model.ts','app/admin/rentabilidad/view-model.ts',
     'app/admin/rentabilidad/documentary-view.ts',
     'app/admin/rentabilidad/product-cost-attribution.ts','app/admin/rentabilidad/contract-selection.ts',
     'app/admin/rentabilidad/io-model.ts','lib/subida-precios/calc.ts','lib/rentabilidad/red-network-classification.ts'].includes(file),'PURE_MODEL_MODULE '+file);
   if(cache.has(file))return cache.get(file).exports;const module={exports:{} as any};cache.set(file,module);
   const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
   vm.runInNewContext(code,{module,exports:module.exports,require(name:string){
     return load(name.startsWith('@/')?name.slice(2)+'.ts':path.relative(root,path.resolve(root,path.dirname(file),name))+'.ts');
   }},{filename:file});return module.exports;
 }
 return load('app/admin/rentabilidad/published-period-model.ts');
}

test('signed delta preserves unrelated PR21 fields but rejects changed network preimage rather than overwrite drift',()=>{
 const a=harness(),before={products:[{product:'Red propia',income:10,cost:20}],clients:[],monthly:[]},after={...before,products:[{product:'Red propia',income:5,cost:20}]};
 const signed={...plain(before),summary:{certified:true},products:[{product:'Red propia',income:10,cost:20,oneOff:12478.5}]};
 const result=a.projection.applyProductionRedSignedDelta(signed,before,after);
 assert.equal(result.products[0].income,5);assert.equal(result.products[0].oneOff,12478.5);assert.deepEqual(plain(result.summary),{certified:true});
 assert.throws(()=>a.projection.applyProductionRedSignedDelta({...signed,products:[{product:'Red propia',income:11,cost:20}]},before,after),pending);
});
