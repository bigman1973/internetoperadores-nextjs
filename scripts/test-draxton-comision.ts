import assert from 'node:assert/strict';
import {draxtonDeclaration, normalizeDraxtonExact, selectUniqueStaffToken, summarizeDraxtonCommission, reclassifyCommissionCost, draxtonCommissionPieceKey, type CommissionSupplier, type CommissionSource} from '../lib/rentabilidad/draxton-comision';
import {publicDraxtonCommissionDto, readDraxtonCommissionSource, type DraxtonReadQuery} from '../lib/rentabilidad/draxton-comision-reader';
const supplier:CommissionSupplier={id:'synthetic-supplier',contractId:'synthetic-contract',contractCode:'SYNTH-1',provider:'Empresa Consultora',fiscalName:null,identityVerified:false,amount:'123.45',active:true,start:'2026-01-01',end:null,clientActive:true,clientStart:'2026-01-01',clientEnd:null};
const locator='factura:synthetic-invoice:linea:0';
const source:CommissionSource={sourceKey:locator,pieceKey:draxtonCommissionPieceKey('synthetic-invoice',locator,'2026-10',supplier.contractId),supplierId:supplier.id,contractId:supplier.contractId,invoiceId:'synthetic-invoice',amount:'123.45',status:'REAL',month:'2026-10',includedInReport:true};
assert.deepEqual(draxtonDeclaration('staging',true),{companyProvider:'EmpresaConsultora',declaredIdentity:'JosepVerdura',declaredAt:'2026-12-02',actor:'Víctor',relation:'DECLARED_BY_VICTOR'}); assert.equal(draxtonDeclaration('production',true),null); assert.equal(draxtonDeclaration('staging',false),null);
assert.equal(normalizeDraxtonExact(' ÉMPRESA   Consultora '),'empresa consultora');
assert.equal(selectUniqueStaffToken([{id:'1',name:'Input Aléjandro Test'},{id:'2',name:'Alejandra Test'}],'alejandro').candidates,1);
assert.equal(selectUniqueStaffToken([{id:'1',name:'Test David'},{id:'2',name:'David Test'}],'david').row,null);
const missing=summarizeDraxtonCommission('2026-10',[supplier],[]);assert.equal(missing.rows[0].actual,null);assert.equal(missing.rows[0].coverage,'MISSING_LINK');
const amountOnly=summarizeDraxtonCommission('2026-10',[supplier],[{...source,supplierId:null,contractId:null}]);assert.equal(amountOnly.rows[0].coverage,'MISSING_LINK');
const invoiceOnly=summarizeDraxtonCommission('2026-10',[supplier],[{...source,supplierId:null,contractId:supplier.contractId,providerFiscalVerified:false}]);assert.equal(invoiceOnly.rows[0].coverage,'MISSING_LINK');
const once=summarizeDraxtonCommission('2026-10',[supplier],[source]);assert.equal(once.rows[0].actual,123.45);assert.equal(once.rows[0].coverage,'EXACTLY_ONCE');assert.equal(once.aggregates.additionalCost,0);
const duplicate=summarizeDraxtonCommission('2026-10',[supplier],[source,{...source}]);assert.equal(duplicate.rows[0].coverage,'DUPLICATE');assert.equal(duplicate.rows[0].actual,null);
const missingDocument=summarizeDraxtonCommission('2026-10',[supplier],[{...source,invoiceId:null}]);assert.equal(missingDocument.rows[0].coverage,'PENDING_DOCUMENT');
const estimated=summarizeDraxtonCommission('2026-10',[supplier],[{...source,status:'ESTIMADO'}]);assert.equal(estimated.rows[0].actual,null);
const outside=summarizeDraxtonCommission('2026-11',[supplier],[source]);assert.equal(outside.rows[0].actual,null);
const unknown=summarizeDraxtonCommission('2026-10',[{...supplier,start:null}],[source]);assert.equal(unknown.rows[0].coverage,'UNKNOWN_VIGENCY');
const notIncluded=summarizeDraxtonCommission('2026-10',[supplier],[{...source,includedInReport:false}]);assert.equal(notIncluded.rows[0].coverage,'NOT_INCLUDED');assert.equal(notIncluded.rows[0].actual,null);assert.equal(notIncluded.aggregates.actual,null);
const reclass=reclassifyCommissionCost(500,123.45,'EXACTLY_ONCE');assert.equal(reclass.totalCost,500);assert.equal(reclass.otherCost,376.55);assert.equal(reclass.additionalCost,0);
assert.equal(reclassifyCommissionCost(100,123.45,'EXACTLY_ONCE').commissionCommercial,null);
assert.equal(reclassifyCommissionCost(500,123.45,'DUPLICATE').commissionCommercial,null);
assert.equal(reclassifyCommissionCost(null,null,'MISSING_LINK').totalCost,null);
const serialized=JSON.stringify(once);assert.ok(!serialized.includes('synthetic-supplier'));assert.ok(!serialized.includes('synthetic-invoice'));assert.ok(!serialized.includes('synthetic-contract'));

