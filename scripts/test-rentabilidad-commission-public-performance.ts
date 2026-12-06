import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import {
  publicDraxtonCommissionDto, readDraxtonCommissionSource,
  type DraxtonReadQuery, type DraxtonCommissionReadContext,
} from '../lib/rentabilidad/draxton-comision-reader';

// Entirely synthetic, schema-shaped fixtures. No connection, environment mutation,
// credentials, network, cache, auth/session/user reads or remote timing assertions.
const month='2026-10';
const locator='factura:fixture-invoice:linea:0';
const contract={id:'fixture-contract',code:'FIXTURE-POL',titulo:'Fixture Pol',tipo:'IT',estado:'Activo',amount:'500',inicio:'2026-01-01',fin:null,horas_contratadas:100,nivel_contratado:2};
const supplier={id:'fixture-supplier',contract_id:contract.id,code:'FIXTURE-P',proveedor:'Empresa Consultora',cif_proveedor:'FIXTURE-CIF',estado:'Activo',amount:'123.45',inicio:'2026-01-01',fin:null};
const invoice={id:'fixture-invoice',proveedor:supplier.proveedor,cif:supplier.cif_proveedor,numFactura:'FIXTURE-INV',fecha:'2026-10-01',base:100,concepto:'Fixture commission',lineasDetalle:[{descripcion:'Fixture piece',importeNeto:100,contractId:contract.id,supplierContractId:supplier.id}],estado:'ACEPTADA',calidad:'VALIDA',copia_de_id:null,naturaleza:'FACTURA_RECIBIDA',conflicto_identidad:false,confirming:false};
const version={kind:'cost',stable_key:'fixture-cost',contract_id:contract.id,supplier_id:supplier.id,payload:{month,source:locator,sourceId:invoice.id,amount:100,status:'REAL'}};
const rule={kind:'costRule',stable_key:'fixture-rule',payload:{type:'costRule',provider:supplier.proveedor,product:'Servicios IT',method:'DIRECTA',period:'MES',active:true}};
const reported={source:locator,sourceId:invoice.id,status:'REAL',amount:100,provider:supplier.proveedor};
const snapshot={version:7,created_at:'2026-12-06T10:00:00Z',kind:'PROYECCION',products:[{product:'Servicios IT',sources:[reported,{provider:'Josep Verdura',status:'ESTIMADO'}]}],contracts:[{ggccId:contract.id,contractCode:contract.code,costSources:[reported]}]};
function completeFixture() {
  return {
    contracts:[contract,{...contract,id:'fixture-gonzalo',code:'FIXTURE-GONZALO',titulo:'Fixture Gonzalo'}],
    suppliers:[supplier],
    fiscal:[{id:'fixture-fiscal',name:supplier.proveedor,commercial:null,fiscal:supplier.cif_proveedor},{id:'fixture-josep',name:'Josep Verdura',commercial:'Fixture JV',fiscal:'FIXTURE-JV'}],
    schema:[{table_name:'contratos_proveedor_draxton',column_name:'proveedor_id'},{table_name:'facturas_recibidas',column_name:'provider_id'}],
    versions:[version,{kind:'reference',stable_key:'fixture-ref',contract_id:contract.id,supplier_id:null,payload:{provider:'Josep Verdura'}}] as any[],
    invoiceCensus:[{id:invoice.id,proveedor:invoice.proveedor,cif:invoice.cif,month},{id:'fixture-jv-invoice',proveedor:'Josep Verdura',cif:'FIXTURE-JV',month}],
    invoices:[invoice] as any[], snapshots:[snapshot] as any[],
    staff:[{id:'fixture-staff',name:'Fixture David',categoria:'PRIVATE_CATEGORY',state:'ACTIVO',hourly:17},{id:'fixture-staff-n1',name:'Fixture Alejandro',categoria:'PRIVATE_CATEGORY',state:'ACTIVO',hourly:21}],
    assignments:[{id:'fixture-assignment',contract_id:contract.id,employee_id:'fixture-staff',percentage:100,level:2,rol:'tecnico nivel 2',activo:true,inicio:'2026-01-01',fin:null},{id:'fixture-assignment-n1',contract_id:'fixture-gonzalo',employee_id:'fixture-staff-n1',percentage:100,level:1,rol:'tecnico nivel 1',activo:true,inicio:'2026-01-01',fin:null}],
    payroll:[{employee_id:'fixture-staff',mes:10,anio:2026,company:'8765.43',travel:'0'},{employee_id:'fixture-staff-n1',mes:10,anio:2026,company:'7654.32',travel:'12.34'}],
    guards:[{contract_id:contract.id,weeks:10,amounts:10,stored:'2000'}],
  };
}
type Fixture=ReturnType<typeof completeFixture>;
type Call={sql:string;args:unknown[];kind:keyof Fixture};
const privateKinds=new Set<keyof Fixture>(['staff','assignments','payroll','guards']);
const kinds:Array<[string,keyof Fixture]>=[['information_schema.columns','schema'],['rentabilidad_snapshots','snapshots'],['rentabilidad_versiones','versions'],['contratos_proveedor_draxton','suppliers'],['contratos_draxton','contracts'],['entidades_fiscales','fiscal'],['empleados','staff'],['personal_contratos_draxton','assignments'],['nominas','payroll'],['guardia_config','guards']];
function adapter(fixture:Fixture,denyPrivate=false) {
  const calls:Call[]=[];
  const query:DraxtonReadQuery=async(sql,args=[])=>{
    assert.match(sql,/^SELECT\b/);assert.match(sql,/\bLIMIT\b/);
    assert.doesNotMatch(sql,/;|--|\/\*|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL|pg_advisory\w*|set_config|nextval)\b/i);
    const kind: keyof Fixture=sql.includes('FROM facturas_recibidas')?(sql.includes('to_char')?'invoiceCensus':'invoices'):kinds.find(([table])=>sql.includes(`FROM ${table}`))?.[1];
    assert.ok(kind,`Unexpected query: ${sql}`);
    calls.push({sql,args:structuredClone(args),kind});
    if(denyPrivate&&privateKinds.has(kind))throw new Error(`PRIVATE_QUERY_FORBIDDEN:${kind}`);
    const offset=Number(sql.match(/\bOFFSET (\d+)/)?.[1]||0);
    return structuredClone(fixture[kind].slice(offset,offset+(kind==='snapshots'?1:500)));
  };
  return {query,calls};
}
const contexts:DraxtonCommissionReadContext[]=[{}, {stage:'staging',declarationDeclared:true}, {stage:'production',declarationDeclared:true}, {stage:'staging',declarationDeclared:false}];
const scenarios:Array<{name:string;change:(f:Fixture)=>void;coverage?:string}>=[
  {name:'complete documented piece',change:()=>{},coverage:'EXACTLY_ONCE'},
  {name:'snapshot absent',change:f=>{f.snapshots=[]},coverage:'NOT_INCLUDED'},
  {name:'duplicate report piece',change:f=>{f.snapshots[0].products[0].sources.push({...reported})},coverage:'NOT_INCLUDED'},
  {name:'duplicate economic source',change:f=>{f.versions.push({...version,stable_key:'fixture-duplicate'})},coverage:'DUPLICATE'},
  {name:'missing link',change:f=>{f.versions=f.versions.filter(v=>v.kind==='reference')},coverage:'MISSING_LINK'},
  {name:'pending document',change:f=>{f.invoices[0].confirming=true},coverage:'PENDING_DOCUMENT'},
  {name:'inactive contract',change:f=>{f.contracts[0].estado='Inactivo'},coverage:'INACTIVE'},
  {name:'unknown vigency',change:f=>{f.suppliers[0].inicio=null},coverage:'UNKNOWN_VIGENCY'},
  {name:'ambiguous relation',change:f=>{f.versions[0].contract_id='fixture-gonzalo'},coverage:'AMBIGUOUS_LINK'},
  {name:'imported invoice lines',change:f=>{f.versions=[rule];f.invoices[0].base=125;f.invoices[0].lineasDetalle.push({...invoice.lineasDetalle[0],importeNeto:25});const next={...reported,source:'factura:fixture-invoice:linea:1',amount:25};f.snapshots[0].products[0].sources.push(next);f.snapshots[0].contracts[0].costSources.push(next)},coverage:'EXACTLY_ONCE'},
  {name:'no identities or payroll fallback',change:f=>{f.fiscal=[];f.schema=[];f.payroll=[]}},
  {name:'no data',change:f=>{for(const key of Object.keys(f))f[key]=[]}},
  {name:'paginated contract census',change:f=>{f.contracts.push(...Array.from({length:500},(_,i)=>({...contract,id:`fixture-page-${i}`,code:`FIXTURE-${i}`})))}},
];
for(const scenario of scenarios)test(`publicOnly DTO parity and skipped private queries: ${scenario.name}`,async()=>{
  const fixture=structuredClone(completeFixture());scenario.change(fixture);
  for(const context of contexts) {
    const full=adapter(fixture),fast=adapter(fixture,true);
    const privateResult=await readDraxtonCommissionSource(full.query,month,{...context,publicOnly:false});
    const dto=await readDraxtonCommissionSource(fast.query,month,{...context,publicOnly:true});
    assert.deepEqual(dto,publicDraxtonCommissionDto(privateResult));
    assert.deepEqual(publicDraxtonCommissionDto(dto),dto);
    assert.deepEqual(fast.calls,full.calls.filter(c=>!privateKinds.has(c.kind)));
    assert.equal(fast.calls.filter(c=>privateKinds.has(c.kind)).length,0);
    assert.ok(full.calls.some(c=>c.kind==='staff'));
    assert.ok(full.calls.some(c=>c.kind==='assignments'));
    assert.ok(full.calls.some(c=>c.kind==='guards'));
    assert.ok(full.calls.length-fast.calls.length>=3);
    if(fixture.assignments.length)assert.ok(full.calls.some(c=>c.kind==='payroll'));
    assert.equal(dto.aggregates.additionalCost,0);
    if(scenario.coverage)assert.equal(dto.rows[0].coverage,scenario.coverage);
    assert.equal(dto.availability.josepIdentityRelation,'unknown');
    if(context.stage==='staging'&&context.declarationDeclared)assert.deepEqual(dto.declaration,{companyProvider:'EmpresaConsultora',declaredIdentity:'JosepVerdura',declaredAt:'2026-12-02',actor:'Víctor',relation:'DECLARED_BY_VICTOR'});
    else assert.equal(dto.declaration,null);
    const json=JSON.stringify(dto);
    for(const forbidden of ['supplierCoverage','personalByContract','Polcoverage','moduleForecast','assignmentInputs','actualMonthlyPersonal','8765.43','7654.32','PRIVATE_CATEGORY','fixture-staff','fixture-assignment'])assert.ok(!json.includes(forbidden),forbidden);
  }
});
test('default remains private and complete; public has no individual cost and skips exactly four reads',async()=>{
  const fixture=completeFixture(),full=adapter(fixture),fast=adapter(fixture,true);
  const privateResult=await readDraxtonCommissionSource(full.query,month);
  assert.equal(privateResult.personalByContract[0].actualMonthlyPersonal,8765.43);
  assert.equal(privateResult.personalByContract[0].modulePersonalEstimate,8765.43);
  assert.equal(privateResult.Polcoverage.N1RoleCandidates,1);
  assert.equal(privateResult.moduleForecast.guardStoredAggregate,2000);
  assert.equal(privateResult.businessWrites,0);
  const dto=await readDraxtonCommissionSource(fast.query,month,{publicOnly:true});
  assert.deepEqual(dto,publicDraxtonCommissionDto(privateResult));
  assert.equal(full.calls.length,12);assert.equal(fast.calls.length,8);
  assert.deepEqual(full.calls.filter(c=>privateKinds.has(c.kind)).map(c=>c.kind),['staff','assignments','payroll','guards']);
  assert.deepEqual(Object.keys(dto).sort(),['aggregates','availability','declaration','month','rows']);
  assert.equal(dto.availability.linkedReferences,1);assert.equal(dto.availability.formalCommissionSources,1);
  assert.equal(dto.availability.josepFiscalCandidates,1);assert.equal(dto.availability.reportedJosepSources,1);
});
test('invalid month fails before any read in either mode',async()=>{
  for(const publicOnly of [false,true])for(const bad of ['2025-10','2026-13','2026-1','2026-10;']) {
    const p=adapter(completeFixture(),true);
    await assert.rejects(readDraxtonCommissionSource(p.query,bad,{publicOnly}),/DRAXTON_MONTH_INVALID/);
    assert.equal(p.calls.length,0);
  }
});

