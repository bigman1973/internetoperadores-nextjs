import assert from 'node:assert/strict';
import test from 'node:test';
import { DRAXTON_BILLING_SCHEMA, DRAXTON_BILLING_KEY, validateDraxtonBillingSupplement, withDraxtonBillingSupplement, draxtonProjectsForMonth, type DraxtonBillingSupplement } from '../lib/rentabilidad/draxton-facturacion-suplemento';
import { calculateDraxtonMonthlyCost } from '../lib/rentabilidad/draxton-coste-mensual';
import { buildConsolidatedPersonal } from '../lib/rentabilidad/consolidado-personal';
import { economicSourceHash, calculateReport } from '../lib/rentabilidad/report';
import { sourceHash } from '../lib/rentabilidad/types';

// Fiscal amounts are synthetic regression fixtures, never input to staging.
const decimal = (cents: number) => (cents / 100).toFixed(2);
function bundle(): DraxtonBillingSupplement {
  const invoices = Array.from({length:12},(_,i)=>{
    const total=i===11?3774617-11*12100:12100,base=Math.round(total/1.21);
    return {invoiceNumber:`DRAX26/${109+i}`,invoiceId:`fixture-${i}`,date:'2026-11-25',clientCode:`D-${i}`,base:decimal(base),vat:decimal(total-base),total:decimal(total),lines:[{id:`l-${i}`,contractCode:String(200+i),clientCode:`D-${i}`,clientName:`Draxton fixture ${i}`,concept:'Cuota mensual noviembre',tariff:'Internet',base:decimal(base),month:'2026-11' as const,periodEvidence:'FIXTURE_EXPLICIT_MONTH',mappingEvidence:'FIXTURE_EXPLICIT_CONTRACT'}]};
  });
  return {schema:DRAXTON_BILLING_SCHEMA,key:DRAXTON_BILLING_KEY,source:'ISP_BOOK_REVIEWED_STAGING',currency:'EUR',enabled:true,evidenceHash:'a'.repeat(64),invoices,projects:[{invoiceNumber:'DRAX26/96',date:'2026-10-15',title:'Proyecto wifi Atxondo · segundo 50 %',base:'4227.35',vat:'887.74',total:'5115.09',classificationEvidence:'Declaración Víctor 02/12 · pedido PCA26-07854',lineEvidenceStatus:'PENDING',costPieces:[],costComplete:false}]};
}
const input=(b=bundle()):any=>({contracts:[],lines:[],costs:[],rules:[],products:[],runs:[],decisions:[],references:[b]});
test('doce facturas por documento con base, IVA y total; no convierte el total en ingreso',()=>{
  const b=bundle(),before=JSON.stringify(b),out=withDraxtonBillingSupplement(input(b));
  assert.equal(out.lines.length,12);assert.equal(JSON.stringify(b),before);
  assert.equal(out.lines.reduce((s:any,l:any)=>s+Math.round(Number(l.baseAmount)*100),0),b.invoices.reduce((s,i)=>s+Math.round(Number(i.base)*100),0));
  assert.notEqual(out.lines.reduce((s:any,l:any)=>s+Math.round(Number(l.baseAmount)*100),0),3774617);
});
test('rechaza cabeceras sin líneas, mes o contrato sin evidencia, identidad duplicada y descuadre',()=>{
  for(const mutate of [(b:any)=>b.invoices[0].lines=[],(b:any)=>b.invoices[0].lines[0].mappingEvidence='',(b:any)=>b.invoices[0].lines[0].periodEvidence='',(b:any)=>b.invoices[0].lines[0].month='2026-10',(b:any)=>b.invoices[1].invoiceNumber=b.invoices[0].invoiceNumber,(b:any)=>b.invoices[1].invoiceId=b.invoices[0].invoiceId,(b:any)=>b.invoices[0].base='999.00',(b:any)=>b.invoices.pop()]){const b=bundle();mutate(b);assert.throws(()=>validateDraxtonBillingSupplement(b));}
});
test('repetir overlay o cargar 299 equivalente no duplica ingreso',()=>{
  const b=bundle(),one=withDraxtonBillingSupplement(input(b)),two=withDraxtonBillingSupplement(one);assert.deepEqual(one.lines,two.lines);
  const old=input(b);old.lines=[{...one.lines[0],source:'ISP_LISTADO299',invoiceNumber:undefined,invoiceId:undefined}];const out=withDraxtonBillingSupplement(old);assert.equal(out.lines.length,12);assert.equal(out.lines[0].source,'ISP_LISTADO299');
});
test('299 discrepante o de otro cliente bloquea el solapamiento en vez de sumarlo',()=>{
  const one=withDraxtonBillingSupplement(input());
  for(const patch of [{baseAmount:'1.00'},{clientCode:'OTHER'}])assert.throws(()=>withDraxtonBillingSupplement({...one,lines:[{...one.lines[0],...patch}]}));
});
test('respaldo desactivado conserva fuente anterior sin borrar ninguna línea',()=>{
  const b=bundle();b.enabled=false;const old=input(b);old.lines=[{contractCode:'1',baseAmount:'1.00'}];assert.equal(withDraxtonBillingSupplement(old),old);assert.equal(draxtonProjectsForMonth(old.references,'2026-10').rows.length,0);
});
test('proyecto separado por emisión, coste desconocido no es cero ni margen',()=>{
  const b=bundle(),out=draxtonProjectsForMonth([b],'2026-10');assert.equal(out.income,4227.35);assert.equal(out.cost,null);assert.equal(out.margin,null);assert.equal(out.marginPct,null);assert.equal(out.excludedFromRecurring,true);assert.equal(out.rows[0].lineEvidenceStatus,'PENDING');assert.equal(draxtonProjectsForMonth([b],'2026-11').income,0);
});
test('coste de proyecto sólo con piezas vinculadas; no duplica factura ni acredita cero sin piezas',()=>{
  const b=bundle(),p=b.projects[0];p.costComplete=true;assert.throws(()=>validateDraxtonBillingSupplement(b));p.costPieces=[{key:'piece-a',amount:'3000.00',sourceInvoice:'SYNTH-WIFI',sourceLine:'fixture-line-1',allocationScope:'fixture-project-full-line',scopeEvidence:'Proyecto y porción acreditados · FIXTURE'}];const out=draxtonProjectsForMonth([b],'2026-10');assert.equal(out.cost,3000);assert.equal(out.margin,1227.35);p.costPieces.push(p.costPieces[0]);assert.throws(()=>validateDraxtonBillingSupplement(b));
});
test('proyecto nunca entra en productos recurrentes, contratos, bolsa ni cuota contratada',()=>{
  const b=bundle(),base=input(b),out=calculateReport(base,'2026-10');assert.equal(out.draxtonProjects.income,4227.35);assert.equal(out.summary.month.income,0);assert.equal(out.contracts.reduce((s:number,c:any)=>s+c.income,0),0);
  const hash=economicSourceHash(base,{});b.projects[0].classificationEvidence='Evidencia actualizada';assert.notEqual(hash,economicSourceHash(input(b),{}));
});
function costContracts(){return Array.from({length:6},(_,i)=>({id:`g${i}`,tipo:i===5?'Servicios Internet':'Mantenimiento',estado:'Activo',fechaInicio:'2026-01-01',contratosProveedor:[{id:`p${i}`,proveedor:'Empresa Consultora',estado:'Activo',importeMensual:[750,900,1000,1000,1500,300][i],fechaInicio:'2026-01-01'}],personalAsignado:[]}));}
test('subtotal contratado 5450=5150 externo ya incluido +300 Internet separado; sin personas',()=>{
  const out=calculateDraxtonMonthlyCost(costContracts(),'2026-11',[],[]);assert.equal(out.externalCost,5150);assert.equal(out.commercialCommission.externalAmount,5150);assert.equal(out.commercialCommission.internetAmount,300);assert.equal(out.commercialCommission.contractedAmount,5450);assert.equal(out.commercialCommission.contracts,6);
});
function consolidated(sources:any[]=[],rawCost=100){
  const external=calculateDraxtonMonthlyCost(costContracts(),'2026-11',[],[]),m={month:'2026-11',products:[{product:'Draxton telecomunicaciones',income:10000,rawIncome:10000,cost:rawCost,rawCost,estimatedCost:0,rawEstimatedCost:0,costKnown:true,sources}],contracts:[],draxtonBilling:{expected:true,sourceLineCount:12},imputaciones:{state:'ESTIMADO',totals:{poolCents:'0'}}};
  const extra={imputacionesByMonth:{'2026-11':{config:{},costs:[]}},draxtonCostsByMonth:{'2026-11':external}};
  return buildConsolidatedPersonal({period:'2026-11',monthly:[m]},extra)!;
}
test('comisión sólo una vez: agrega únicamente los300 omitidos de Internet',()=>{
  const out=consolidated();assert.equal(out.draxtonGroup.cost,5550);assert.equal(out.draxtonGroup.margin,4450);assert.equal(out.month.cost,5550);assert.deepEqual(out.draxtonGroup.commercialCommission,{amount:5450,includedOnce:true,state:'ESTIMADO',additionalCost:0});
});
test('si fuente canónica ya trae comisión Internet, no añade otros300; respeta factura y abono',()=>{
  const sources=[{provider:'Empresa Consultora',source:'factura:fixture:linea:0',amount:300,status:'REAL'}];const out=consolidated(sources,400);assert.equal(out.draxtonGroup.cost,5550);assert.equal(out.draxtonGroup.commercialCommission!.amount,5450);
  sources[0].amount=200;const adjusted=consolidated(sources,300);assert.equal(adjusted.draxtonGroup.cost,5450);assert.equal(adjusted.draxtonGroup.commercialCommission!.amount,5350);
});
test('duplicado o coste de comisión sin evidencia bloquea margen, sin simular inclusión',()=>{
  const source={provider:'Empresa Consultora',source:'same',amount:300,status:'REAL'},out=consolidated([source,source],700);assert.equal(out.draxtonGroup.cost,null);assert.equal(out.draxtonGroup.margin,null);assert.equal(out.month.provisionalMargin,null);assert.equal(out.draxtonGroup.commercialCommission!.includedOnce,false);
});
test('id de proveedor repetido entre contratos impide la doble imputación',()=>{const ggcc=costContracts();ggcc[1].contratosProveedor[0].id=ggcc[0].contratosProveedor[0].id;const out=calculateDraxtonMonthlyCost(ggcc,'2026-11',[],[]);assert.equal(out.externalCost,null);assert.equal(out.commercialCommission.contractedAmount,null);});