// Source keys alone do not prove distinct invoice pieces; a missing piece proof is explicit.
assert.equal(draxtonCommissionPieceKey('synthetic-invoice','version:cost:synthetic','2026-10',supplier.contractId),null);
assert.equal(draxtonCommissionPieceKey('other-invoice',locator,'2026-10',supplier.contractId),null);
assert.equal(draxtonCommissionPieceKey('synthetic-invoice','version:cost:synthetic','2026-10',supplier.contractId,0),source.pieceKey);
assert.equal(draxtonCommissionPieceKey('synthetic-invoice',locator,'2026-11',supplier.contractId)===source.pieceKey,false);
assert.equal(draxtonCommissionPieceKey('synthetic-invoice',locator,'2026-10','other-contract')===source.pieceKey,false);
for(const pieceKey of [null,source.pieceKey]) {
  const result=summarizeDraxtonCommission('2026-10',[supplier],[source,{...source,sourceKey:'version:cost:synthetic',pieceKey}]);
  assert.equal(result.rows[0].coverage,'DUPLICATE');assert.equal(result.rows[0].actual,null);assert.equal(result.aggregates.actual,null);assert.equal(result.rows[0].includedPieces,0);assert.equal(result.rows[0].additionalCost,0);
}
const nextLocator='factura:synthetic-invoice:linea:1';
const distinct=summarizeDraxtonCommission('2026-10',[supplier],[source,{...source,sourceKey:nextLocator,pieceKey:draxtonCommissionPieceKey(source.invoiceId!,nextLocator,'2026-10',supplier.contractId),amount:'1.55'}]);
assert.equal(distinct.rows[0].coverage,'EXACTLY_ONCE');assert.equal(distinct.rows[0].actual,125);assert.equal(distinct.rows[0].documentedPieces,2);assert.equal(distinct.rows[0].includedPieces,2);