// Exercise the production adapter with the real source reader and mocked transaction
// capability. Import allowlist fails closed: Prisma/store/DB are never loaded.
const root=fileURLToPath(new URL('../',import.meta.url));
const productionFile=`${root}lib/rentabilidad/production-private-readers.ts`;
if(existsSync(productionFile))test('production and candidate staging wrappers select publicOnly and preserve declaration/RO/bindings',async()=>{
  for(const mode of ['production-read-only','staging']) {
    const p=adapter(completeFixture(),true),module={exports:{} as any};
    let entered=0,publicCalls=0;
    const imports={
      '@prisma/client':{Prisma:{sql:(strings: string[],...values:unknown[])=>({strings,values})}},
      './private-read':{assertPrivateSelect:(sql:string)=>{assert.match(sql,/^SELECT\b/);assert.match(sql,/\bLIMIT\b/)},withPrivateRentabilidadRead:async(actor:number,op:Function)=>{assert.equal(actor,7);entered++;return op({$queryRaw:async({strings,values}:any)=>{let sql=strings[0];for(let i=0;i<values.length;i++)sql+=`$${i+1}`+strings[i+1];return p.query(sql,values)}},mode)}},
      './imputaciones-store':{getImputacionesConfigFromTransaction:()=>{throw Error('UNEXPECTED_IMPUTACIONES')}},
      './draxton-comision-reader':{publicDraxtonCommissionDto,readDraxtonCommissionSource:async(query:DraxtonReadQuery,m:string,context:DraxtonCommissionReadContext)=>{assert.equal(context.publicOnly,true);publicCalls++;return readDraxtonCommissionSource(query,m,{...context,publicOnly:true})}},
      './types':{monthSchema:{parse:(m:string)=>{assert.equal(m,month);return m}}},
    };
    vm.runInNewContext(ts.transpileModule(readFileSync(productionFile,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{module,exports:module.exports,require:(name:string)=>{assert.ok(name in imports,`Unexpected import: ${name}`);return imports[name]}});
    const result=await module.exports.readPrivateDraxtonCommission(month,7);
    assert.equal(entered,1);assert.equal(publicCalls,1);assert.equal(p.calls.length,8);
    const baseline=publicDraxtonCommissionDto(await readDraxtonCommissionSource(adapter(completeFixture()).query,month));
    assert.deepEqual(JSON.parse(JSON.stringify(result)),{...baseline,declaration:{companyProvider:'EmpresaConsultora',declaredIdentity:'JosepVerdura',declaredAt:'2026-12-02',actor:'Víctor',relation:'DECLARED_BY_VICTOR'},readOnly:mode==='production-read-only'});
    assert.ok(p.calls.some(c=>c.sql.includes('$1')&&c.args.length));
  }
});