// Header fixtures only: these identifiers and amounts must never be persisted to staging.
function headerBundle(): DraxtonBillingSupplement {
  const b = bundle();
  b.invoices = b.invoices.map(i => {
    const { lines, ...header } = i;
    const { id: _physicalLine, concept: _concept, ...allocation } = lines![0];
    return { ...header, headerAllocation: { ...allocation, basis: 'INVOICE_HEADER_MONTHLY_QUOTA_DECLARED' as const, detailStatus: 'PENDING' as const } };
  });
  return b;
}
const errorCode = (code: string) => (error: any) => error?.code === code || error?.message === code;
test('cabecera declarada consume su base real sin inventar detalle fiscal ni identificador de línea', () => {
  const b = headerBundle(), before = JSON.stringify(b), normalized = validateDraxtonBillingSupplement(b), out = withDraxtonBillingSupplement(input(b));
  assert.equal(JSON.stringify(b), before);
  assert.equal(out.lines.length, 12);
  for (const [index, row] of out.lines.entries()) {
    const l: any = row;
    assert.equal(l.baseAmount, b.invoices[index].base);
    assert.equal(l.invoiceId, b.invoices[index].invoiceId);
    assert.equal(l.invoiceNumber, b.invoices[index].invoiceNumber);
    assert.equal(l.lineId, null);
    assert.equal(Object.hasOwn(l, 'id'), false);
    assert.equal(l.allocationBasis, 'INVOICE_HEADER_MONTHLY_QUOTA_DECLARED');
    assert.equal(l.detailStatus, 'PENDING');
    assert.equal(l.concept, 'Cabecera ISP · cuota mensual declarada por Víctor 02/12 · detalle pendiente');
    assert.equal(l.month, '2026-11');
    assert.equal(l.periodicityMonths, 1);
    assert.equal(Object.hasOwn(normalized.invoices[index], 'lines'), false);
  }
  assert.equal(out.lines.reduce((s: number, l: any) => s + Math.round(Number(l.baseAmount) * 100), 0), b.invoices.reduce((s, i) => s + Math.round(Number(i.base) * 100), 0));
  assert.deepEqual(withDraxtonBillingSupplement(out).lines, out.lines);
});
test('cabecera exige representación exclusiva, base íntegra y evidencias explícitas de mes y contrato', () => {
  for (const mutate of [
    (b: any) => b.invoices[0].lines = [],
    (b: any) => b.invoices[0].lines = bundle().invoices[0].lines,
    (b: any) => delete b.invoices[0].headerAllocation,
    (b: any) => b.invoices[0].headerAllocation.base = '99.99',
    (b: any) => b.invoices[0].headerAllocation.periodEvidence = '',
    (b: any) => b.invoices[0].headerAllocation.mappingEvidence = '',
    (b: any) => b.invoices[0].headerAllocation.month = '2026-10',
    (b: any) => b.invoices[0].headerAllocation.basis = 'VERIFIED_ISP_LINE',
    (b: any) => b.invoices[0].headerAllocation.detailStatus = 'VERIFIED',
    (b: any) => b.invoices[0].headerAllocation.clientCode = 'OTHER',
    (b: any) => { b.invoices[0].vat = '21.01'; b.invoices[0].total = '121.01'; },
    (b: any) => b.invoices.pop(),
  ]) {
    const b = headerBundle(); mutate(b);
    assert.throws(() => validateDraxtonBillingSupplement(b), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
});
test('líneas verificadas y cabeceras pueden coexistir entre facturas, nunca en la misma factura', () => {
  const b = headerBundle(); b.invoices[0] = bundle().invoices[0];
  const out = withDraxtonBillingSupplement(input(b));
  assert.equal((out.lines[0] as any).lineId, 'l-0');
  assert.equal((out.lines[0] as any).allocationBasis, 'VERIFIED_ISP_LINE');
  assert.equal((out.lines[1] as any).lineId, null);
});
test('toda cobertura trimestral que devenga noviembre bloquea aunque base bruta y cliente coincidan', () => {
  for (const month of ['2026-10', '2026-11']) {
    const b = headerBundle(), old = input(b);
    old.lines = [{ contractCode: '200', clientCode: 'D-0', baseAmount: '100.00', month, periodicityMonths: 3, source: 'ISP_LISTADO299' }];
    assert.throws(() => withDraxtonBillingSupplement(old), errorCode('DRAXTON_BILLING_SOURCE_OVERLAP'));
  }
});
test('cobertura multimes usa aliases de línea y mes inicial, incluso antes de octubre', () => {
  for (const row of [
    { codigoContratoIsp: '200', codigoCliente: 'D-0', importeBaseDecimal: '100.00', mesServicio: '2026-10', periodicidadMeses: 3 },
    { contractCode: '200', clienteId: 'D-0', importeBaseExacto: '100.00', fechaFuente: '2026-09-25', periodicityMonths: 3 },
    { contractCode: '200', clientCode: 'D-0', baseAmount: '100.00', date: '2025-12-25', periodicityMonths: 12 },
  ]) assert.throws(() => withDraxtonBillingSupplement({ ...input(headerBundle()), lines: [row] }), errorCode('DRAXTON_BILLING_SOURCE_OVERLAP'));
  const previous = { contractCode: '200', clientCode: 'D-0', baseAmount: '100.00', month: '2026-07', periodicityMonths: 3 };
  assert.equal(withDraxtonBillingSupplement({ ...input(headerBundle()), lines: [previous] }).lines.length, 13);
});
test('precedencia mensual 299 requiere igual base y cliente con aliases; ninguna cobertura es reescrita', () => {
  const b = headerBundle(), old = input(b);
  old.lines = [{ codigoContratoIsp: '200', clienteId: 'D-0', importeBaseExacto: '100.00', fechaFuente: '2026-11-25', periodicidadMeses: 1, source: 'ISP_LISTADO299' }];
  const before = JSON.stringify(old.lines), out = withDraxtonBillingSupplement(old);
  assert.equal(out.lines.length, 12); assert.equal(JSON.stringify(old.lines), before);
  for (const patch of [{ importeBaseExacto: '99.99' }, { clienteId: 'OTHER' }]) {
    assert.throws(() => withDraxtonBillingSupplement({ ...old, lines: [{ ...old.lines[0], ...patch }] }), errorCode('DRAXTON_BILLING_SOURCE_OVERLAP'));
  }
});
test('un contrato del bundle no puede atribuirse a dos clientes ni en cabeceras ni en líneas', () => {
  for (const factory of [bundle, headerBundle]) {
    const b: any = factory(), second = b.invoices[1].headerAllocation ?? b.invoices[1].lines[0];
    second.contractCode = '200';
    assert.throws(() => validateDraxtonBillingSupplement(b), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
});
test('contrato canónico exige cliente compatible con cualquiera de sus aliases; ausente sigue permitido', () => {
  const b = headerBundle();
  assert.equal(withDraxtonBillingSupplement(input(b)).lines.length, 12);
  for (const contractKey of ['contractCode', 'codigoContratoIsp']) for (const clientKey of ['clientCode', 'codigoCliente', 'clienteId']) {
    const compatible = { [contractKey]: '200', [clientKey]: 'D-0' };
    assert.equal(withDraxtonBillingSupplement({ ...input(b), contracts: [compatible] }).lines.length, 12);
    assert.throws(() => withDraxtonBillingSupplement({ ...input(b), contracts: [{ ...compatible, [clientKey]: 'OTHER' }] }), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
});
test('identidades ambiguas y contratos duplicados incompatibles fallan antes de atribuir ingreso', () => {
  for (const contracts of [
    [{ contractCode: '200', clientCode: 'D-0', codigoCliente: 'OTHER' }],
    [{ contractCode: '200', codigoContratoIsp: '999', clientCode: 'D-0' }],
    [{ contractCode: '200' }],
    [{ contractCode: '200', clientCode: 'D-0' }, { codigoContratoIsp: '200', clienteId: 'OTHER' }],
  ]) assert.throws(() => withDraxtonBillingSupplement({ ...input(headerBundle()), contracts }), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  const compatible = [{ contractCode: '200', clientCode: 'D-0' }, { codigoContratoIsp: '200', clienteId: 'D-0' }];
  assert.equal(withDraxtonBillingSupplement({ ...input(headerBundle()), contracts: compatible }).lines.length, 12);
});
const piece = (patch: Record<string, unknown> = {}) => ({ key: 'fixture-key', amount: '3000.00', sourceInvoice: 'SYNTH-WIFI', sourceLine: 'fixture-line-1', allocationScope: 'fixture-full-line-project', scopeEvidence: 'FIXTURE · vínculo y porción', ...patch });
test('identidad de coste usa factura, línea y porción: key distinto no permite doble coste', () => {
  const b = headerBundle(), p = b.projects[0]; p.costComplete = true;
  p.costPieces = [piece(), piece({ key: 'distinct-free-key' })];
  assert.throws(() => validateDraxtonBillingSupplement(b), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  p.costPieces = [piece(), piece({ key: 'distinct-free-key', sourceLine: 'fixture-line-2', amount: '100.00' })];
  assert.equal(draxtonProjectsForMonth([b], '2026-10').cost, 3100);
});
test('localizador incompleto permanece pendiente y no puede declarar coste completo', () => {
  for (const key of ['sourceInvoice', 'sourceLine', 'allocationScope']) {
    const b = headerBundle(), c: any = piece(); delete c[key]; b.projects[0].costPieces = [c];
    const out = draxtonProjectsForMonth([b], '2026-10');
    assert.equal(out.cost, null); assert.equal(out.rows[0].costState, 'PENDIENTE'); assert.equal(out.margin, null);
    b.projects[0].costComplete = true;
    assert.throws(() => validateDraxtonBillingSupplement(b), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
});
test('costes negativos, cero y porciones ambiguas de la misma línea se rechazan', () => {
  for (const costs of [
    [piece({ amount: '-1.00' })], [piece({ amount: '0.00' })],
    [piece(), piece({ key: 'other', allocationScope: 'different-unproven-portion' })],
    [piece({ allocationScope: '' })],
  ]) {
    const b = headerBundle(); b.projects[0].costPieces = costs;
    assert.throws(() => validateDraxtonBillingSupplement(b), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
});
test('proyecto96 conserva cabecera fiscal confirmada pero declaración y detalle pendiente no acreditan equipo', () => {
  const b = headerBundle(), row = draxtonProjectsForMonth([b], '2026-10').rows[0];
  assert.deepEqual([row.base, row.vat, row.total], [4227.35, 887.74, 5115.09]);
  assert.match(row.classificationEvidence, /Declaración Víctor/);
  assert.equal(row.lineEvidenceStatus, 'PENDING'); assert.equal(row.cost, null); assert.equal(row.costState, 'PENDIENTE');
  assert.equal(Object.hasOwn(row, 'costSource'), false);
});
test('normalización explícita excluye metadata y PII y mantiene hashes de preview y persisted estables', () => {
  const original = headerBundle(), decorated: any = JSON.parse(JSON.stringify(original));
  Object.assign(decorated, { version: 99, metadata: { preview: true }, email: 'fixture@example.invalid' });
  Object.assign(decorated.invoices[0], { metadata: { persisted: true }, phone: 'FIXTURE' });
  Object.assign(decorated.invoices[0].headerAllocation, { id: 'FAKE-LINE', lineId: 'FAKE-LINE', metadata: { provider: true }, contact: 'FIXTURE' });
  Object.assign(decorated.projects[0], { metadata: { provider: true }, clientEmail: 'fixture@example.invalid' });
  const clean = validateDraxtonBillingSupplement(decorated);
  assert.deepEqual(clean, validateDraxtonBillingSupplement(original));
  assert.equal(JSON.stringify(clean).includes('FAKE-LINE'), false);
  assert.deepEqual(withDraxtonBillingSupplement(input(decorated)).lines, withDraxtonBillingSupplement(input(original)).lines);
  assert.equal(economicSourceHash(input(decorated), {}), economicSourceHash(input(original), {}));
  const persisted: any = { ...decorated, createdAt: '2026-12-02', updatedAt: '2026-12-02', id: 'fixture-storage-id' };
  assert.equal(economicSourceHash(input(persisted), {}), economicSourceHash(input(original), {}));
  assert.equal(sourceHash(validateDraxtonBillingSupplement(persisted)), sourceHash(validateDraxtonBillingSupplement(original)));
});

test('cliente ISP numérico normaliza sólo identidad computational y conserva la cabecera fuente', () => {
  const b = headerBundle(), invoice = b.invoices[0];
  invoice.clientCode = '006004'; invoice.headerAllocation!.clientCode = '006004';
  const normalized = validateDraxtonBillingSupplement(b), base = input(b);
  base.contracts = [{ codigoContratoIsp: '200', codigoCliente: '6004', clienteId: '006004' }];
  const out = withDraxtonBillingSupplement(base);
  assert.equal((out.lines[0] as any).clientCode, '6004');
  assert.equal(normalized.invoices[0].clientCode, '006004');
  assert.equal(normalized.invoices[0].headerAllocation!.clientCode, '006004');
  assert.equal(b.invoices[0].clientCode, '006004');
  const old = { codigoContratoIsp: '200', clienteId: '6004', importeBaseExacto: '100.00', mesServicio: '2026-11', periodicidadMeses: 1, source: 'ISP_LISTADO299' };
  assert.equal(withDraxtonBillingSupplement({ ...base, lines: [old] }).lines.length, 12);
  assert.throws(() => withDraxtonBillingSupplement({ ...base, contracts: [{ contractCode: '200', clientCode: '6003' }] }), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  assert.throws(() => withDraxtonBillingSupplement({ ...base, lines: [{ ...old, clienteId: '006003' }] }), errorCode('DRAXTON_BILLING_SOURCE_OVERLAP'));
});
test('identidades de cliente fuente equivalentes se aceptan; mezclas numéricas distintas por contrato no', () => {
  for (const factory of [bundle, headerBundle]) {
    const b: any = factory();
    const first = b.invoices[0].headerAllocation ?? b.invoices[0].lines[0], second = b.invoices[1].headerAllocation ?? b.invoices[1].lines[0];
    b.invoices[0].clientCode = '006004'; first.clientCode = '6004';
    b.invoices[1].clientCode = '6004'; second.clientCode = '006004'; second.contractCode = '200';
    assert.equal(validateDraxtonBillingSupplement(b).invoices[0].clientCode, '006004');
    b.invoices[1].clientCode = '006003'; second.clientCode = '6003';
    assert.throws(() => validateDraxtonBillingSupplement(b), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
});
test('cliente alfanumérico no elimina ceros ni cambia mayúsculas ni admite nombres fuzzy; cero se conserva', () => {
  const b = headerBundle();
  assert.equal((withDraxtonBillingSupplement(input(b)).lines[0] as any).clientCode, 'D-0');
  for (const clientCode of ['D-00', 'd-0', 'D 0']) {
    assert.throws(() => withDraxtonBillingSupplement({ ...input(b), contracts: [{ contractCode: '200', clientCode }] }), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
  }
  b.invoices[0].clientCode = '000'; b.invoices[0].headerAllocation!.clientCode = '0';
  assert.equal((withDraxtonBillingSupplement({ ...input(b), contracts: [{ contractCode: '200', clientCode: '00' }] }).lines[0] as any).clientCode, '0');
});

test('cobertura299 rechaza aliases conflictivos aunque el alias prioritario coincida', () => {
  const b = headerBundle(), old = { contractCode: '200', clientCode: 'D-0', baseAmount: '100.00', month: '2026-11', periodicityMonths: 1 };
  for (const patch of [{ codigoContratoIsp: '999' }, { codigoCliente: 'OTHER' }, { clienteId: 'OTHER' }]) {
    assert.throws(() => withDraxtonBillingSupplement({ ...input(b), lines: [{ ...old, ...patch }] }), errorCode('DRAXTON_BILLING_SOURCE_OVERLAP'));
  }
});
test('costPieces normaliza sólo localizadores y evidencia; metadata no cambia preview/persisted', () => {
  const b = headerBundle(); b.projects[0].costPieces = [piece()]; b.projects[0].costComplete = true;
  const decorated: any = JSON.parse(JSON.stringify(b));
  Object.assign(decorated.projects[0].costPieces[0], { metadata: { storageId: 'fixture' }, clientEmail: 'fixture@example.invalid', id: 'unrelated-storage-id' });
  assert.deepEqual(validateDraxtonBillingSupplement(decorated), validateDraxtonBillingSupplement(b));
  assert.equal(economicSourceHash(input(decorated), {}), economicSourceHash(input(b), {}));
  assert.equal(draxtonProjectsForMonth([decorated], '2026-10').cost, 3000);
});

test('múltiples cabeceras del mismo contrato numérico generan una sola identidad de cliente', () => {
  const b = headerBundle();
  for (const [index, sourceCode] of [[0, '006004'], [1, '6004']] as const) {
    b.invoices[index].clientCode = sourceCode;
    b.invoices[index].headerAllocation!.clientCode = sourceCode;
    b.invoices[index].headerAllocation!.contractCode = '200';
  }
  const out = withDraxtonBillingSupplement({ ...input(b), contracts: [{ contractCode: '200', clientCode: '6004' }] });
  assert.deepEqual(out.lines.filter((l: any) => l.contractCode === '200').map((l: any) => l.clientCode), ['6004', '6004']);
  const old = { contractCode: '200', clientCode: '006004', baseAmount: '200.00', month: '2026-11', periodicityMonths: 1 };
  assert.equal(withDraxtonBillingSupplement({ ...input(b), lines: [old] }).lines.length, 11);
});

test('solapamiento usa los aliases y etiquetas de periodicidad exactos del motor mensual', () => {
  for (const period of [{ periodMonths: 3 }, { periodicidad: 'TRIMESTRAL' }, { periodicidadMeses: 'anual' }]) {
    const old = { contractCode: '200', clientCode: 'D-0', baseAmount: '100.00', date: '2026-10-25', ...period };
    assert.throws(() => withDraxtonBillingSupplement({ ...input(headerBundle()), lines: [old] }), errorCode('DRAXTON_BILLING_SOURCE_OVERLAP'));
  }
  assert.throws(() => withDraxtonBillingSupplement({ ...input(headerBundle()), contracts: [{ codigoContrato: '200', codigoCliente: 'OTHER' }] }), errorCode('DRAXTON_BILLING_SUPPLEMENT_INVALID'));
});
test('una cabecera sin concepto ISP conserva la tipología IT acreditada en conceptos existentes', () => {
  const b = headerBundle(), base = input(b);
  base.contracts = [{ contractCode: '200', clientCode: 'D-0', clientName: 'Draxton fixture 0', tariff: 'SERVICIOS VARIOS', provider: null, product: null, active: true, startDate: '2026-01-01', periodicityMonths: 1 }];
  base.lines = [{ contractCode: '200', clientCode: 'D-0', clientName: 'Draxton fixture 0', tariff: 'SERVICIOS VARIOS', concept: 'Servicio de horas mensuales', baseAmount: '100.00', date: '2026-10-25', month: '2026-10', periodicityMonths: 1 }];
  const report = calculateReport(base, '2026-11');
  assert.equal(report.contracts.find((c: any) => c.contractCode === '200').product, 'Servicios IT');
  assert.equal(report.products.find((p: any) => p.product === 'Servicios IT').income, 100);
  assert.equal(base.lines.length, 1);
});