// This adapter is entirely in-memory: no environment, credentials, connection or store invocation.
const contract={id:supplier.contractId,code:supplier.contractCode,titulo:'Synthetic Pol',tipo:'IT',estado:'Activo',amount:'500',inicio:'2026-01-01',fin:null,horas_contratadas:100,nivel_contratado:1};
const invoice={id:'synthetic-invoice',proveedor:'Empresa Consultora',cif:'SYNTH-CIF',numFactura:'SYNTH-INV',fecha:'2026-10-01',base:100,concepto:'Synthetic commission',lineasDetalle:[{descripcion:'Synthetic piece',importeNeto:100,contractId:supplier.contractId,supplierContractId:supplier.id}],estado:'ACEPTADA',calidad:'VALIDA',copia_de_id:null,naturaleza:'FACTURA_RECIBIDA',conflicto_identidad:false,confirming:false};
const version={kind:'cost',stable_key:'synthetic-cost',contract_id:supplier.contractId,supplier_id:supplier.id,payload:{month:'2026-10',source:locator,sourceId:invoice.id,amount:100,status:'REAL'}};
const reported={source:locator,sourceId:invoice.id,status:'REAL',amount:100,provider:'Empresa Consultora'};
const snapshot=(products:any[]=[],contracts:any[]=[])=>({version:1,created_at:'2026-10-31T00:00:00Z',kind:'PROYECCION',products,contracts});
const product=(sources:any[])=>({product:'Servicios IT',sources});
const reportedContract=(costSources:any[])=>({ggccId:supplier.contractId,contractCode:supplier.contractCode,costSources});
const rule={kind:'costRule',stable_key:'synthetic-rule',payload:{type:'costRule',provider:'Empresa Consultora',product:'Servicios IT',method:'DIRECTA',period:'MES',active:true}};
function fixtureQuery(snaps:any[],versions:any[]=[version],billInvoice:any=invoice):DraxtonReadQuery {
  return async sql=>{
    assert.match(sql,/^SELECT\b/);assert.match(sql,/\bLIMIT\b/);assert.doesNotMatch(sql,/;|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b/i);
    if(sql.includes('FROM information_schema.columns'))return [];
    if(sql.includes('FROM rentabilidad_snapshots'))return snaps;
    if(sql.includes('FROM rentabilidad_versiones'))return versions;
    if(sql.includes('FROM contratos_proveedor_draxton'))return [{id:supplier.id,contract_id:supplier.contractId,code:'SYNTH-P',proveedor:supplier.provider,cif_proveedor:'SYNTH-CIF',estado:'Activo',amount:'123.45',inicio:'2026-01-01',fin:null}];
    if(sql.includes('FROM contratos_draxton'))return [contract];
    if(sql.includes('FROM entidades_fiscales'))return [{id:'synthetic-fiscal',name:'Empresa Consultora',commercial:null,fiscal:'SYNTH-CIF'}];
    if(sql.includes('FROM facturas_recibidas'))return sql.includes('to_char')?[{id:invoice.id,proveedor:invoice.proveedor,cif:invoice.cif,month:'2026-10'}]:[billInvoice];
    if(sql.includes('FROM empleados'))return [{id:'synthetic-staff',name:'Synthetic David',categoria:'Synthetic',state:'ACTIVO',hourly:17}];
    if(sql.includes('FROM personal_contratos_draxton'))return [{id:'synthetic-assignment',contract_id:supplier.contractId,employee_id:'synthetic-staff',percentage:100,level:1,rol:'tecnico nivel 1',activo:true,inicio:'2026-01-01',fin:null}];
    if(sql.includes('FROM nominas'))return [{employee_id:'synthetic-staff',mes:10,anio:2026,company:'8765.43',travel:'0'}];
    if(sql.includes('FROM guardia_config'))return [];
    throw Error(`Unexpected synthetic query: ${sql}`);
  };
}
async function main() {
  const absent=await readDraxtonCommissionSource(fixtureQuery([]),'2026-10');
  assert.equal(absent.availability.reportSnapshotPresent,false);assert.equal(absent.rows[0].coverage,'NOT_INCLUDED');assert.equal(absent.rows[0].actual,null);assert.equal(absent.aggregates.actual,null);assert.equal(absent.rows[0].includedPieces,0);
  for(const snap of [
    snapshot(),snapshot([product([{...reported,source:nextLocator}])]),snapshot([product([{...reported,sourceId:'other-invoice'}])]),
    snapshot([product([{sourceId:invoice.id,status:'REAL'}])]),snapshot([product([{...reported,status:'ESTIMADO'}])]),
    snapshot([product([reported,reported])]),snapshot([], [reportedContract([reported,reported])]),
    snapshot([product([{...reported,key:nextLocator}])]),snapshot([], [{ggccId:'other-contract',costSources:[reported]}]),
  ]) {
    const result=await readDraxtonCommissionSource(fixtureQuery([snap]),'2026-10');
    assert.equal(result.rows[0].coverage,'NOT_INCLUDED');assert.equal(result.rows[0].actual,null);assert.equal(result.aggregates.actual,null);assert.equal(result.rows[0].includedPieces,0);
  }
  for(const snap of [snapshot([product([reported])]),snapshot([], [reportedContract([reported])]),snapshot([product([reported])],[reportedContract([reported])]),snapshot([product([{key:locator,sourceId:invoice.id,status:'REAL'}])])]) {
    const result=await readDraxtonCommissionSource(fixtureQuery([snap]),'2026-10');
    assert.equal(result.rows[0].coverage,'EXACTLY_ONCE');assert.equal(result.rows[0].actual,100);assert.equal(result.rows[0].includedPieces,1);assert.equal(result.aggregates.additionalCost,0);
  }
  for(const snaps of [[],[snapshot([product([reported,reported])])]]) {
    const result=await readDraxtonCommissionSource(fixtureQuery(snaps,[rule]),'2026-10');
    assert.equal(result.rows[0].coverage,'NOT_INCLUDED');assert.equal(result.rows[0].actual,null);assert.equal(result.aggregates.actual,null);assert.equal(result.rows[0].includedPieces,0);
  }
  // A version and imported line of the same invoice cannot produce actual:200.
  for(const payload of [{...version.payload,source:'synthetic-import'},{...version.payload,source:'synthetic-import',lineIndex:0},version.payload]) {
    const result=await readDraxtonCommissionSource(fixtureQuery([snapshot([product([reported])])],[rule,{...version,payload}]),'2026-10');
    assert.equal(result.rows[0].coverage,'DUPLICATE');assert.equal(result.rows[0].actual,null);assert.equal(result.aggregates.actual,null);assert.equal(result.rows[0].includedPieces,0);assert.equal(result.aggregates.additionalCost,0);
  }
  const twoLines={...invoice,base:125,lineasDetalle:[invoice.lineasDetalle[0],{...invoice.lineasDetalle[0],importeNeto:25}]};
  const validLines=await readDraxtonCommissionSource(fixtureQuery([snapshot([product([reported,{...reported,source:nextLocator,amount:25}])])],[rule],twoLines),'2026-10');
  assert.equal(validLines.rows[0].coverage,'EXACTLY_ONCE');assert.equal(validLines.rows[0].actual,125);assert.equal(validLines.rows[0].includedPieces,2);assert.equal(validLines.aggregates.additionalCost,0);
  // One 100% assignment exposes the exact individual cost in the private result, never in the public DTO.
  assert.equal(absent.personalByContract[0].activeAssignments,1);assert.equal(absent.personalByContract[0].assignmentInputs[1].assignments[0].percentage,100);
  assert.equal(absent.personalByContract[0].actualMonthlyPersonal,8765.43);assert.equal(absent.personalByContract[0].modulePersonalEstimate,8765.43);
  const hostile={...absent,aggregates:{...absent.aggregates,payroll:'synthetic-secret'},rows:absent.rows.map(r=>({...r,assignmentInputs:'synthetic-secret'})),availability:{...absent.availability,personalDiagnostic:'synthetic-secret'}};
  const dto=publicDraxtonCommissionDto(hostile);
  assert.deepEqual(Object.keys(dto).sort(),['aggregates','availability','declaration','month','rows']);
  assert.deepEqual(Object.keys(dto.aggregates).sort(),['actual','additionalCost','commissionContratada','coverage']);
  assert.deepEqual(Object.keys(dto.rows[0]).sort(),['action','actual','additionalCost','commissionContratada','companyProvider','contractCode','coverage','documentedPieces','includedPieces','providerIdentity']);
  const json=JSON.stringify(dto);
  for(const forbidden of ['personalByContract','Polcoverage','moduleForecast','supplierCoverage','assignmentInputs','actualMonthlyPersonal','modulePersonalEstimate','personalDiagnostic','payroll','synthetic-secret','8765.43','synthetic-staff','synthetic-assignment'])assert.ok(!json.includes(forbidden),forbidden);
  assert.equal(dto.availability.josepIdentityRelation,'unknown'); assert.equal(dto.declaration,null);
  const declaredDto=publicDraxtonCommissionDto(await readDraxtonCommissionSource(fixtureQuery([]),'2026-10',{stage:'staging',declarationDeclared:true})); assert.equal(declaredDto.declaration?.relation,'DECLARED_BY_VICTOR'); assert.equal(declaredDto.declaration?.actor,'Víctor'); assert.equal(declaredDto.declaration?.declaredAt,'2026-12-02'); assert.equal(declaredDto.aggregates.additionalCost,0); assert.equal(declaredDto.aggregates.actual,dto.aggregates.actual); assert.deepEqual(declaredDto.rows.map(r=>r.coverage),dto.rows.map(r=>r.coverage));assert.equal(dto.availability.reportSnapshotPresent,false);assert.equal(dto.aggregates.additionalCost,0);
  const changed={...hostile,personalByContract:[],Polcoverage:{...hostile.Polcoverage,actualMonthlyPersonal:1},moduleForecast:{...hostile.moduleForecast,personalEstimated:1}};
  assert.deepEqual(publicDraxtonCommissionDto(changed),dto);
  assert.notEqual(dto.rows,absent.rows);assert.notEqual(dto.aggregates,absent.aggregates);assert.notEqual(dto.availability,absent.availability);
  console.log('Draxton commission: coverage, canonical snapshot/piece and public privacy regressions passed; synthetic data only; no DB, no mutations.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
